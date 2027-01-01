"""Studio modulation & spatial effects: Stereo Chorus, Flanger, Allpass Phaser, and Auto-Panner."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import lfilter

from .types import AudioBuffer, DSPConfigError

LFOShape = Literal["sine", "triangle"]


def _generate_lfo(
    num_samples: int,
    sample_rate: int,
    rate_hz: float,
    phase_rad: float = 0.0,
    shape: LFOShape = "sine",
) -> NDArray[np.float64]:
    """Generate a bipolar LFO in [-1.0, +1.0]."""
    t = np.arange(num_samples, dtype=np.float64) / float(sample_rate)
    ph = 2.0 * np.pi * rate_hz * t + phase_rad
    if shape == "triangle":
        return (2.0 / np.pi) * np.arcsin(np.sin(ph))
    return np.sin(ph)


def _fractional_delay_read(x: NDArray[np.float64], delay_samples: NDArray[np.float64]) -> NDArray[np.float64]:
    """Vectorized linear-interpolated fractional delay line read."""
    n = x.shape[0]
    idx = np.arange(n, dtype=np.float64) - delay_samples
    i0 = np.floor(idx).astype(np.int64)
    frac = idx - i0
    i1 = i0 + 1

    valid0 = (i0 >= 0) & (i0 < n)
    valid1 = (i1 >= 0) & (i1 < n)
    v0 = np.where(valid0, x[np.clip(i0, 0, n - 1)], 0.0)
    v1 = np.where(valid1, x[np.clip(i1, 0, n - 1)], 0.0)
    return (1.0 - frac) * v0 + frac * v1


@dataclass
class ChorusConfig:
    """Configuration for a multi-voice stereo LFO chorus."""

    rate_hz: float = 0.8
    depth_ms: float = 3.5
    base_delay_ms: float = 12.0
    voices: int = 2
    stereo_spread_deg: float = 90.0
    wet_mix: float = 0.35
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.rate_hz <= 0.0 or self.depth_ms < 0.0 or self.base_delay_ms <= self.depth_ms:
            raise DSPConfigError("Chorus requires rate_hz > 0 and base_delay_ms > depth_ms >= 0")
        if self.voices < 1 or self.voices > 6:
            raise DSPConfigError(f"voices must be in [1, 6], got {self.voices}")
        if not (0.0 <= self.wet_mix <= 1.0):
            raise DSPConfigError(f"wet_mix must be in [0, 1], got {self.wet_mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ChorusConfig:
        return cls(**data)


class StereoChorus:
    """Multi-voice fractional-delay stereo chorus with quadrature LFO spreading."""

    def __init__(self, config: ChorusConfig | None = None) -> None:
        self.config = config or ChorusConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        cfg = self.config
        if not cfg.enabled or cfg.wet_mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        n = buffer.num_samples
        dry = buffer.samples
        wet = np.zeros_like(dry)
        spread_rad = np.deg2rad(cfg.stereo_spread_deg)

        for ch in range(buffer.num_channels):
            ch_wet = np.zeros(n, dtype=np.float64)
            for v in range(cfg.voices):
                v_phase = (2.0 * np.pi * v / cfg.voices) + (ch * spread_rad)
                lfo = _generate_lfo(n, sr, cfg.rate_hz * (1.0 + 0.07 * v), phase_rad=v_phase)
                d_ms = cfg.base_delay_ms + cfg.depth_ms * lfo
                d_samp = np.maximum(0.5, 0.001 * d_ms * sr)
                ch_wet += _fractional_delay_read(dry[ch], d_samp)
            wet[ch] = ch_wet / float(cfg.voices)

        out = (1.0 - cfg.wet_mix) * dry + cfg.wet_mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class FlangerConfig:
    """Configuration for a feedback stereo flanger."""

    rate_hz: float = 0.35
    depth_ms: float = 2.0
    base_delay_ms: float = 2.5
    feedback: float = 0.45
    invert_feedback: bool = False
    stereo_phase_deg: float = 90.0
    wet_mix: float = 0.45
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.rate_hz <= 0.0 or self.base_delay_ms <= self.depth_ms:
            raise DSPConfigError("Flanger requires rate_hz > 0 and base_delay_ms > depth_ms")
        if not (0.0 <= abs(self.feedback) < 0.92):
            raise DSPConfigError(f"|feedback| must be < 0.92, got {self.feedback}")
        if not (0.0 <= self.wet_mix <= 1.0):
            raise DSPConfigError(f"wet_mix must be in [0, 1], got {self.wet_mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> FlangerConfig:
        return cls(**data)


class StereoFlanger:
    """Time-varying comb-sweep stereo flanger with positive or negative feedback."""

    def __init__(self, config: FlangerConfig | None = None) -> None:
        self.config = config or FlangerConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        cfg = self.config
        if not cfg.enabled or cfg.wet_mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        n = buffer.num_samples
        dry = buffer.samples
        fb = -cfg.feedback if cfg.invert_feedback else cfg.feedback
        wet = np.zeros_like(dry)

        for ch in range(buffer.num_channels):
            ph = ch * np.deg2rad(cfg.stereo_phase_deg)
            lfo = _generate_lfo(n, sr, cfg.rate_hz, phase_rad=ph, shape="triangle")
            d_samp = np.maximum(1.0, 0.001 * (cfg.base_delay_ms + cfg.depth_ms * lfo) * sr)

            # Iterative feedback approximation (converges rapidly for |fb| < 0.92, fully vectorized)
            tap = _fractional_delay_read(dry[ch], d_samp)
            acc = tap.copy()
            g = fb
            for _ in range(12):
                if abs(g) < 1e-3:
                    break
                tap = _fractional_delay_read(tap, d_samp)
                acc += g * tap
                g *= fb
            wet[ch] = acc

        out = (1.0 - cfg.wet_mix) * dry + cfg.wet_mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class PhaserConfig:
    """Configuration for a multi-stage cascaded first-order allpass stereo phaser."""

    rate_hz: float = 0.4
    min_freq_hz: float = 300.0
    max_freq_hz: float = 2800.0
    stages: int = 4
    feedback: float = 0.3
    stereo_phase_deg: float = 90.0
    wet_mix: float = 0.5
    block_size: int = 64
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.stages < 2 or self.stages % 2 != 0:
            raise DSPConfigError(f"Phaser stages must be an even integer >= 2, got {self.stages}")
        if self.min_freq_hz <= 0.0 or self.max_freq_hz <= self.min_freq_hz:
            raise DSPConfigError("Phaser requires 0 < min_freq_hz < max_freq_hz")
        if not (0.0 <= self.wet_mix <= 1.0):
            raise DSPConfigError(f"wet_mix must be in [0, 1], got {self.wet_mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PhaserConfig:
        return cls(**data)


class StereoPhaser:
    """Cascaded first-order allpass phaser with block-updated LFO notch sweep."""

    def __init__(self, config: PhaserConfig | None = None) -> None:
        self.config = config or PhaserConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        cfg = self.config
        if not cfg.enabled or cfg.wet_mix <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        n = buffer.num_samples
        dry = buffer.samples
        wet = np.empty_like(dry)
        blk = max(16, cfg.block_size)
        log_min = np.log(cfg.min_freq_hz)
        log_max = np.log(min(cfg.max_freq_hz, 0.45 * sr))

        for ch in range(buffer.num_channels):
            ph = ch * np.deg2rad(cfg.stereo_phase_deg)
            lfo = 0.5 * (1.0 + _generate_lfo(n, sr, cfg.rate_hz, phase_rad=ph))
            x = dry[ch]
            y_out = np.empty(n, dtype=np.float64)
            zi_list = [np.zeros(1, dtype=np.float64) for _ in range(cfg.stages)]

            for start in range(0, n, blk):
                end = min(start + blk, n)
                f_cur = float(np.exp(log_min + (log_max - log_min) * float(np.mean(lfo[start:end]))))
                tan_w = float(np.tan(np.pi * f_cur / sr))
                a1 = (tan_w - 1.0) / (tan_w + 1.0)
                b = np.array([a1, 1.0], dtype=np.float64)
                a = np.array([1.0, a1], dtype=np.float64)

                seg = x[start:end]
                for s_idx in range(cfg.stages):
                    seg, zi_list[s_idx] = lfilter(b, a, seg, zi=zi_list[s_idx])
                y_out[start:end] = seg

            wet[ch] = y_out

        out = (1.0 - cfg.wet_mix) * dry + cfg.wet_mix * wet
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class AutoPanConfig:
    """Configuration for a tempo-syncable stereo auto-panner / tremolo."""

    rate_hz: float = 1.5
    depth: float = 0.7
    shape: LFOShape = "sine"
    bpm: float | None = None
    note_div: float | None = None
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.bpm is not None and self.bpm > 0.0 and self.note_div is not None and self.note_div > 0.0:
            self.rate_hz = (self.bpm / 60.0) * (self.note_div / 4.0)
        if self.rate_hz <= 0.0:
            raise DSPConfigError(f"rate_hz must be positive, got {self.rate_hz}")
        if not (0.0 <= self.depth <= 1.0):
            raise DSPConfigError(f"depth must be in [0, 1], got {self.depth}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AutoPanConfig:
        return cls(**data)


class AutoPanner:
    """Constant-power stereo auto-panner (and mono tremolo when input is mono)."""

    def __init__(self, config: AutoPanConfig | None = None) -> None:
        self.config = config or AutoPanConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        cfg = self.config
        if not cfg.enabled or cfg.depth <= 1e-6 or buffer.num_samples == 0:
            return buffer.copy()

        sr = buffer.sample_rate
        n = buffer.num_samples
        lfo = _generate_lfo(n, sr, cfg.rate_hz, shape=cfg.shape)
        out = buffer.samples.copy()

        if buffer.is_stereo:
            # Constant-power pan oscillation around center
            pan = lfo * cfg.depth
            angle = 0.5 * (pan + 1.0) * (0.5 * np.pi)
            gl = np.cos(angle) * np.sqrt(2.0)
            gr = np.sin(angle) * np.sqrt(2.0)
            out[0] *= gl
            out[1] *= gr
        else:
            # Mono tremolo
            gain = 1.0 - 0.5 * cfg.depth * (1.0 - lfo)
            out[0] *= gain

        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))
