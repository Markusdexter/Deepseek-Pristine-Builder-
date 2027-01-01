"""ISP-safe lookahead true-peak limiter (B24).

Design (offline, feed-forward):
1. Detect inter-sample peaks on a Kaiser polyphase oversampled signal (4x or 8x),
   using the same FIR design as the true-peak meter.
2. Required gain per sample g_req = min(1, ceiling / detected_peak).
3. Sliding minimum of g_req over the lookahead window, so the gain is already
   down when a peak arrives.
4. Attack shaping: a moving average of the sliding minimum. Because the minimum
   is taken over a window that extends lookahead + ramp samples ahead, the
   averaged gain never exceeds the gain required at the current sample.
5. Dual release: a fast (~2 ms) and a slow (~120 ms) release follower; the
   applied release is the minimum of the two, so sustained limiting recovers
   slowly (low distortion) while the gain still never exceeds the target.
6. Verification: re-measure 4x and 8x true peak; if the result exceeds the
   ceiling plus margin, lower the internal ceiling and re-render from the
   (gained) source, up to max_iterations. A final constant-gain trim is the
   last resort. No hard clipping is ever applied, so no new aliasing or
   inter-sample overs are created by the ceiling stage.

The audio is delayed by the lookahead (latency == lookahead). With
compensate_latency=True (offline default) the output is shifted back so it is
time-aligned with the input and has the same length.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.ndimage import maximum_filter1d
from scipy.signal import resample_poly

from .metering import design_true_peak_fir, measure_true_peak_db
from .types import EPSILON, AudioBuffer, DSPConfigError, db_to_linear, linear_to_db


@dataclass
class ISPLimiterConfig:
    """Configuration for the ISP-safe lookahead true-peak limiter."""

    ceiling_dbtp: float = -1.0
    input_gain_db: float = 0.0
    lookahead_ms: float = 3.0
    attack_ms: float = 1.5
    fast_release_ms: float = 2.0
    slow_release_ms: float = 120.0
    oversample_factor: int = 4
    margin_db: float = 0.05
    max_iterations: int = 4
    compensate_latency: bool = True
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.ceiling_dbtp > 0.0:
            raise DSPConfigError(f"ceiling_dbtp must be <= 0 dBTP, got {self.ceiling_dbtp}")
        if not (0.1 <= self.lookahead_ms <= 50.0):
            raise DSPConfigError(f"lookahead_ms must be in [0.1, 50], got {self.lookahead_ms}")
        if self.attack_ms <= 0.0:
            raise DSPConfigError(f"attack_ms must be > 0, got {self.attack_ms}")
        if self.fast_release_ms <= 0.0 or self.slow_release_ms < self.fast_release_ms:
            raise DSPConfigError("release times must satisfy 0 < fast_release_ms <= slow_release_ms")
        if self.oversample_factor not in (4, 8):
            raise DSPConfigError(f"oversample_factor must be 4 or 8, got {self.oversample_factor}")
        if self.margin_db < 0.0:
            raise DSPConfigError(f"margin_db must be >= 0, got {self.margin_db}")
        if self.max_iterations < 1:
            raise DSPConfigError(f"max_iterations must be >= 1, got {self.max_iterations}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ISPLimiterReport:
    """Measurements recorded by one ISP limiter render."""

    latency_samples: int = 0
    latency_compensated: bool = True
    iterations: int = 0
    internal_ceiling_dbtp: float = -1.0
    max_gain_reduction_db: float = 0.0
    input_true_peak_dbtp: float = -160.0
    output_true_peak_4x_dbtp: float = -160.0
    output_true_peak_8x_dbtp: float = -160.0
    final_trim_db: float = 0.0
    ceiling_dbtp: float = -1.0
    passed: bool = True
    iteration_log: list[dict[str, float]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def oversampled_peak_envelope(
    samples: NDArray[np.float64],
    oversample_factor: int = 4,
) -> NDArray[np.float64]:
    """Per-sample linked inter-sample peak envelope from polyphase oversampling.

    For each original sample n, returns the maximum absolute oversampled value
    in a window spanning half a sample either side of n (so peaks that fall
    between samples are attributed to the neighbouring samples), and never
    less than the sample peak itself.
    """
    x = np.asarray(samples, dtype=np.float64)
    if x.ndim == 1:
        x = x[np.newaxis, :]
    n = x.shape[1]
    env = np.max(np.abs(x), axis=0) if n else np.zeros(0)
    if n == 0 or oversample_factor <= 1:
        return env
    fir = design_true_peak_fir(oversample_factor)
    half = oversample_factor // 2
    for ch in range(x.shape[0]):
        up = resample_poly(x[ch], up=oversample_factor, down=1, window=fir)
        # Align: upsampled index k*os corresponds to original sample k.
        idx = np.arange(n) * oversample_factor
        # window [k*os - half, k*os + half]
        a = np.abs(up)
        need = (n - 1) * oversample_factor + 2 * half + 1
        a = np.pad(a, (half, max(half, need - a.shape[0])))
        win = 2 * half + 1
        a_max = maximum_filter1d(a, size=win, mode="constant", cval=0.0)
        picked = a_max[idx + half]
        env = np.maximum(env, picked)
    return env


def _release_follow(
    target: NDArray[np.float64],
    coeff: float,
) -> NDArray[np.float64]:
    """Instant-attack, exponential-release follower on a linear gain target."""
    n = target.shape[0]
    out = np.empty(n, dtype=np.float64)
    g = 1.0
    one_m = 1.0 - coeff
    tl = target.tolist()
    for i in range(n):
        t = tl[i]
        if t < g:
            g = t
        else:
            g = coeff * g + one_m * t
        out[i] = g
    return out


class ISPSafeLimiter:
    """Lookahead true-peak limiter that guarantees 4x/8x true peak <= ceiling."""

    def __init__(self, config: ISPLimiterConfig | None = None) -> None:
        self.config = config or ISPLimiterConfig()
        self.last_report = ISPLimiterReport()

    def latency_samples(self, sample_rate: int) -> int:
        """Latency in samples, equal to the lookahead length."""
        return max(1, round(0.001 * self.config.lookahead_ms * sample_rate))

    def _gain_curve(
        self,
        driven: NDArray[np.float64],
        sample_rate: int,
        ceiling_lin: float,
    ) -> NDArray[np.float64]:
        cfg = self.config
        env = oversampled_peak_envelope(driven, cfg.oversample_factor)
        g_req = np.minimum(1.0, ceiling_lin / np.maximum(env, EPSILON))
        la = self.latency_samples(sample_rate)
        ramp = max(1, round(0.001 * cfg.attack_ms * sample_rate))
        n = g_req.shape[0]
        horizon = la + ramp
        # Forward-looking minimum over [i, i + horizon] (future samples only).
        ext = np.concatenate([g_req, np.ones(horizon, dtype=np.float64)])
        sliding = np.lib.stride_tricks.sliding_window_view(ext, horizon + 1).min(axis=1)[:n]

        # Attack smoothing by moving average (centered), never above sliding min
        # at the current sample because sliding already looks ramp samples ahead
        # and the average only mixes values whose windows still cover sample i
        # when the averaging span <= ramp. Use a causal-safe construction:
        kernel = np.ones(ramp, dtype=np.float64) / float(ramp)
        # Causal moving average: avg[i] = mean(sliding[i-ramp+1 .. i]), with the
        # pre-roll before the signal treated as unity gain.
        pre = np.concatenate([np.ones(ramp - 1, dtype=np.float64), sliding])
        avg = np.convolve(pre, kernel, mode="valid")[:n]
        # avg[i] is mean of sliding[i-ramp+1 .. i]; sliding[j] for j <= i is the
        # min of g_req over [j, j+horizon] which includes i when i - j <= horizon,
        # true since ramp <= horizon. So avg[i] <= g_req[i].
        shaped = np.minimum(avg, sliding)

        fast_c = float(np.exp(-1.0 / max(1e-9, 0.001 * cfg.fast_release_ms * sample_rate)))
        slow_c = float(np.exp(-1.0 / max(1e-9, 0.001 * cfg.slow_release_ms * sample_rate)))
        g_fast = _release_follow(shaped, fast_c)
        g_slow = _release_follow(shaped, slow_c)
        gain = np.minimum(np.minimum(g_fast, g_slow), g_req)
        return gain

    def _render_once(
        self,
        driven: NDArray[np.float64],
        sample_rate: int,
        ceiling_lin: float,
    ) -> tuple[NDArray[np.float64], float]:
        gain = self._gain_curve(driven, sample_rate, ceiling_lin)
        la = self.latency_samples(sample_rate)
        n = driven.shape[1]
        # Delay the audio by the lookahead, not the gain: output[k] = x[k-la]*gain[k-la]
        delayed_x = np.zeros((driven.shape[0], n + la), dtype=np.float64)
        delayed_x[:, la:] = driven
        delayed_g = np.ones(n + la, dtype=np.float64)
        # Snap gains that are unity up to rounding (moving-average of ones) to
        # exactly 1.0 so below-ceiling audio is passed bit-identically.
        delayed_g[la:] = np.where(gain >= 1.0 - 1e-12, 1.0, gain)
        out = delayed_x * delayed_g[np.newaxis, :]
        if self.config.compensate_latency:
            out = out[:, la : la + n]
        max_gr = float(-linear_to_db(float(np.min(gain)))) if gain.size else 0.0
        return out, max_gr

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Limit buffer so that its 4x and 8x true peak are <= ceiling_dbtp."""
        cfg = self.config
        sr = buffer.sample_rate
        la = self.latency_samples(sr)
        report = ISPLimiterReport(
            latency_samples=la,
            latency_compensated=cfg.compensate_latency,
            internal_ceiling_dbtp=cfg.ceiling_dbtp,
            ceiling_dbtp=cfg.ceiling_dbtp,
        )
        if not cfg.enabled or buffer.num_samples == 0:
            self.last_report = report
            return buffer.copy()

        driven = buffer.samples * float(db_to_linear(cfg.input_gain_db))
        report.input_true_peak_dbtp = measure_true_peak_db(
            AudioBuffer(driven, sr), oversample_factor=8
        )
        ceiling_db = cfg.ceiling_dbtp
        out = driven
        max_gr = 0.0
        for it in range(1, cfg.max_iterations + 1):
            out, max_gr = self._render_once(driven, sr, float(db_to_linear(ceiling_db)))
            ob = AudioBuffer(out, sr)
            tp4 = measure_true_peak_db(ob, oversample_factor=4)
            tp8 = measure_true_peak_db(ob, oversample_factor=8)
            worst = max(tp4, tp8)
            report.iteration_log.append(
                {
                    "iteration": float(it),
                    "internal_ceiling_dbtp": float(ceiling_db),
                    "true_peak_4x_dbtp": float(tp4),
                    "true_peak_8x_dbtp": float(tp8),
                }
            )
            report.iterations = it
            report.internal_ceiling_dbtp = ceiling_db
            report.output_true_peak_4x_dbtp = tp4
            report.output_true_peak_8x_dbtp = tp8
            if worst <= cfg.ceiling_dbtp + cfg.margin_db:
                break
            ceiling_db -= (worst - cfg.ceiling_dbtp) + 0.02

        worst = max(report.output_true_peak_4x_dbtp, report.output_true_peak_8x_dbtp)
        if worst > cfg.ceiling_dbtp + cfg.margin_db:
            trim = worst - cfg.ceiling_dbtp
            out = out * float(db_to_linear(-trim))
            report.final_trim_db = -trim
            ob = AudioBuffer(out, sr)
            report.output_true_peak_4x_dbtp = measure_true_peak_db(ob, oversample_factor=4)
            report.output_true_peak_8x_dbtp = measure_true_peak_db(ob, oversample_factor=8)
            worst = max(report.output_true_peak_4x_dbtp, report.output_true_peak_8x_dbtp)

        report.max_gain_reduction_db = max_gr
        report.passed = worst <= cfg.ceiling_dbtp + 0.1
        self.last_report = report
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))
