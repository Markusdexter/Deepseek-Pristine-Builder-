"""Dynamics processors: Compressor, Multiband Compressor, Expander/Gate, and True-Peak Limiter."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.ndimage import maximum_filter1d
from scipy.signal import resample_poly

from .filters import FilterType, LinkwitzRileyCrossover, apply_sos, design_biquad
from .types import EPSILON, AudioBuffer, DSPConfigError, db_to_linear, linear_to_db

DetectionMode = Literal["peak", "rms"]


def _time_const_coeff(time_ms: float, sample_rate: int) -> float:
    """Compute one-pole exponential smoothing coefficient for a given time constant in ms."""
    if time_ms <= 0.0:
        return 0.0
    return float(np.exp(-1.0 / (0.001 * time_ms * sample_rate)))


try:
    from numba import njit as _njit  # type: ignore[import-not-found]

    HAS_NUMBA = True
except Exception:  # pragma: no cover - optional acceleration  # noqa: BLE001
    HAS_NUMBA = False

    def _njit(*_args, **_kwargs):  # type: ignore[misc]
        def _decorator(fn):
            return fn

        return _decorator


@_njit(cache=True)
def _smooth_envelope_core(
    detector_db: NDArray[np.float64],
    att: float,
    rel: float,
) -> NDArray[np.float64]:
    """Sample-accurate one-pole attack/release core (Numba-accelerated when available)."""
    one_m_att = 1.0 - att
    one_m_rel = 1.0 - rel
    n = detector_db.shape[0]
    out = np.empty(n, dtype=np.float64)
    if n == 0:
        return out
    env = detector_db[0]
    out[0] = env
    for i in range(1, n):
        x = detector_db[i]
        if x > env:
            env = att * env + one_m_att * x
        else:
            env = rel * env + one_m_rel * x
        out[i] = env
    return out


def _smooth_envelope(
    detector_db: NDArray[np.float64],
    attack_ms: float,
    release_ms: float,
    sample_rate: int,
    block_size: int = 1,
) -> NDArray[np.float64]:
    """Apply asymmetric attack/release one-pole smoothing with optional block decimation.

    When block_size == 1 (default), runs exact sample-accurate ballistics (JIT-compiled
    when Numba is installed). When block_size > 1 (e.g. 16 or 32), decimates via block
    peak/mean, runs the smoother at the reduced block rate, and linearly interpolates
    back to audio rate for 10x+ speedup on long files.
    """
    n = detector_db.shape[0]
    if n == 0:
        return np.empty(0, dtype=np.float64)

    if block_size <= 1 or n <= block_size * 4:
        att = _time_const_coeff(attack_ms, sample_rate)
        rel = _time_const_coeff(release_ms, sample_rate)
        return _smooth_envelope_core(np.ascontiguousarray(detector_db, dtype=np.float64), att, rel)

    # Block-decimated envelope smoothing
    n_blocks = (n + block_size - 1) // block_size
    padded_len = n_blocks * block_size
    if padded_len > n:
        padded = np.pad(detector_db, (0, padded_len - n), mode="edge")
    else:
        padded = detector_db
    blocks = padded.reshape(n_blocks, block_size)
    # Block mean preserves unbiased level equivalence to sample-accurate smoothing
    blk_mean = np.mean(blocks, axis=1)
    blk_sr = max(1, round(sample_rate / float(block_size)))
    att = _time_const_coeff(attack_ms, blk_sr)
    rel = _time_const_coeff(release_ms, blk_sr)
    blk_env = _smooth_envelope_core(np.ascontiguousarray(blk_mean, dtype=np.float64), att, rel)

    # Linearly interpolate block envelope back to exact sample positions
    blk_centers = np.arange(n_blocks, dtype=np.float64) * block_size + 0.5 * block_size
    sample_pos = np.arange(n, dtype=np.float64)
    return np.asarray(np.interp(sample_pos, blk_centers, blk_env), dtype=np.float64)


def _compute_static_gr_db(
    level_db: NDArray[np.float64],
    threshold_db: float,
    ratio: float,
    knee_db: float,
) -> NDArray[np.float64]:
    """Compute static compressor gain reduction (>= 0 dB) with optional soft knee."""
    slope = 1.0 - 1.0 / ratio
    over = level_db - threshold_db

    if knee_db <= 1e-6:
        return np.maximum(0.0, over) * slope

    half_knee = 0.5 * knee_db
    gr = np.zeros_like(level_db, dtype=np.float64)
    in_knee = (over > -half_knee) & (over < half_knee)
    above = over >= half_knee

    # Quadratic soft-knee transition
    gr[in_knee] = slope * ((over[in_knee] + half_knee) ** 2) / (2.0 * knee_db)
    gr[above] = slope * over[above]
    return gr


@dataclass
class CompressorConfig:
    """Configuration for a feedforward audio compressor."""

    threshold_db: float = -18.0
    ratio: float = 3.0
    attack_ms: float = 15.0
    release_ms: float = 120.0
    knee_db: float = 6.0
    makeup_gain_db: float = 0.0
    auto_makeup: bool = False
    detection_mode: DetectionMode = "rms"
    rms_window_ms: float = 10.0
    sidechain_hpf_hz: float | None = 80.0
    stereo_link: float = 1.0
    mix: float = 1.0
    envelope_block_size: int = 1
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.ratio < 1.0:
            raise DSPConfigError(f"Compressor ratio must be >= 1.0, got {self.ratio}")
        if self.attack_ms < 0.0 or self.release_ms < 0.0:
            raise DSPConfigError("Attack and release times must be non-negative")
        if self.knee_db < 0.0:
            raise DSPConfigError(f"knee_db must be >= 0, got {self.knee_db}")
        if not (0.0 <= self.stereo_link <= 1.0):
            raise DSPConfigError(f"stereo_link must be in [0, 1], got {self.stereo_link}")
        if not (0.0 <= self.mix <= 1.0):
            raise DSPConfigError(f"mix must be in [0, 1], got {self.mix}")
        if self.detection_mode not in ("peak", "rms"):
            raise DSPConfigError(f"Invalid detection_mode: {self.detection_mode}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CompressorConfig:
        return cls(**data)


class Compressor:
    """Feedforward compressor with peak/RMS detection, soft knee, sidechain HPF, and parallel mix."""

    def __init__(self, config: CompressorConfig | None = None) -> None:
        self.config = config or CompressorConfig()
        self.last_max_gr_db: float = 0.0
        self.last_avg_gr_db: float = 0.0

    def _detect_level_db(self, sidechain: NDArray[np.float64], sample_rate: int) -> NDArray[np.float64]:
        if self.config.detection_mode == "peak":
            env = np.abs(sidechain)
        else:
            win_samples = max(1, round(0.001 * self.config.rms_window_ms * sample_rate))
            sq = sidechain ** 2
            # Fast moving average via cumulative sum
            csum = np.cumsum(np.pad(sq, ((0, 0), (win_samples, 0)), mode="constant"), axis=1)
            mean_sq = (csum[:, win_samples:] - csum[:, :-win_samples]) / float(win_samples)
            env = np.sqrt(np.maximum(mean_sq, 0.0))
        return np.asarray(linear_to_db(env, floor_db=-120.0), dtype=np.float64)

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Compress an AudioBuffer and record gain-reduction statistics."""
        if not self.config.enabled or buffer.num_samples == 0:
            self.last_max_gr_db = 0.0
            self.last_avg_gr_db = 0.0
            return buffer.copy()

        sr = buffer.sample_rate
        dry = buffer.samples
        sidechain = dry.copy()

        # Optional sidechain high-pass filter so heavy bass does not pump the full mix
        if self.config.sidechain_hpf_hz is not None and 0.0 < self.config.sidechain_hpf_hz < 0.49 * sr:
            hpf_sos = design_biquad(FilterType.HIGHPASS, self.config.sidechain_hpf_hz, sr, q=0.7071)
            sidechain = apply_sos(sidechain, hpf_sos)

        level_db = self._detect_level_db(sidechain, sr)

        # Stereo linking blends per-channel detector with max-across-channels detector
        if buffer.num_channels > 1 and self.config.stereo_link > 0.0:
            linked = np.max(level_db, axis=0, keepdims=True)
            level_db = (1.0 - self.config.stereo_link) * level_db + self.config.stereo_link * linked

        gr_curves = np.empty_like(level_db)
        for ch in range(buffer.num_channels):
            static_gr = _compute_static_gr_db(
                level_db[ch],
                threshold_db=self.config.threshold_db,
                ratio=self.config.ratio,
                knee_db=self.config.knee_db,
            )
            gr_curves[ch] = _smooth_envelope(
                static_gr,
                attack_ms=self.config.attack_ms,
                release_ms=self.config.release_ms,
                sample_rate=sr,
                block_size=self.config.envelope_block_size,
            )

        self.last_max_gr_db = float(np.max(gr_curves))
        self.last_avg_gr_db = float(np.mean(gr_curves))

        makeup_db = self.config.makeup_gain_db
        if self.config.auto_makeup:
            # Conservative auto-makeup based on average gain reduction
            makeup_db += self.last_avg_gr_db * 0.85

        gain_lin = db_to_linear(-gr_curves + makeup_db)
        wet = dry * gain_lin
        out = (1.0 - self.config.mix) * dry + self.config.mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class MultibandCompressorConfig:
    """Configuration for a phase-coherent LR4 multi-band compressor."""

    crossover_freqs: tuple[float, ...] = (120.0, 2000.0, 8000.0)
    bands: list[CompressorConfig] = field(default_factory=list)
    band_gains_db: list[float] = field(default_factory=list)
    enabled: bool = True

    def __post_init__(self) -> None:
        self.crossover_freqs = tuple(float(f) for f in self.crossover_freqs)
        num_bands = len(self.crossover_freqs) + 1
        if not self.bands:
            self.bands = [
                CompressorConfig(threshold_db=-20.0, ratio=2.5, attack_ms=20.0, release_ms=150.0, sidechain_hpf_hz=None)
                for _ in range(num_bands)
            ]
        elif len(self.bands) != num_bands:
            raise DSPConfigError(
                f"Expected {num_bands} band configs for crossovers {self.crossover_freqs}, got {len(self.bands)}"
            )
        if not self.band_gains_db:
            self.band_gains_db = [0.0] * num_bands
        elif len(self.band_gains_db) != num_bands:
            raise DSPConfigError(
                f"Expected {num_bands} band_gains_db entries, got {len(self.band_gains_db)}"
            )

    def to_dict(self) -> dict[str, Any]:
        return {
            "crossover_freqs": list(self.crossover_freqs),
            "bands": [b.to_dict() for b in self.bands],
            "band_gains_db": list(self.band_gains_db),
            "enabled": self.enabled,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MultibandCompressorConfig:
        return cls(
            crossover_freqs=tuple(float(f) for f in data.get("crossover_freqs", (120.0, 2000.0, 8000.0))),
            bands=[CompressorConfig.from_dict(b) for b in data.get("bands", [])],
            band_gains_db=[float(g) for g in data.get("band_gains_db", [])],
            enabled=bool(data.get("enabled", True)),
        )


class MultibandCompressor:
    """Multi-band compressor built on phase-coherent LR4 Linkwitz-Riley crossovers."""

    def __init__(self, config: MultibandCompressorConfig | None = None) -> None:
        self.config = config or MultibandCompressorConfig()
        self.band_max_gr_db: list[float] = []

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Split signal into bands, compress each independently, and sum back flat."""
        if not self.config.enabled or buffer.num_samples == 0:
            self.band_max_gr_db = [0.0] * (len(self.config.crossover_freqs) + 1)
            return buffer.copy()

        xover = LinkwitzRileyCrossover(
            crossover_freqs=self.config.crossover_freqs,
            sample_rate=buffer.sample_rate,
        )
        split_bands = xover.split(buffer.samples)
        processed_bands: list[NDArray[np.float64]] = []
        self.band_max_gr_db = []

        for idx, band_samples in enumerate(split_bands):
            comp = Compressor(self.config.bands[idx])
            band_buf = AudioBuffer(samples=band_samples, sample_rate=buffer.sample_rate)
            comp_buf = comp.process(band_buf)
            gain_db = self.config.band_gains_db[idx]
            if abs(gain_db) > 1e-6:
                comp_buf = comp_buf.apply_gain_db(gain_db)
            processed_bands.append(comp_buf.samples)
            self.band_max_gr_db.append(comp.last_max_gr_db)

        summed = xover.sum_bands(processed_bands)
        return AudioBuffer(samples=summed, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


@dataclass
class ExpanderGateConfig:
    """Configuration for a downward expander / noise gate."""

    threshold_db: float = -45.0
    ratio: float = 4.0
    range_db: float = 24.0
    attack_ms: float = 2.0
    hold_ms: float = 40.0
    release_ms: float = 120.0
    hysteresis_db: float = 3.0
    sidechain_hpf_hz: float | None = 60.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.ratio < 1.0:
            raise DSPConfigError(f"Expander ratio must be >= 1.0, got {self.ratio}")
        if self.range_db < 0.0:
            raise DSPConfigError(f"range_db must be >= 0, got {self.range_db}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ExpanderGateConfig:
        return cls(**data)


class ExpanderGate:
    """Downward expander and noise gate with hold time and hysteresis."""

    def __init__(self, config: ExpanderGateConfig | None = None) -> None:
        self.config = config or ExpanderGateConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply downward expansion / gating to an AudioBuffer."""
        if not self.config.enabled or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        sc = buffer.samples.copy()
        if self.config.sidechain_hpf_hz is not None and 0.0 < self.config.sidechain_hpf_hz < 0.49 * sr:
            sc = apply_sos(sc, design_biquad(FilterType.HIGHPASS, self.config.sidechain_hpf_hz, sr, q=0.7071))

        # Linked peak level across channels
        peak_env = np.max(np.abs(sc), axis=0)
        level_db = np.asarray(linear_to_db(peak_env, floor_db=-120.0), dtype=np.float64)

        open_thresh = self.config.threshold_db
        close_thresh = self.config.threshold_db - self.config.hysteresis_db
        hold_samples = max(0, round(0.001 * self.config.hold_ms * sr))
        att_coeff = _time_const_coeff(self.config.attack_ms, sr)
        rel_coeff = _time_const_coeff(self.config.release_ms, sr)
        one_m_att = 1.0 - att_coeff
        one_m_rel = 1.0 - rel_coeff
        slope = self.config.ratio - 1.0
        max_atten = self.config.range_db

        n = level_db.shape[0]
        atten_db = np.empty(n, dtype=np.float64)
        lvl_list = level_db.tolist()

        is_open = True
        hold_counter = 0
        env_atten = 0.0

        for i in range(n):
            lvl = lvl_list[i]
            if is_open:
                if lvl >= close_thresh:
                    hold_counter = hold_samples
                    target_atten = 0.0
                elif hold_counter > 0:
                    hold_counter -= 1
                    target_atten = 0.0
                else:
                    is_open = False
                    target_atten = min(max_atten, max(0.0, (open_thresh - lvl) * slope))
            else:
                if lvl >= open_thresh:
                    is_open = True
                    hold_counter = hold_samples
                    target_atten = 0.0
                else:
                    target_atten = min(max_atten, max(0.0, (open_thresh - lvl) * slope))

            # Attack = opening gate (attenuation decreasing); Release = closing gate (attenuation increasing)
            if target_atten < env_atten:
                env_atten = att_coeff * env_atten + one_m_att * target_atten
            else:
                env_atten = rel_coeff * env_atten + one_m_rel * target_atten
            atten_db[i] = env_atten

        gain = np.asarray(db_to_linear(-atten_db))[np.newaxis, :]
        return AudioBuffer(samples=buffer.samples * gain, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class LimiterConfig:
    """Configuration for a look-ahead true-peak brickwall mastering limiter."""

    ceiling_db: float = -1.0
    input_gain_db: float = 0.0
    lookahead_ms: float = 5.0
    release_ms: float = 80.0
    oversample_factor: int = 4
    true_peak_mode: bool = True
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.ceiling_db > 0.0:
            raise DSPConfigError(f"Limiter ceiling_db must be <= 0.0 dBTP, got {self.ceiling_db}")
        if self.lookahead_ms < 0.0:
            raise DSPConfigError(f"lookahead_ms must be >= 0, got {self.lookahead_ms}")
        if self.release_ms < 1.0:
            raise DSPConfigError(f"release_ms must be >= 1.0 ms, got {self.release_ms}")
        if self.oversample_factor not in (1, 2, 4, 8):
            raise DSPConfigError(f"oversample_factor must be 1, 2, 4, or 8, got {self.oversample_factor}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> LimiterConfig:
        return cls(**data)


class TruePeakLimiter:
    """Look-ahead brickwall limiter with 4x oversampled inter-sample true-peak detection.

    Uses a sliding-window maximum over the lookahead horizon so gain reduction
    ramps smoothly in advance of transients, followed by an exponential release
    and a final oversampled true-peak ceiling verification pass.
    """

    def __init__(self, config: LimiterConfig | None = None) -> None:
        self.config = config or LimiterConfig()
        self.last_max_gr_db: float = 0.0

    def _detect_peak_envelope(self, samples: NDArray[np.float64]) -> NDArray[np.float64]:
        """Compute per-sample linked peak envelope, optionally via polyphase oversampling."""
        n_samples = samples.shape[1]
        os_factor = self.config.oversample_factor if self.config.true_peak_mode else 1
        if os_factor <= 1:
            return np.max(np.abs(samples), axis=0)

        # Oversample each channel and take block max per original sample period
        tp_per_ch = []
        for ch in range(samples.shape[0]):
            up = resample_poly(samples[ch], up=os_factor, down=1)
            needed = n_samples * os_factor
            if up.shape[0] < needed:
                up = np.pad(up, (0, needed - up.shape[0]))
            else:
                up = up[:needed]
            tp_per_ch.append(np.max(np.abs(up.reshape(n_samples, os_factor)), axis=1))
        return np.max(np.vstack(tp_per_ch), axis=0)

    def _apply_limiter_pass(
        self,
        samples: NDArray[np.float64],
        sample_rate: int,
        ceiling_lin: float,
    ) -> tuple[NDArray[np.float64], float]:
        peak_env = self._detect_peak_envelope(samples)

        lookahead_samples = max(1, round(0.001 * self.config.lookahead_ms * sample_rate))
        # Centered/forward sliding max so gain drops before the transient arrives
        if lookahead_samples > 1:
            window = 2 * lookahead_samples + 1
            peak_held = maximum_filter1d(peak_env, size=window, mode="nearest")
        else:
            peak_held = peak_env

        # Required linear gain <= 1.0
        required_gain = np.minimum(1.0, ceiling_lin / np.maximum(peak_held, EPSILON))

        # Smooth release (gain returning toward 1.0) while keeping instant downward attack
        rel_coeff = _time_const_coeff(self.config.release_ms, sample_rate)
        one_m_rel = 1.0 - rel_coeff
        n = required_gain.shape[0]
        smoothed_gain = np.empty(n, dtype=np.float64)
        req_list = required_gain.tolist()

        g = 1.0
        for i in range(n):
            target = req_list[i]
            if target < g:
                g = target
            else:
                g = rel_coeff * g + one_m_rel * target
            smoothed_gain[i] = g

        # Moving average over a short attack ramp smooths sharp corners without exceeding ceiling
        # because peak_held already covers the full lookahead window.
        ramp = max(1, lookahead_samples // 2)
        if ramp > 1 and n > ramp * 2:
            kernel = np.ones(ramp, dtype=np.float64) / float(ramp)
            # Use minimum of smoothed and convolved so we never relax above required_gain
            conv = np.convolve(smoothed_gain, kernel, mode="same")
            smoothed_gain = np.minimum(smoothed_gain, conv)
            smoothed_gain = np.minimum(smoothed_gain, required_gain)

        limited = samples * smoothed_gain[np.newaxis, :]
        max_gr_db = float(-linear_to_db(float(np.min(smoothed_gain))))
        return limited, max_gr_db

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply input drive and true-peak brickwall limiting to an AudioBuffer."""
        if not self.config.enabled or buffer.num_samples == 0:
            self.last_max_gr_db = 0.0
            return buffer.copy()

        sr = buffer.sample_rate
        driven = buffer.samples * float(db_to_linear(self.config.input_gain_db))
        ceiling_lin = float(db_to_linear(self.config.ceiling_db))

        # Pass 1: primary look-ahead true-peak limiting
        out, gr1 = self._apply_limiter_pass(driven, sr, ceiling_lin)

        # Pass 2: fast true-peak polish if inter-sample ringing nudged above ceiling
        if self.config.true_peak_mode:
            post_tp = float(np.max(self._detect_peak_envelope(out)))
            if post_tp > ceiling_lin * 1.0005:
                out, gr2 = self._apply_limiter_pass(out, sr, ceiling_lin * 0.998)
                gr1 = max(gr1, gr2)
                # Final safety scale if polyphase filter ringing still slightly exceeds ceiling
                final_tp = float(np.max(self._detect_peak_envelope(out)))
                if final_tp > ceiling_lin:
                    out *= ceiling_lin / final_tp

        # Guarantee the sample peak never exceeds the ceiling. Use a constant-gain
        # trim rather than a hard clip so no new harmonics/aliases are created.
        sample_peak = float(np.max(np.abs(out))) if out.size else 0.0
        if sample_peak > ceiling_lin:
            out = out * (ceiling_lin / sample_peak)
        self.last_max_gr_db = gr1
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))
