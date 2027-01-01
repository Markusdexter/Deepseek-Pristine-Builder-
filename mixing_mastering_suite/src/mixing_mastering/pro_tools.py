"""Additional pro mixing & mastering DSP tools: Transient Shaper, Oversampled Clipper,
Multiband Saturator, Mid/Side EQ builders, Loudness-Matched A/B, and Delta Residual listening."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import resample_poly

from .dynamics import _smooth_envelope
from .effects import HarmonicExciter, SaturationConfig
from .eq import EQBand, ParametricEQConfig
from .filters import FilterType, LinkwitzRileyCrossover
from .metering import measure_loudness
from .types import EPSILON, AudioBuffer, DSPConfigError, db_to_linear, linear_to_db

ClipperCurve = Literal["hard", "tanh", "atan", "cubic", "quintic"]


@dataclass
class TransientShaperConfig:
    """Configuration for a dual-envelope differential transient shaper."""

    attack_db: float = 0.0
    sustain_db: float = 0.0
    fast_attack_ms: float = 1.5
    fast_release_ms: float = 25.0
    slow_attack_ms: float = 35.0
    slow_release_ms: float = 220.0
    sensitivity: float = 1.0
    output_gain_db: float = 0.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if not (-12.0 <= self.attack_db <= 12.0):
            raise DSPConfigError(f"attack_db must be in [-12, 12], got {self.attack_db}")
        if not (-12.0 <= self.sustain_db <= 12.0):
            raise DSPConfigError(f"sustain_db must be in [-12, 12], got {self.sustain_db}")
        if self.sensitivity <= 0.0:
            raise DSPConfigError(f"sensitivity must be positive, got {self.sensitivity}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TransientShaperConfig:
        return cls(**data)


class TransientShaper:
    """SPL-style differential envelope transient designer (independent Attack & Sustain)."""

    def __init__(self, config: TransientShaperConfig | None = None) -> None:
        self.config = config or TransientShaperConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Shape transient attack and sustain envelopes of an AudioBuffer."""
        cfg = self.config
        if not cfg.enabled or buffer.num_samples == 0 or (abs(cfg.attack_db) < 1e-6 and abs(cfg.sustain_db) < 1e-6):
            return buffer.copy()

        sr = buffer.sample_rate
        # Linked rectified peak detector
        rect = np.max(np.abs(buffer.samples), axis=0)
        lvl_db = np.asarray(linear_to_db(rect, floor_db=-96.0), dtype=np.float64)

        fast_env = _smooth_envelope(lvl_db, cfg.fast_attack_ms, cfg.fast_release_ms, sr)
        slow_env = _smooth_envelope(lvl_db, cfg.slow_attack_ms, cfg.slow_release_ms, sr)

        # Positive difference (fast > slow) = transient attack; negative (slow > fast) = sustain/decay
        diff_db = (fast_env - slow_env) * cfg.sensitivity
        attack_mask = np.clip(diff_db / 12.0, 0.0, 1.0)
        sustain_mask = np.clip(-diff_db / 12.0, 0.0, 1.0)

        gain_db = attack_mask * cfg.attack_db + sustain_mask * cfg.sustain_db + cfg.output_gain_db
        gain_lin = np.asarray(db_to_linear(gain_db))[np.newaxis, :]
        return AudioBuffer(samples=buffer.samples * gain_lin, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class ClipperConfig:
    """Configuration for an oversampled hard/soft mastering clipper."""

    ceiling_db: float = -0.5
    input_gain_db: float = 0.0
    curve: ClipperCurve = "quintic"
    softness: float = 0.35
    oversample_factor: int = 4
    mix: float = 1.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.ceiling_db > 0.0:
            raise DSPConfigError(f"ceiling_db must be <= 0.0, got {self.ceiling_db}")
        if self.curve not in ("hard", "tanh", "atan", "cubic", "quintic"):
            raise DSPConfigError(f"Invalid clipper curve: {self.curve}")
        if not (0.0 <= self.softness <= 1.0):
            raise DSPConfigError(f"softness must be in [0, 1], got {self.softness}")
        if self.oversample_factor not in (1, 2, 4, 8):
            raise DSPConfigError(f"oversample_factor must be 1, 2, 4, or 8, got {self.oversample_factor}")
        if not (0.0 <= self.mix <= 1.0):
            raise DSPConfigError(f"mix must be in [0, 1], got {self.mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ClipperConfig:
        return cls(**data)


class OversampledClipper:
    """Oversampled mastering clipper with hard, tanh, atan, cubic, and quintic soft-knee curves."""

    def __init__(self, config: ClipperConfig | None = None) -> None:
        self.config = config or ClipperConfig()
        self.last_clipped_ratio: float = 0.0

    def _clip_array(self, x: NDArray[np.float64], ceil_lin: float) -> NDArray[np.float64]:
        norm = x / max(ceil_lin, EPSILON)
        curve = self.config.curve
        if curve == "hard" or self.config.softness <= 1e-6:
            y = np.clip(norm, -1.0, 1.0)
        elif curve == "tanh":
            k = 1.0 + 3.0 * (1.0 - self.config.softness)
            y = np.tanh(norm * k) / np.tanh(k)
            y = np.clip(y, -1.0, 1.0)
        elif curve == "atan":
            k = 1.5 + 4.0 * (1.0 - self.config.softness)
            y = (2.0 / np.pi) * np.arctan(norm * k)
            y = np.clip(y, -1.0, 1.0)
        elif curve == "cubic":
            # Smooth knee starting at (1 - softness) up to 1.0
            knee_start = max(0.1, 1.0 - 0.65 * self.config.softness)
            abs_n = np.abs(norm)
            sign_n = np.sign(norm)
            y = norm.copy()
            over = abs_n > knee_start
            if np.any(over):
                span = max(1.0 - knee_start, 1e-3)
                t = np.clip((abs_n[over] - knee_start) / (1.5 * span), 0.0, 1.0)
                # Cubic Hermite saturation from knee_start to 1.0
                y[over] = sign_n[over] * (knee_start + span * (1.5 * t - 0.5 * (t ** 3)))
        else:
            # Quintic C2-continuous soft clipper
            knee_start = max(0.1, 1.0 - 0.7 * self.config.softness)
            abs_n = np.abs(norm)
            sign_n = np.sign(norm)
            y = norm.copy()
            over = abs_n > knee_start
            if np.any(over):
                span = max(1.0 - knee_start, 1e-3)
                t = np.clip((abs_n[over] - knee_start) / (2.0 * span), 0.0, 1.0)
                poly = 1.875 * t - 1.25 * (t ** 3) + 0.375 * (t ** 5)
                y[over] = sign_n[over] * (knee_start + span * poly)
        return np.asarray(y * ceil_lin, dtype=np.float64)

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply oversampled clipping to an AudioBuffer."""
        cfg = self.config
        if not cfg.enabled or buffer.num_samples == 0:
            self.last_clipped_ratio = 0.0
            return buffer.copy()

        sr = buffer.sample_rate
        n = buffer.num_samples
        ceil_lin = float(db_to_linear(cfg.ceiling_db))
        driven = buffer.samples * float(db_to_linear(cfg.input_gain_db))
        self.last_clipped_ratio = float(np.mean(np.abs(driven) > ceil_lin))

        os_f = cfg.oversample_factor
        if os_f > 1:
            wet_chs = []
            for ch in range(buffer.num_channels):
                up = resample_poly(driven[ch], up=os_f, down=1)
                clipped_up = self._clip_array(up, ceil_lin)
                down = resample_poly(clipped_up, up=1, down=os_f)[:n]
                if down.shape[0] < n:
                    down = np.pad(down, (0, n - down.shape[0]))
                wet_chs.append(down)
            wet = np.vstack(wet_chs)
        else:
            wet = self._clip_array(driven, ceil_lin)

        # Final safety guard at the ceiling.
        if os_f > 1:
            # Downsampling a clipped signal can overshoot the ceiling slightly
            # (Gibbs ringing). A hard clip here would re-introduce the aliasing
            # that oversampling removed, so trim the oversampled result with a
            # single constant gain instead (waveshape and alias rejection kept).
            wet_peak = float(np.max(np.abs(wet))) if wet.size else 0.0
            if wet_peak > ceil_lin:
                wet = wet * (ceil_lin / wet_peak)
        else:
            wet = np.clip(wet, -ceil_lin, ceil_lin)
        out = (1.0 - cfg.mix) * buffer.samples + cfg.mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class MultibandSaturationConfig:
    """Configuration for a phase-coherent LR4 multi-band harmonic saturator."""

    crossover_freqs: tuple[float, ...] = (140.0, 2500.0)
    bands: list[SaturationConfig] = field(default_factory=list)
    enabled: bool = True

    def __post_init__(self) -> None:
        self.crossover_freqs = tuple(float(f) for f in self.crossover_freqs)
        expected = len(self.crossover_freqs) + 1
        if not self.bands:
            self.bands = [
                SaturationConfig(mode="tape", drive_db=1.5, mix=0.10, enabled=True),
                SaturationConfig(mode="tube", drive_db=3.0, warmth=0.2, mix=0.20, enabled=True),
                SaturationConfig(mode="exciter", drive_db=2.5, mix=0.12, enabled=True),
            ][:expected]
            while len(self.bands) < expected:
                self.bands.append(SaturationConfig(mode="tape", drive_db=2.0, mix=0.15, enabled=True))
        elif len(self.bands) != expected:
            raise DSPConfigError(f"Expected {expected} saturation bands, got {len(self.bands)}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "crossover_freqs": list(self.crossover_freqs),
            "bands": [b.to_dict() for b in self.bands],
            "enabled": self.enabled,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MultibandSaturationConfig:
        return cls(
            crossover_freqs=tuple(float(f) for f in data.get("crossover_freqs", (140.0, 2500.0))),
            bands=[SaturationConfig.from_dict(b) for b in data.get("bands", [])],
            enabled=bool(data.get("enabled", True)),
        )


class MultibandSaturator:
    """Multi-band harmonic saturation using phase-coherent LR4 crossovers."""

    def __init__(self, config: MultibandSaturationConfig | None = None) -> None:
        self.config = config or MultibandSaturationConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Split audio into bands, saturate each band independently, and sum flat."""
        if not self.config.enabled or buffer.num_samples == 0:
            return buffer.copy()

        xover = LinkwitzRileyCrossover(self.config.crossover_freqs, buffer.sample_rate)
        split = xover.split(buffer.samples)
        processed = []
        for idx, b in enumerate(split):
            sat = HarmonicExciter(self.config.bands[idx])
            processed.append(sat.process(AudioBuffer(samples=b, sample_rate=buffer.sample_rate)).samples)
        return AudioBuffer(samples=xover.sum_bands(processed), sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


# --- Mid/Side & Classic Studio EQ Helper Builders ---

def create_ms_mastering_eq(
    side_hpf_hz: float = 120.0,
    mid_presence_db: float = 1.0,
    side_air_db: float = 1.5,
    linear_phase: bool = False,
) -> ParametricEQConfig:
    """Build a classic Mid/Side mastering EQ (tight mono sub, focused vocal mid, airy sides)."""
    return ParametricEQConfig(
        linear_phase=linear_phase,
        bands=[
            EQBand(freq_hz=26.0, filter_type=FilterType.HIGHPASS, q=0.707, channel_mode="mid"),
            EQBand(freq_hz=side_hpf_hz, filter_type=FilterType.HIGHPASS, q=0.707, channel_mode="side"),
            EQBand(freq_hz=2800.0, gain_db=mid_presence_db, q=1.1, filter_type=FilterType.PEAK, channel_mode="mid"),
            EQBand(freq_hz=9000.0, gain_db=side_air_db, q=0.7, filter_type=FilterType.HIGHSHELF, channel_mode="side"),
        ],
    )


def create_tilt_eq(tilt_db: float, pivot_hz: float = 1000.0, linear_phase: bool = False) -> ParametricEQConfig:
    """Create a broad tonal tilt EQ (positive = brighter, negative = warmer) pivoted at pivot_hz."""
    half = 0.5 * tilt_db
    return ParametricEQConfig(
        linear_phase=linear_phase,
        bands=[
            EQBand(freq_hz=pivot_hz, gain_db=-half, q=0.5, filter_type=FilterType.LOWSHELF),
            EQBand(freq_hz=pivot_hz, gain_db=half, q=0.5, filter_type=FilterType.HIGHSHELF),
        ],
    )


def create_pultec_low_end_trick(
    freq_hz: float = 60.0,
    boost_db: float = 3.0,
    attenuate_db: float = 2.5,
) -> ParametricEQConfig:
    """Emulate the classic Pultec EQP-1A simultaneous low-end boost + slightly higher dip."""
    return ParametricEQConfig(
        bands=[
            EQBand(freq_hz=freq_hz, gain_db=boost_db, q=0.75, filter_type=FilterType.LOWSHELF),
            EQBand(freq_hz=freq_hz * 1.9, gain_db=-abs(attenuate_db), q=1.1, filter_type=FilterType.PEAK),
        ]
    )


# --- Perceptual A/B Comparison Helpers ---

def loudness_match_ab(
    reference: AudioBuffer,
    candidate: AudioBuffer,
    tolerance_lu: float = 0.05,
) -> tuple[AudioBuffer, float]:
    """Match candidate's integrated BS.1770 LUFS to reference for unbiased blind A/B comparison.

    Returns (gain_matched_candidate, applied_gain_db).
    """
    ref_lufs = measure_loudness(reference).integrated_lufs
    cand_lufs = measure_loudness(candidate).integrated_lufs
    if ref_lufs <= -69.5 or cand_lufs <= -69.5:
        return candidate.copy(), 0.0
    delta = ref_lufs - cand_lufs
    if abs(delta) <= tolerance_lu:
        return candidate.copy(), 0.0
    return candidate.apply_gain_db(delta), float(delta)


def compute_delta_residual(original: AudioBuffer, processed: AudioBuffer) -> AudioBuffer:
    """Compute the delta residual (processed - original) to audition exactly what DSP changed."""
    if original.sample_rate != processed.sample_rate:
        raise DSPConfigError("compute_delta_residual requires matching sample rates")
    n = min(original.num_samples, processed.num_samples)
    ch = min(original.num_channels, processed.num_channels)
    diff = processed.samples[:ch, :n] - original.samples[:ch, :n]
    return AudioBuffer(samples=diff, sample_rate=original.sample_rate, metadata={"mode": "delta_residual"})
