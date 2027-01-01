"""Parametric multi-band equalizer with minimum-phase IIR and linear-phase FIR modes."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import oaconvolve, sosfreqz

from .filters import FilterType, apply_sos, cascade_sos, design_biquad
from .types import AudioBuffer, DSPConfigError, db_to_linear

ChannelMode = Literal["stereo", "mid", "side", "left", "right"]


@dataclass
class EQBand:
    """Configuration for a single parametric EQ band."""

    freq_hz: float
    gain_db: float = 0.0
    q: float = 0.7071067811865476
    filter_type: FilterType | str = FilterType.PEAK
    enabled: bool = True
    channel_mode: ChannelMode = "stereo"

    def __post_init__(self) -> None:
        if isinstance(self.filter_type, str):
            self.filter_type = FilterType(self.filter_type.lower())
        if self.freq_hz <= 0.0:
            raise DSPConfigError(f"EQBand freq_hz must be positive, got {self.freq_hz}")
        if self.q <= 0.0:
            raise DSPConfigError(f"EQBand q must be positive, got {self.q}")
        if self.channel_mode not in ("stereo", "mid", "side", "left", "right"):
            raise DSPConfigError(f"Invalid channel_mode: {self.channel_mode}")

    def is_effective(self) -> bool:
        """Return True if this band modifies the signal."""
        if not self.enabled:
            return False
        if self.filter_type in (FilterType.PEAK, FilterType.LOWSHELF, FilterType.HIGHSHELF):
            return abs(self.gain_db) > 1e-6
        return True

    def to_dict(self) -> dict[str, Any]:
        """Serialize band to a JSON-compatible dictionary."""
        d = asdict(self)
        d["filter_type"] = self.filter_type.value if isinstance(self.filter_type, FilterType) else str(self.filter_type)
        return d

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> EQBand:
        """Deserialize band from a dictionary."""
        return cls(
            freq_hz=float(data["freq_hz"]),
            gain_db=float(data.get("gain_db", 0.0)),
            q=float(data.get("q", 0.7071067811865476)),
            filter_type=data.get("filter_type", "peak"),
            enabled=bool(data.get("enabled", True)),
            channel_mode=data.get("channel_mode", "stereo"),
        )


@dataclass
class ParametricEQConfig:
    """Configuration for a multi-band ParametricEQ."""

    bands: list[EQBand] = field(default_factory=list)
    linear_phase: bool = False
    fir_taps: int = 2049
    output_gain_db: float = 0.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.fir_taps < 65 or self.fir_taps % 2 == 0:
            raise DSPConfigError(
                f"fir_taps must be an odd integer >= 65, got {self.fir_taps}"
            )

    def to_dict(self) -> dict[str, Any]:
        """Serialize EQ configuration to a dictionary."""
        return {
            "bands": [b.to_dict() for b in self.bands],
            "linear_phase": self.linear_phase,
            "fir_taps": self.fir_taps,
            "output_gain_db": self.output_gain_db,
            "enabled": self.enabled,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ParametricEQConfig:
        """Deserialize EQ configuration from a dictionary."""
        return cls(
            bands=[EQBand.from_dict(b) for b in data.get("bands", [])],
            linear_phase=bool(data.get("linear_phase", False)),
            fir_taps=int(data.get("fir_taps", 2049)),
            output_gain_db=float(data.get("output_gain_db", 0.0)),
            enabled=bool(data.get("enabled", True)),
        )


def design_linear_phase_fir_from_sos(
    sos: NDArray[np.float64],
    sample_rate: int,
    num_taps: int = 2049,
) -> NDArray[np.float64]:
    """Synthesize a zero-phase (linear-phase) FIR kernel matching the magnitude of an SOS cascade.

    Evaluates |H(e^jw)| on a dense FFT grid, takes the inverse real FFT of the
    zero-phase magnitude spectrum, shifts the impulse to the center, and applies
    a Hann window to control sidelobes.
    """
    if num_taps % 2 == 0 or num_taps < 65:
        raise DSPConfigError(f"num_taps must be an odd integer >= 65, got {num_taps}")

    n_fft = 1
    while n_fft < num_taps * 4:
        n_fft *= 2

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)
    _, h = sosfreqz(sos, worN=freqs, fs=sample_rate)
    mag = np.abs(h)

    # Zero-phase impulse response via irfft, then circularly shift to center
    ir_full = np.fft.irfft(mag, n=n_fft)
    half = num_taps // 2
    ir_centered = np.concatenate([ir_full[-half:], ir_full[: half + 1]])
    window = np.hanning(num_taps)
    kernel = ir_centered * window
    return np.asarray(kernel, dtype=np.float64)


class ParametricEQ:
    """Multi-band parametric equalizer supporting minimum-phase IIR and linear-phase FIR.

    Supports stereo, Mid/Side, and Left/Right per-band routing when processing
    2-channel stereo audio buffers.
    """

    def __init__(self, config: ParametricEQConfig | None = None) -> None:
        self.config = config or ParametricEQConfig()

    def _build_sos_for_mode(
        self,
        sample_rate: int,
        channel_mode: ChannelMode,
    ) -> NDArray[np.float64] | None:
        nyquist = 0.5 * sample_rate
        sections: list[NDArray[np.float64]] = []
        for band in self.config.bands:
            if not band.is_effective() or band.channel_mode != channel_mode:
                continue
            freq = min(max(band.freq_hz, 1.0), nyquist * 0.99)
            sections.append(
                design_biquad(
                    filter_type=band.filter_type,
                    freq_hz=freq,
                    sample_rate=sample_rate,
                    q=band.q,
                    gain_db=band.gain_db,
                )
            )
        if not sections:
            return None
        return cascade_sos(sections)

    def _apply_filter_array(
        self,
        arr: NDArray[np.float64],
        sos: NDArray[np.float64],
        sample_rate: int,
    ) -> NDArray[np.float64]:
        if not self.config.linear_phase:
            return apply_sos(arr, sos)
        kernel = design_linear_phase_fir_from_sos(
            sos=sos,
            sample_rate=sample_rate,
            num_taps=self.config.fir_taps,
        )
        # Overlap-add FFT convolution with "same" mode preserves exact signal length and phase alignment
        if arr.ndim == 1:
            return np.asarray(oaconvolve(arr, kernel, mode="same"), dtype=np.float64)
        out = np.empty_like(arr)
        for ch in range(arr.shape[0]):
            out[ch] = oaconvolve(arr[ch], kernel, mode="same")
        return out

    def frequency_response(
        self,
        sample_rate: int,
        freqs_hz: NDArray[np.float64] | None = None,
        channel_mode: ChannelMode = "stereo",
    ) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
        """Evaluate combined magnitude response (dB) for bands matching channel_mode."""
        if freqs_hz is None:
            freqs_hz = np.geomspace(20.0, min(20000.0, 0.495 * sample_rate), 512)
        sos = self._build_sos_for_mode(sample_rate, channel_mode)
        if sos is None:
            return freqs_hz, np.full_like(freqs_hz, self.config.output_gain_db, dtype=np.float64)
        _, h = sosfreqz(sos, worN=freqs_hz, fs=sample_rate)
        mag_db = 20.0 * np.log10(np.maximum(np.abs(h), 1e-12)) + self.config.output_gain_db
        return np.asarray(freqs_hz, dtype=np.float64), np.asarray(mag_db, dtype=np.float64)

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Process an AudioBuffer through all enabled EQ bands."""
        if not self.config.enabled or buffer.num_samples == 0:
            return buffer.copy()

        samples = buffer.samples.copy()
        sr = buffer.sample_rate

        # 1. Global stereo (all channels) bands
        stereo_sos = self._build_sos_for_mode(sr, "stereo")
        if stereo_sos is not None:
            samples = self._apply_filter_array(samples, stereo_sos, sr)

        # 2. Stereo-specific M/S and L/R bands
        if samples.shape[0] == 2:
            mid_sos = self._build_sos_for_mode(sr, "mid")
            side_sos = self._build_sos_for_mode(sr, "side")
            if mid_sos is not None or side_sos is not None:
                inv_sqrt2 = 1.0 / np.sqrt(2.0)
                mid = (samples[0] + samples[1]) * inv_sqrt2
                side = (samples[0] - samples[1]) * inv_sqrt2
                if mid_sos is not None:
                    mid = self._apply_filter_array(mid, mid_sos, sr)
                if side_sos is not None:
                    side = self._apply_filter_array(side, side_sos, sr)
                samples[0] = (mid + side) * inv_sqrt2
                samples[1] = (mid - side) * inv_sqrt2

            left_sos = self._build_sos_for_mode(sr, "left")
            if left_sos is not None:
                samples[0] = self._apply_filter_array(samples[0], left_sos, sr)

            right_sos = self._build_sos_for_mode(sr, "right")
            if right_sos is not None:
                samples[1] = self._apply_filter_array(samples[1], right_sos, sr)

        if abs(self.config.output_gain_db) > 1e-6:
            samples *= float(db_to_linear(self.config.output_gain_db))

        return AudioBuffer(samples=samples, sample_rate=sr, metadata=dict(buffer.metadata))
