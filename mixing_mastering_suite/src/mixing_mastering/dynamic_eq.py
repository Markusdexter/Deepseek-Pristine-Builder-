"""Dynamic Equalizer (envelope-driven bell/shelf bands) and Split-Band / Wideband De-Esser."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import sosfilt, sosfilt_zi

from .dynamics import (
    Compressor,
    CompressorConfig,
    _compute_static_gr_db,
    _smooth_envelope,
)
from .eq import ChannelMode
from .filters import FilterType, LinkwitzRileyCrossover, apply_sos, design_biquad
from .stereo import decode_ms, encode_ms
from .types import AudioBuffer, DSPConfigError, db_to_linear, linear_to_db

DynamicMode = Literal["compress", "expand"]
DeEsserMode = Literal["split_band", "wideband"]


@dataclass
class DynamicEQBand:
    """Configuration for a single envelope-driven dynamic EQ band."""

    freq_hz: float
    q: float = 1.4
    filter_type: FilterType | str = FilterType.PEAK
    static_gain_db: float = 0.0
    threshold_db: float = -24.0
    ratio: float = 3.0
    max_dynamic_db: float = 6.0
    mode: DynamicMode = "compress"
    attack_ms: float = 10.0
    release_ms: float = 80.0
    knee_db: float = 4.0
    sidechain_q: float | None = None
    channel_mode: ChannelMode = "stereo"
    enabled: bool = True

    def __post_init__(self) -> None:
        if isinstance(self.filter_type, str):
            self.filter_type = FilterType(self.filter_type.lower())
        if self.filter_type not in (FilterType.PEAK, FilterType.LOWSHELF, FilterType.HIGHSHELF):
            raise DSPConfigError(
                f"DynamicEQBand supports peak, lowshelf, or highshelf, got {self.filter_type}"
            )
        if self.freq_hz <= 0.0:
            raise DSPConfigError(f"freq_hz must be positive, got {self.freq_hz}")
        if self.q <= 0.0:
            raise DSPConfigError(f"q must be positive, got {self.q}")
        if self.ratio < 1.0:
            raise DSPConfigError(f"ratio must be >= 1.0, got {self.ratio}")
        if self.max_dynamic_db < 0.0:
            raise DSPConfigError(f"max_dynamic_db must be >= 0, got {self.max_dynamic_db}")
        if self.mode not in ("compress", "expand"):
            raise DSPConfigError(f"mode must be 'compress' or 'expand', got {self.mode}")
        if self.channel_mode not in ("stereo", "mid", "side", "left", "right"):
            raise DSPConfigError(f"Invalid channel_mode: {self.channel_mode}")

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["filter_type"] = self.filter_type.value if isinstance(self.filter_type, FilterType) else str(self.filter_type)
        return d

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DynamicEQBand:
        return cls(**data)


@dataclass
class DynamicEQConfig:
    """Configuration for a multi-band DynamicEQ processor."""

    bands: list[DynamicEQBand] = field(default_factory=list)
    block_size: int = 128
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.block_size < 16:
            raise DSPConfigError(f"block_size must be >= 16, got {self.block_size}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "bands": [b.to_dict() for b in self.bands],
            "block_size": self.block_size,
            "enabled": self.enabled,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DynamicEQConfig:
        return cls(
            bands=[DynamicEQBand.from_dict(b) for b in data.get("bands", [])],
            block_size=int(data.get("block_size", 128)),
            enabled=bool(data.get("enabled", True)),
        )


class DynamicEQ:
    """Multi-band dynamic equalizer using bandpass sidechain detection and block-updated RBJ biquads.

    Each band isolates its target frequency region via a sidechain filter, computes a smooth
    attack/release level envelope, maps threshold excess into dynamic boost or cut, and
    applies stateful block-by-block biquad filtering with zero boundary discontinuities.
    """

    def __init__(self, config: DynamicEQConfig | None = None) -> None:
        self.config = config or DynamicEQConfig()
        self.band_max_dynamic_db: list[float] = []

    def _sidechain_level_db(
        self,
        signal: NDArray[np.float64],
        band: DynamicEQBand,
        sample_rate: int,
    ) -> NDArray[np.float64]:
        """Extract RMS level (dBFS) of the band's sidechain frequency region."""
        nyquist = 0.5 * sample_rate
        freq = min(max(band.freq_hz, 15.0), nyquist * 0.95)
        sc_q = band.sidechain_q if band.sidechain_q is not None else max(0.5, band.q)

        if band.filter_type == FilterType.LOWSHELF:
            sc_sos = design_biquad(FilterType.LOWPASS, freq, sample_rate, q=0.7071)
        elif band.filter_type == FilterType.HIGHSHELF:
            sc_sos = design_biquad(FilterType.HIGHPASS, freq, sample_rate, q=0.7071)
        else:
            sc_sos = design_biquad(FilterType.BANDPASS, freq, sample_rate, q=sc_q)

        sc = apply_sos(signal, sc_sos)
        # Linked energy across channels
        if sc.ndim == 2:
            energy = np.mean(sc ** 2, axis=0)
        else:
            energy = sc ** 2

        win = max(1, round(0.010 * sample_rate))  # 10 ms RMS detector window
        csum = np.cumsum(np.pad(energy, (win, 0), mode="constant"))
        rms = np.sqrt(np.maximum((csum[win:] - csum[:-win]) / float(win), 0.0))
        return np.asarray(linear_to_db(rms, floor_db=-120.0), dtype=np.float64)

    def _process_single_band(
        self,
        arr: NDArray[np.float64],
        band: DynamicEQBand,
        sample_rate: int,
    ) -> tuple[NDArray[np.float64], float]:
        """Apply one dynamic EQ band to a 1D or 2D channel array."""
        was_1d = arr.ndim == 1
        x = arr[np.newaxis, :] if was_1d else arr
        n_ch, n_samples = x.shape
        if n_samples == 0:
            return arr.copy(), 0.0

        level_db = self._sidechain_level_db(x, band, sample_rate)

        if band.mode == "compress":
            raw_mod = _compute_static_gr_db(
                level_db,
                threshold_db=band.threshold_db,
                ratio=band.ratio,
                knee_db=band.knee_db,
            )
            smooth_mod = _smooth_envelope(raw_mod, band.attack_ms, band.release_ms, sample_rate)
            dyn_db = -np.minimum(smooth_mod, band.max_dynamic_db)
        else:
            # Upward/downward expansion: boost when above threshold (or cut below)
            raw_mod = _compute_static_gr_db(
                level_db,
                threshold_db=band.threshold_db,
                ratio=band.ratio,
                knee_db=band.knee_db,
            )
            smooth_mod = _smooth_envelope(raw_mod, band.attack_ms, band.release_ms, sample_rate)
            dyn_db = np.minimum(smooth_mod, band.max_dynamic_db)

        max_dyn = float(np.max(np.abs(dyn_db)))
        total_gain_curve = band.static_gain_db + dyn_db

        # Stateful block-by-block biquad filtering
        block = self.config.block_size
        nyquist = 0.5 * sample_rate
        freq = min(max(band.freq_hz, 10.0), nyquist * 0.98)

        out = np.empty_like(x)
        init_sos = design_biquad(band.filter_type, freq, sample_rate, q=band.q, gain_db=float(total_gain_curve[0]))
        zi_base = sosfilt_zi(init_sos)
        states = [zi_base * x[ch, 0] for ch in range(n_ch)]

        for start in range(0, n_samples, block):
            end = min(start + block, n_samples)
            block_gain = float(np.mean(total_gain_curve[start:end]))
            sos = design_biquad(band.filter_type, freq, sample_rate, q=band.q, gain_db=block_gain)
            for ch in range(n_ch):
                y_blk, states[ch] = sosfilt(sos, x[ch, start:end], zi=states[ch])
                out[ch, start:end] = y_blk

        return (out[0] if was_1d else out), max_dyn

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Process an AudioBuffer through all enabled dynamic EQ bands."""
        if not self.config.enabled or buffer.num_samples == 0 or not self.config.bands:
            self.band_max_dynamic_db = [0.0] * len(self.config.bands)
            return buffer.copy()

        samples = buffer.samples.copy()
        sr = buffer.sample_rate
        self.band_max_dynamic_db = []

        for band in self.config.bands:
            if not band.enabled:
                self.band_max_dynamic_db.append(0.0)
                continue

            if band.channel_mode == "stereo" or samples.shape[0] != 2:
                samples, max_dyn = self._process_single_band(samples, band, sr)
            elif band.channel_mode in ("mid", "side"):
                mid, side = encode_ms(samples)
                if band.channel_mode == "mid":
                    mid, max_dyn = self._process_single_band(mid, band, sr)
                else:
                    side, max_dyn = self._process_single_band(side, band, sr)
                samples = decode_ms(mid, side)
            elif band.channel_mode == "left":
                samples[0], max_dyn = self._process_single_band(samples[0], band, sr)
            else:
                samples[1], max_dyn = self._process_single_band(samples[1], band, sr)

            self.band_max_dynamic_db.append(max_dyn)

        return AudioBuffer(samples=samples, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class DeEsserConfig:
    """Configuration for a split-band or wideband vocal/mastering de-esser."""

    freq_low_hz: float = 4500.0
    freq_high_hz: float = 10000.0
    threshold_db: float = -24.0
    ratio: float = 4.0
    max_reduction_db: float = 8.0
    attack_ms: float = 2.0
    release_ms: float = 40.0
    mode: DeEsserMode = "split_band"
    listen_sibilance: bool = False
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.freq_low_hz <= 0.0 or self.freq_high_hz <= self.freq_low_hz:
            raise DSPConfigError(
                f"DeEsser requires 0 < freq_low_hz < freq_high_hz, got {self.freq_low_hz}..{self.freq_high_hz}"
            )
        if self.ratio < 1.0:
            raise DSPConfigError(f"ratio must be >= 1.0, got {self.ratio}")
        if self.max_reduction_db < 0.0:
            raise DSPConfigError(f"max_reduction_db must be >= 0, got {self.max_reduction_db}")
        if self.mode not in ("split_band", "wideband"):
            raise DSPConfigError(f"Invalid DeEsser mode: {self.mode}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DeEsserConfig:
        return cls(**data)


class DeEsser:
    """Split-band (LR4 crossover) and wideband sidechain de-esser for sibilance control."""

    def __init__(self, config: DeEsserConfig | None = None) -> None:
        self.config = config or DeEsserConfig()
        self.last_max_gr_db: float = 0.0

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Attenuate excessive sibilance in an AudioBuffer."""
        if not self.config.enabled or buffer.num_samples == 0:
            self.last_max_gr_db = 0.0
            return buffer.copy()

        sr = buffer.sample_rate
        nyquist = 0.5 * sr
        f_lo = min(self.config.freq_low_hz, nyquist * 0.85)
        f_hi = min(self.config.freq_high_hz, nyquist * 0.95)
        if f_hi <= f_lo + 100.0:
            return buffer.copy()

        if self.config.mode == "split_band":
            xover = LinkwitzRileyCrossover((f_lo, f_hi), sample_rate=sr)
            low_b, sib_b, air_b = xover.split(buffer.samples)
            if self.config.listen_sibilance:
                self.last_max_gr_db = 0.0
                return AudioBuffer(samples=sib_b, sample_rate=sr, metadata=dict(buffer.metadata))

            comp = Compressor(
                CompressorConfig(
                    threshold_db=self.config.threshold_db,
                    ratio=self.config.ratio,
                    attack_ms=self.config.attack_ms,
                    release_ms=self.config.release_ms,
                    knee_db=3.0,
                    detection_mode="rms",
                    rms_window_ms=5.0,
                    sidechain_hpf_hz=None,
                )
            )
            sib_buf = comp.process(AudioBuffer(samples=sib_b, sample_rate=sr))
            # Respect max_reduction_db by blending if reduction exceeded cap
            self.last_max_gr_db = min(comp.last_max_gr_db, self.config.max_reduction_db)
            if comp.last_max_gr_db > self.config.max_reduction_db and comp.last_max_gr_db > 1e-6:
                ratio_cap = self.config.max_reduction_db / comp.last_max_gr_db
                sib_out = (1.0 - ratio_cap) * sib_b + ratio_cap * sib_buf.samples
            else:
                sib_out = sib_buf.samples

            summed = xover.sum_bands([low_b, sib_out, air_b])
            return AudioBuffer(samples=summed, sample_rate=sr, metadata=dict(buffer.metadata))

        # Wideband mode: bandpass sidechain detector drives full-band attenuation
        center_hz = float(np.sqrt(f_lo * f_hi))
        bw_q = center_hz / max(f_hi - f_lo, 1.0)
        sc_sos = design_biquad(FilterType.BANDPASS, center_hz, sr, q=bw_q)
        sib_sc = apply_sos(buffer.samples, sc_sos)
        if self.config.listen_sibilance:
            self.last_max_gr_db = 0.0
            return AudioBuffer(samples=sib_sc, sample_rate=sr, metadata=dict(buffer.metadata))

        peak_sc = np.max(np.abs(sib_sc), axis=0)
        lvl_db = np.asarray(linear_to_db(peak_sc, floor_db=-120.0), dtype=np.float64)
        static_gr = _compute_static_gr_db(lvl_db, self.config.threshold_db, self.config.ratio, knee_db=3.0)
        smooth_gr = np.minimum(
            _smooth_envelope(static_gr, self.config.attack_ms, self.config.release_ms, sr),
            self.config.max_reduction_db,
        )
        self.last_max_gr_db = float(np.max(smooth_gr))
        gain = np.asarray(db_to_linear(-smooth_gr))[np.newaxis, :]
        return AudioBuffer(samples=buffer.samples * gain, sample_rate=sr, metadata=dict(buffer.metadata))
