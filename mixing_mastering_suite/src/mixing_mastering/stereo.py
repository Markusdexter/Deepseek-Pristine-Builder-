"""Stereo imaging, Mid/Side processing, mono-bass, phase correlation, and Haas widening."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray

from .filters import LinkwitzRileyCrossover
from .types import EPSILON, AudioBuffer, DSPConfigError, db_to_linear, linear_to_db

INV_SQRT2: float = 1.0 / float(np.sqrt(2.0))


def encode_ms(samples: NDArray[np.float64]) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Encode a 2-channel stereo array (2, N) into energy-preserving Mid and Side channels.

    Uses 1/sqrt(2) scaling so that decode_ms(encode_ms(x)) is an exact identity
    and total energy (M^2 + S^2 == L^2 + R^2) is preserved.
    """
    arr = np.asarray(samples, dtype=np.float64)
    if arr.ndim != 2 or arr.shape[0] != 2:
        raise DSPConfigError(f"encode_ms requires stereo array of shape (2, N), got {arr.shape}")
    mid = (arr[0] + arr[1]) * INV_SQRT2
    side = (arr[0] - arr[1]) * INV_SQRT2
    return mid, side


def decode_ms(mid: NDArray[np.float64], side: NDArray[np.float64]) -> NDArray[np.float64]:
    """Decode Mid and Side arrays back into a 2-channel stereo array (2, N)."""
    left = (mid + side) * INV_SQRT2
    right = (mid - side) * INV_SQRT2
    return np.vstack([left, right])


