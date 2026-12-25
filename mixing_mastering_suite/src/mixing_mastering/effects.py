"""Audio effects: Freeverb/Schroeder algorithmic reverb, stereo/ping-pong delay, and harmonic saturation."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import lfilter, resample_poly

from .filters import FilterType, apply_sos, design_biquad
from .types import AudioBuffer, DSPConfigError, db_to_linear

SaturationMode = Literal["tape", "tube", "soft_clip", "exciter"]

# Classic Freeverb comb and allpass delay lengths at 44100 Hz (mutually prime)
_COMB_TUNINGS_44K: tuple[int, ...] = (1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617)
_ALLPASS_TUNINGS_44K: tuple[int, ...] = (556, 441, 341, 225)
_STEREO_SPREAD_44K: int = 23


def _damped_comb_filter(
    x: NDArray[np.float64],
    delay_samples: int,
    feedback: float,
    damping: float,
) -> NDArray[np.float64]:
    """Fast vectorized lowpass-damped feedback comb filter using scipy.signal.lfilter.

    Transfer function for damped comb:
      H(z) = (1 - d * z^-1) / (1 - d * z^-1 - g * (1 - d) * z^-D)
    """
    d = float(np.clip(damping, 0.0, 0.95))
    g = float(np.clip(feedback, 0.0, 0.98))
    delay = max(2, int(delay_samples))

    b = np.array([1.0, -d], dtype=np.float64)
    a = np.zeros(delay + 1, dtype=np.float64)
    a[0] = 1.0
    a[1] = -d
    a[delay] = -g * (1.0 - d)
    return np.asarray(lfilter(b, a, x), dtype=np.float64)


def _schroeder_allpass(
    x: NDArray[np.float64],
    delay_samples: int,
    feedback: float = 0.5,
) -> NDArray[np.float64]:
    """Fast vectorized Schroeder allpass diffuser using scipy.signal.lfilter.

    Transfer function:
      H(z) = (-g + z^-D) / (1 - g * z^-D)
    """
    g = float(np.clip(feedback, 0.0, 0.9))
    delay = max(2, int(delay_samples))

    b = np.zeros(delay + 1, dtype=np.float64)
    b[0] = -g
    b[delay] = 1.0

    a = np.zeros(delay + 1, dtype=np.float64)
    a[0] = 1.0
    a[delay] = -g
    return np.asarray(lfilter(b, a, x), dtype=np.float64)


@dataclass
class ReverbConfig:
    """Configuration for Freeverb/Schroeder-style stereo algorithmic reverb."""

    room_size: float = 0.55
    damping: float = 0.45
    predelay_ms: float = 18.0
    wet_mix: float = 0.15
    width: float = 1.0
    low_cut_hz: float = 150.0
    high_cut_hz: float = 9000.0
    enabled: bool = False

    def __post_init__(self) -> None:
        if not (0.0 <= self.room_size <= 1.0):
            raise DSPConfigError(f"room_size must be in [0, 1], got {self.room_size}")
        if not (0.0 <= self.damping <= 1.0):
            raise DSPConfigError(f"damping must be in [0, 1], got {self.damping}")
        if self.predelay_ms < 0.0:
            raise DSPConfigError(f"predelay_ms must be >= 0, got {self.predelay_ms}")
        if not (0.0 <= self.wet_mix <= 1.0):
            raise DSPConfigError(f"wet_mix must be in [0, 1], got {self.wet_mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ReverbConfig:
        return cls(**data)


class AlgorithmicReverb:
    """Stereo Schroeder/Freeverb algorithmic reverb with pre-delay and wet EQ."""

    def __init__(self, config: ReverbConfig | None = None) -> None:
        self.config = config or ReverbConfig()

    def _process_channel(self, mono_in: NDArray[np.float64], sample_rate: int, spread_offset: int) -> NDArray[np.float64]:
        scale = sample_rate / 44100.0
        feedback = 0.28 + 0.68 * self.config.room_size
        damp = 0.1 + 0.75 * self.config.damping

        comb_sum = np.zeros_like(mono_in, dtype=np.float64)
        for base_delay in _COMB_TUNINGS_44K:
            d = max(4, int(round((base_delay + spread_offset) * scale)))
            comb_sum += _damped_comb_filter(mono_in, d, feedback=feedback, damping=damp)
        comb_sum /= float(np.sqrt(len(_COMB_TUNINGS_44K)))

        diffused = comb_sum
        for base_ap in _ALLPASS_TUNINGS_44K:
            d_ap = max(4, int(round((base_ap + spread_offset) * scale)))
            diffused = _schroeder_allpass(diffused, d_ap, feedback=0.5)
        return diffused

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply algorithmic reverb to an AudioBuffer."""
        if not self.config.enabled or self.config.wet_mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        dry = buffer.samples

        # Sum input to mono feed for classic reverb tank excitation
        tank_in = np.mean(dry, axis=0) * 0.5

        # Apply pre-delay
        predelay_samples = int(round(0.001 * self.config.predelay_ms * sr))
        if predelay_samples > 0:
            if predelay_samples < tank_in.shape[0]:
                delayed = np.zeros_like(tank_in)
                delayed[predelay_samples:] = tank_in[:-predelay_samples]
                tank_in = delayed
            else:
                tank_in = np.zeros_like(tank_in)

        if buffer.is_stereo:
            spread = int(round(_STEREO_SPREAD_44K * (sr / 44100.0)))
            wet_l = self._process_channel(tank_in, sr, spread_offset=0)
            wet_r = self._process_channel(tank_in, sr, spread_offset=spread)
            # Stereo width blending between wet L and R
            w1 = 0.5 * (1.0 + self.config.width)
            w2 = 0.5 * (1.0 - self.config.width)
            wet = np.vstack([wet_l * w1 + wet_r * w2, wet_r * w1 + wet_l * w2])
        else:
            wet_m = self._process_channel(tank_in, sr, spread_offset=0)
            wet = np.tile(wet_m, (buffer.num_channels, 1))

        # Shape wet return with low-cut and high-cut filters
        if 0.0 < self.config.low_cut_hz < 0.45 * sr:
            wet = apply_sos(wet, design_biquad(FilterType.HIGHPASS, self.config.low_cut_hz, sr, q=0.7071))
        if 0.0 < self.config.high_cut_hz < 0.48 * sr:
            wet = apply_sos(wet, design_biquad(FilterType.LOWPASS, self.config.high_cut_hz, sr, q=0.7071))

        mix = self.config.wet_mix
        out = (1.0 - mix) * dry + mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class DelayConfig:
    """Configuration for a stereo / ping-pong feedback delay with tone filtering."""

    left_delay_ms: float = 250.0
    right_delay_ms: float = 375.0
    feedback: float = 0.35
    ping_pong: bool = False
    low_cut_hz: float = 200.0
    high_cut_hz: float = 6000.0
    wet_mix: float = 0.15
    bpm: float | None = None
    left_note_div: float | None = None
    right_note_div: float | None = None
    enabled: bool = False

    def __post_init__(self) -> None:
        if self.bpm is not None and self.bpm > 0.0:
            quarter_ms = 60000.0 / self.bpm
            if self.left_note_div is not None and self.left_note_div > 0.0:
                self.left_delay_ms = quarter_ms * (4.0 / self.left_note_div)
            if self.right_note_div is not None and self.right_note_div > 0.0:
                self.right_delay_ms = quarter_ms * (4.0 / self.right_note_div)
        if self.left_delay_ms <= 0.0 or self.right_delay_ms <= 0.0:
            raise DSPConfigError("Delay times must be positive")
        if not (0.0 <= self.feedback < 0.98):
            raise DSPConfigError(f"feedback must be in [0.0, 0.98), got {self.feedback}")
        if not (0.0 <= self.wet_mix <= 1.0):
            raise DSPConfigError(f"wet_mix must be in [0, 1], got {self.wet_mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DelayConfig:
        return cls(**data)


class StereoDelay:
    """Stereo and ping-pong delay with feedback filtering."""

    def __init__(self, config: DelayConfig | None = None) -> None:
        self.config = config or DelayConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply stereo or ping-pong delay to an AudioBuffer."""
        if not self.config.enabled or self.config.wet_mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        dry = buffer.samples
        n = buffer.num_samples
        d_l = max(1, int(round(0.001 * self.config.left_delay_ms * sr)))
        d_r = max(1, int(round(0.001 * self.config.right_delay_ms * sr)))
        fb = self.config.feedback

        if not buffer.is_stereo or not self.config.ping_pong:
            wet = np.zeros_like(dry)
            for ch in range(buffer.num_channels):
                d = d_l if ch == 0 else d_r
                # Feedback delay line: y[n] = x[n - d] + fb * y[n - d]
                x_del = np.zeros(n, dtype=np.float64)
                if d < n:
                    x_del[d:] = dry[ch, :-d]
                a = np.zeros(d + 1, dtype=np.float64)
                a[0] = 1.0
                a[d] = -fb
                wet[ch] = lfilter([1.0], a, x_del)
        else:
            # Ping-pong stereo delay using block-shifted iterative taps (converges rapidly for fb < 0.98)
            wet = np.zeros((2, n), dtype=np.float64)
            mono_src = 0.5 * (dry[0] + dry[1])
            tap_l = np.zeros(n, dtype=np.float64)
            tap_r = np.zeros(n, dtype=np.float64)
            if d_l < n:
                tap_l[d_l:] = mono_src[:-d_l]
            gain = 1.0
            max_taps = 48
            for _ in range(max_taps):
                if gain < 1e-4:
                    break
                wet[0] += tap_l * gain
                # Cross-feed L -> R
                tap_r.fill(0.0)
                if d_r < n:
                    tap_r[d_r:] = tap_l[:-d_r]
                gain *= fb
                if gain < 1e-4:
                    break
                wet[1] += tap_r * gain
                # Cross-feed R -> L
                tap_l.fill(0.0)
                if d_l < n:
                    tap_l[d_l:] = tap_r[:-d_l]
                gain *= fb

        if 0.0 < self.config.low_cut_hz < 0.45 * sr:
            wet = apply_sos(wet, design_biquad(FilterType.HIGHPASS, self.config.low_cut_hz, sr, q=0.7071))
        if 0.0 < self.config.high_cut_hz < 0.48 * sr:
            wet = apply_sos(wet, design_biquad(FilterType.LOWPASS, self.config.high_cut_hz, sr, q=0.7071))

        mix = self.config.wet_mix
        out = (1.0 - mix) * dry + mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class SaturationConfig:
    """Configuration for oversampled harmonic saturation and high-frequency exciter."""

    mode: SaturationMode = "tape"
    drive_db: float = 3.0
    warmth: float = 0.15
    exciter_freq_hz: float = 3500.0
    mix: float = 0.25
    output_trim_db: float = 0.0
    oversample_factor: int = 2
    enabled: bool = False

    def __post_init__(self) -> None:
        if self.mode not in ("tape", "tube", "soft_clip", "exciter"):
            raise DSPConfigError(f"Invalid saturation mode: {self.mode}")
        if not (0.0 <= self.mix <= 1.0):
            raise DSPConfigError(f"mix must be in [0, 1], got {self.mix}")
        if self.oversample_factor not in (1, 2, 4):
            raise DSPConfigError(f"oversample_factor must be 1, 2, or 4, got {self.oversample_factor}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SaturationConfig:
        return cls(**data)


class HarmonicExciter:
    """Oversampled analog-modeled saturator (tape/tube/soft-clip) and HF harmonic exciter."""

    def __init__(self, config: SaturationConfig | None = None) -> None:
        self.config = config or SaturationConfig()

    def _waveshape(self, x: NDArray[np.float64], drive: float) -> NDArray[np.float64]:
        mode = self.config.mode
        driven = x * drive
        if mode == "tape":
            # Smooth symmetric odd-harmonic saturation normalized by drive
            y = np.tanh(driven) / np.tanh(max(drive, 1e-3))
        elif mode == "tube":
            # Asymmetric triode-inspired transfer curve (even + odd harmonics)
            bias = self.config.warmth * 0.35
            y = np.tanh(driven + bias) - np.tanh(bias)
            y /= max(np.tanh(drive), 1e-3)
        elif mode == "soft_clip":
            # Cubic polynomial soft clipper
            clipped = np.clip(driven, -1.5, 1.5)
            y = (clipped - (clipped ** 3) / 6.75) / max(drive, 1.0)
        else:
            # Exciter: gentle 2nd + 3rd order harmonics
            y = np.tanh(driven * 1.4) - 0.12 * (driven ** 2)
            y = y - np.mean(y, axis=-1, keepdims=True)
        return np.asarray(y, dtype=np.float64)

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply oversampled harmonic saturation or high-frequency excitation."""
        if not self.config.enabled or self.config.mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        dry = buffer.samples
        n = buffer.num_samples
        drive = float(db_to_linear(self.config.drive_db))
        os_factor = self.config.oversample_factor

        src = dry
        if self.config.mode == "exciter" and 0.0 < self.config.exciter_freq_hz < 0.45 * sr:
            hp = design_biquad(FilterType.HIGHPASS, self.config.exciter_freq_hz, sr, q=0.7071)
            src = apply_sos(dry, hp)

        if os_factor > 1:
            wet_channels = []
            for ch in range(buffer.num_channels):
                up = resample_poly(src[ch], up=os_factor, down=1)
                shaped = self._waveshape(up, drive)
                down = resample_poly(shaped, up=1, down=os_factor)[:n]
                if down.shape[0] < n:
                    down = np.pad(down, (0, n - down.shape[0]))
                wet_channels.append(down)
            wet = np.vstack(wet_channels)
        else:
            wet = self._waveshape(src, drive)

        if self.config.mode == "exciter":
            out = dry + self.config.mix * wet
        else:
            out = (1.0 - self.config.mix) * dry + self.config.mix * wet

        if abs(self.config.output_trim_db) > 1e-6:
            out *= float(db_to_linear(self.config.output_trim_db))

        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))