def apply_stereo_width(buffer: AudioBuffer, width: float = 1.0) -> AudioBuffer:
    """Scale stereo width via M/S processing.

    width = 0.0 -> pure mono
    width = 1.0 -> unchanged original stereo image
    width > 1.0 -> widened stereo image (clamped safely to [0.0, 2.5])
    """
    if not (0.0 <= width <= 2.5):
        raise DSPConfigError(f"width must be in [0.0, 2.5], got {width}")
    if not buffer.is_stereo or buffer.num_samples == 0 or abs(width - 1.0) < 1e-6:
        return buffer.copy()

    mid, side = encode_ms(buffer.samples)
    side = side * width
    # Mild energy compensation when widening strongly so loudness stays balanced
    if width > 1.0:
        norm = 1.0 / np.sqrt(0.5 * (1.0 + width * width))
        mid = mid * norm
        side = side * norm
    out = decode_ms(mid, side)
    return AudioBuffer(samples=out, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


def _require_stereo_cutoff(buffer: AudioBuffer, cutoff_hz: float) -> None:
    if cutoff_hz <= 0.0:
        raise DSPConfigError(f"cutoff_hz must be > 0, got {cutoff_hz}")
    if cutoff_hz >= 0.49 * buffer.sample_rate:
        raise DSPConfigError(f"cutoff_hz {cutoff_hz} exceeds Nyquist limit")


def mono_below(buffer: AudioBuffer, fc: float = 110.0) -> AudioBuffer:
    """Collapse audio below ``fc`` to mono by LR4 high-passing the Side channel.

    Mid is left untouched, so the mono sum (L+R) is unchanged by this side-only
    operation, apart from floating-point reconstruction of the M/S matrix.
    """
    if not buffer.is_stereo or buffer.num_samples == 0:
        return buffer.copy()
    _require_stereo_cutoff(buffer, fc)

    mid, side = encode_ms(buffer.samples)
    xover = LinkwitzRileyCrossover((fc,), buffer.sample_rate)
    _low, high = xover.split(side[np.newaxis, :])
    out = decode_ms(mid, high[0])
    return AudioBuffer(samples=out, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


def mono_below_freq(buffer: AudioBuffer, cutoff_hz: float = 120.0) -> AudioBuffer:
    """Collapse low frequencies below cutoff_hz to mono using a phase-coherent LR4 crossover.

    Keeps the sub-bass centered for club systems, vinyl, and mono playback
    without affecting stereo imaging above cutoff_hz.
    """
    if not buffer.is_stereo or buffer.num_samples == 0 or cutoff_hz <= 0.0:
        return buffer.copy()
    return mono_below(buffer, fc=cutoff_hz)


def width(
    buffer: AudioBuffer,
    amount: float,
    min_correlation: float = 0.0,
) -> AudioBuffer:
    """Scale stereo width and keep Pearson correlation at or above ``min_correlation``.

    ``amount`` is an explicit Side-channel scale: 0 is mono, 1 is unchanged, and
    values above 1 widen. There is no silent upper clamp. If the requested
    amount would push correlation below the floor, the largest width in
    ``[0, amount]`` that still meets the floor is applied.
    """
    if amount < 0.0:
        raise DSPConfigError(f"width amount must be >= 0, got {amount}")
    if not (-1.0 <= min_correlation <= 1.0):
        raise DSPConfigError(f"min_correlation must be in [-1, 1], got {min_correlation}")
    if not buffer.is_stereo or buffer.num_samples == 0:
        return buffer.copy()

    def _apply(scale: float) -> NDArray[np.float64]:
        mid, side = encode_ms(buffer.samples)
        return decode_ms(mid, side * scale)

    requested = _apply(amount)
    requested_corr = phase_correlation(
        AudioBuffer(samples=requested, sample_rate=buffer.sample_rate)
    )
    if requested_corr >= min_correlation:
        return AudioBuffer(
            samples=requested, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata)
        )

    lo = 0.0
    hi = float(amount)
    best = 0.0
    for _ in range(80):
        mid_scale = 0.5 * (lo + hi)
        cand = _apply(mid_scale)
        corr = phase_correlation(AudioBuffer(samples=cand, sample_rate=buffer.sample_rate))
        if corr >= min_correlation:
            best = mid_scale
            lo = mid_scale
        else:
            hi = mid_scale
    out = _apply(best)
    return AudioBuffer(samples=out, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


def phase_correlation(buffer: AudioBuffer) -> float:
    """Compute global stereo phase correlation in [-1.0, +1.0].

    +1.0 indicates identical mono L/R, 0.0 indicates uncorrelated stereo,
    and negative values indicate phase cancellation risk when summed to mono.
    """
    if not buffer.is_stereo or buffer.num_samples == 0:
        return 1.0
    left = buffer.samples[0]
    right = buffer.samples[1]
    denom = float(np.sqrt(np.sum(left * left) * np.sum(right * right)))
    if denom <= EPSILON:
        return 1.0
    corr = float(np.sum(left * right) / denom)
    return float(np.clip(corr, -1.0, 1.0))


def stereo_balance_db(buffer: AudioBuffer) -> float:
    """Return L/R RMS balance in dB (positive = louder Right, negative = louder Left)."""
    if not buffer.is_stereo or buffer.num_samples == 0:
        return 0.0
    rms_l = float(np.sqrt(np.mean(buffer.samples[0] ** 2))) + EPSILON
    rms_r = float(np.sqrt(np.mean(buffer.samples[1] ** 2))) + EPSILON
    return float(20.0 * np.log10(rms_r / rms_l))


def mid_side_ratio_db(buffer: AudioBuffer) -> float:
    """Return Side-to-Mid RMS ratio in dB (higher = wider stereo image)."""
    if not buffer.is_stereo or buffer.num_samples == 0:
        return -120.0
    mid, side = encode_ms(buffer.samples)
    rms_m = float(np.sqrt(np.mean(mid * mid))) + EPSILON
    rms_s = float(np.sqrt(np.mean(side * side))) + EPSILON
    return float(20.0 * np.log10(rms_s / rms_m))


HaasExceedPolicy = Literal["block", "limit"]


@dataclass(frozen=True)
class HaasGuardReport:
    """Measured mono-sum consequence of a Haas widener setting."""

    enabled: bool
    delay_ms: float
    mix_requested: float
    mix_applied: float
    mono_loss_db: float
    max_mono_loss_db: float
    limited: bool
    blocked: bool
    warning: str | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def mono_sum_rms(samples: NDArray[np.float64]) -> float:
    """RMS of the mono sum 0.5·(L+R)."""
    arr = np.asarray(samples, dtype=np.float64)
    if arr.ndim != 2 or arr.shape[0] < 2:
        mono = arr.reshape(-1)
    else:
        mono = 0.5 * (arr[0] + arr[1])
    if mono.size == 0:
        return 0.0
    return float(np.sqrt(np.mean(mono * mono)))


def haas_mono_loss_db(dry: NDArray[np.float64], wet: NDArray[np.float64]) -> float:
    """Mono-sum loss in dB: positive means the wet mono sum is quieter than dry."""
    dry_rms = mono_sum_rms(dry)
    wet_rms = mono_sum_rms(wet)
    if dry_rms <= EPSILON:
        return 0.0
    if wet_rms <= EPSILON:
        return float(-linear_to_db(wet_rms / dry_rms))
    return float(20.0 * np.log10(dry_rms / wet_rms))


def _haas_apply(
    buffer: AudioBuffer,
    delay_ms: float,
    mix: float,
    highpass_hz: float,
) -> NDArray[np.float64]:
    sr = buffer.sample_rate
    xover = LinkwitzRileyCrossover((min(highpass_hz, 0.4 * sr),), sr)
    low, high = xover.split(buffer.samples)

    delay_samples = max(1, round(0.001 * delay_ms * sr))
    delayed_r = np.zeros_like(high[1])
    if delay_samples < high.shape[1]:
        delayed_r[delay_samples:] = high[1, :-delay_samples]

    widened_high = high.copy()
    widened_high[1] = (1.0 - mix) * high[1] + mix * delayed_r
    return xover.sum_bands([low, widened_high])


def haas_guard(
    buffer: AudioBuffer,
    delay_ms: float = 8.0,
    mix: float = 0.0,
    highpass_hz: float = 300.0,
    max_mono_loss_db: float = 1.0,
    on_exceed: HaasExceedPolicy = "limit",
) -> tuple[AudioBuffer, HaasGuardReport]:
    """Apply the Haas widener behind a mono-sum loss guard.

    The widener is off unless ``mix`` is set above zero. Settings whose
    mono-sum loss exceeds ``max_mono_loss_db`` are either blocked or limited
    by reducing mix until the measured loss meets the ceiling.
    """
    if not (0.0 <= delay_ms <= 35.0):
        raise DSPConfigError(f"Haas delay_ms must be in [0, 35], got {delay_ms}")
    if not (0.0 <= mix <= 1.0):
        raise DSPConfigError(f"mix must be in [0, 1], got {mix}")
    if max_mono_loss_db < 0.0:
        raise DSPConfigError(f"max_mono_loss_db must be >= 0, got {max_mono_loss_db}")
    if on_exceed not in ("block", "limit"):
        raise DSPConfigError(f"on_exceed must be 'block' or 'limit', got {on_exceed!r}")

    if not buffer.is_stereo or buffer.num_samples == 0 or mix <= 0.0 or delay_ms <= 0.0:
        report = HaasGuardReport(
            enabled=False,
            delay_ms=float(delay_ms),
            mix_requested=float(mix),
            mix_applied=0.0,
            mono_loss_db=0.0,
            max_mono_loss_db=float(max_mono_loss_db),
            limited=False,
            blocked=False,
            warning=None,
        )
        return buffer.copy(), report

    wet = _haas_apply(buffer, delay_ms, mix, highpass_hz)
    loss = haas_mono_loss_db(buffer.samples, wet)
    warning = None
    limited = False
    blocked = False
    mix_applied = float(mix)

    if loss > max_mono_loss_db:
        warning = (
            f"Haas mono-sum loss {loss:.4f} dB exceeds limit {max_mono_loss_db:.4f} dB"
        )
        if on_exceed == "block":
            blocked = True
            report = HaasGuardReport(
                enabled=True,
                delay_ms=float(delay_ms),
                mix_requested=float(mix),
                mix_applied=float(mix),
                mono_loss_db=float(loss),
                max_mono_loss_db=float(max_mono_loss_db),
                limited=False,
                blocked=True,
                warning=warning,
            )
            raise DSPConfigError(warning)
        lo = 0.0
        hi = float(mix)
        best = 0.0
        best_wet = buffer.samples.copy()
        best_loss = 0.0
        for _ in range(60):
            mid_mix = 0.5 * (lo + hi)
            cand = _haas_apply(buffer, delay_ms, mid_mix, highpass_hz)
            cand_loss = haas_mono_loss_db(buffer.samples, cand)
            if cand_loss <= max_mono_loss_db:
                best = mid_mix
                best_wet = cand
                best_loss = cand_loss
                lo = mid_mix
            else:
                hi = mid_mix
        wet = best_wet
        loss = best_loss
        mix_applied = best
        limited = True

    report = HaasGuardReport(
        enabled=True,
        delay_ms=float(delay_ms),
        mix_requested=float(mix),
        mix_applied=float(mix_applied),
        mono_loss_db=float(loss),
        max_mono_loss_db=float(max_mono_loss_db),
        limited=limited,
        blocked=blocked,
        warning=warning,
    )
    out = AudioBuffer(samples=wet, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))
    out.metadata["haas_guard"] = report.to_dict()
    return out, report


def haas_widener(
    buffer: AudioBuffer,
    delay_ms: float = 8.0,
    mix: float = 0.0,
    highpass_hz: float = 300.0,
    max_mono_loss_db: float = 1.0,
    on_exceed: HaasExceedPolicy = "limit",
) -> AudioBuffer:
    """Haas micro-delay stereo widener, off by default (``mix=0``).

    Delegates to :func:`haas_guard`, which reports mono-sum loss and limits or
    blocks settings that exceed ``max_mono_loss_db``.
    """
    out, _report = haas_guard(
        buffer,
        delay_ms=delay_ms,
        mix=mix,
        highpass_hz=highpass_hz,
        max_mono_loss_db=max_mono_loss_db,
        on_exceed=on_exceed,
    )
    return out


@dataclass
class StereoImagerConfig:
    """Configuration for a multi-band stereo imager with mono-bass control."""

    crossover_freqs: tuple[float, ...] = (150.0, 1500.0, 6000.0)
    band_widths: list[float] = field(default_factory=lambda: [0.0, 1.0, 1.1, 1.15])
    mono_bass_hz: float | None = 120.0
    balance_db: float = 0.0
    enabled: bool = True

    def __post_init__(self) -> None:
        self.crossover_freqs = tuple(float(f) for f in self.crossover_freqs)
        expected = len(self.crossover_freqs) + 1
        if len(self.band_widths) != expected:
            raise DSPConfigError(
                f"Expected {expected} band_widths for crossovers {self.crossover_freqs}, got {len(self.band_widths)}"
            )
        for w in self.band_widths:
            if not (0.0 <= w <= 2.5):
                raise DSPConfigError(f"Band width must be in [0.0, 2.5], got {w}")

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["crossover_freqs"] = list(self.crossover_freqs)
        return d

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> StereoImagerConfig:
        return cls(
            crossover_freqs=tuple(float(f) for f in data.get("crossover_freqs", (150.0, 1500.0, 6000.0))),
            band_widths=[float(w) for w in data.get("band_widths", [0.0, 1.0, 1.1, 1.15])],
            mono_bass_hz=data.get("mono_bass_hz", 120.0),
            balance_db=float(data.get("balance_db", 0.0)),
            enabled=bool(data.get("enabled", True)),
        )


class MultibandStereoImager:
    """Per-band stereo width controller using phase-coherent LR4 crossovers."""

    def __init__(self, config: StereoImagerConfig | None = None) -> None:
        self.config = config or StereoImagerConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply per-band stereo width shaping, mono-bass, and L/R balance trim."""
        if not self.config.enabled or not buffer.is_stereo or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        xover = LinkwitzRileyCrossover(self.config.crossover_freqs, sr)
        bands = xover.split(buffer.samples)
        shaped: list[NDArray[np.float64]] = []

        for idx, band in enumerate(bands):
            w = self.config.band_widths[idx]
            if abs(w - 1.0) > 1e-6:
                mid, side = encode_ms(band)
                side = side * w
                shaped.append(decode_ms(mid, side))
            else:
                shaped.append(band)

        out = AudioBuffer(samples=xover.sum_bands(shaped), sample_rate=sr, metadata=dict(buffer.metadata))

        if self.config.mono_bass_hz is not None and self.config.mono_bass_hz > 0.0:
            out = mono_below_freq(out, self.config.mono_bass_hz)

        if abs(self.config.balance_db) > 1e-6:
            # Positive balance_db boosts right / attenuates left symmetrically
            half_db = 0.5 * self.config.balance_db
            out.samples[0] *= float(db_to_linear(-half_db))
            out.samples[1] *= float(db_to_linear(half_db))

        return out
