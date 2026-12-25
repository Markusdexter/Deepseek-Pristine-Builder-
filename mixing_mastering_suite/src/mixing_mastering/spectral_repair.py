"""Spectral repair & restoration: STFT Wiener denoiser, dynamic resonance suppressor, de-clicker, and de-hummer.

Follows the canonical restorative-before-colour invariant: repair removes mains hum, clicks,
broadband noise, and harsh narrowband resonances before tonal EQ, saturation, or dynamics.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.ndimage import median_filter
from scipy.signal import istft, stft

from .filters import FilterType, apply_sos, cascade_sos, design_biquad
from .types import EPSILON, AudioBuffer, DSPConfigError, db_to_linear


@dataclass
class DeHumConfig:
    """Configuration for a mains-hum harmonic notch bank (50 Hz or 60 Hz)."""

    fundamental_hz: float = 60.0
    num_harmonics: int = 5
    q: float = 25.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.fundamental_hz <= 0.0:
            raise DSPConfigError(f"fundamental_hz must be positive, got {self.fundamental_hz}")
        if self.num_harmonics < 1:
            raise DSPConfigError(f"num_harmonics must be >= 1, got {self.num_harmonics}")
        if self.q <= 0.0:
            raise DSPConfigError(f"q must be positive, got {self.q}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DeHumConfig:
        return cls(**data)


class DeHummer:
    """Cascaded high-Q RBJ notch filter bank removing 50/60 Hz mains hum and harmonics."""

    def __init__(self, config: DeHumConfig | None = None) -> None:
        self.config = config or DeHumConfig()

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        if not self.config.enabled or buffer.num_samples == 0:
            return buffer.copy()
        nyq = 0.5 * buffer.sample_rate
        sections = []
        for h in range(1, self.config.num_harmonics + 1):
            freq = self.config.fundamental_hz * h
            if freq >= nyq * 0.95:
                break
            sections.append(design_biquad(FilterType.NOTCH, freq, buffer.sample_rate, q=self.config.q))
        if not sections:
            return buffer.copy()
        sos = cascade_sos(sections)
        return AudioBuffer(samples=apply_sos(buffer.samples, sos), sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


@dataclass
class DeClickConfig:
    """Configuration for an impulse/click detector and local interpolation repairer."""

    threshold_sigma: float = 6.0
    max_click_samples: int = 8
    window_size: int = 65
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.threshold_sigma <= 1.0:
            raise DSPConfigError(f"threshold_sigma must be > 1.0, got {self.threshold_sigma}")
        if self.max_click_samples < 1:
            raise DSPConfigError("max_click_samples must be >= 1")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> DeClickConfig:
        return cls(**data)


class DeClicker:
    """Detects transient digital/vinyl clicks via second-difference outlier analysis and repairs by interpolation."""

    def __init__(self, config: DeClickConfig | None = None) -> None:
        self.config = config or DeClickConfig()
        self.last_repaired_clicks: int = 0

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        if not self.config.enabled or buffer.num_samples < 16:
            self.last_repaired_clicks = 0
            return buffer.copy()

        out = buffer.samples.copy()
        total_repaired = 0
        max_len = self.config.max_click_samples
        thresh_sig = self.config.threshold_sigma

        for ch in range(buffer.num_channels):
            x = out[ch]
            # Second-order difference accentuates sharp 1-to-N sample discontinuities
            d2 = np.abs(np.diff(x, n=2, prepend=x[0], append=x[-1]))
            # Robust local scale via MAD (median absolute deviation)
            med = float(np.median(d2))
            mad = float(np.median(np.abs(d2 - med))) * 1.4826 + 1e-9
            outliers = np.where(d2 > med + thresh_sig * mad)[0]
            if outliers.size == 0:
                continue

            # Group adjacent outlier indices into contiguous click spans
            spans: list[tuple[int, int]] = []
            start = int(outliers[0])
            prev = start
            for idx in outliers[1:]:
                i = int(idx)
                if i <= prev + 2:
                    prev = i
                else:
                    spans.append((start, prev))
                    start = prev = i
            spans.append((start, prev))

            n = x.shape[0]
            for s, e in spans:
                span_len = e - s + 1
                if span_len > max_len:
                    continue
                left_i = max(0, s - 1)
                right_i = min(n - 1, e + 1)
                if right_i <= left_i + 1:
                    continue
                # Smooth linear interpolation across the repaired click span
                interp_vals = np.linspace(x[left_i], x[right_i], right_i - left_i + 1)
                x[left_i : right_i + 1] = interp_vals
                total_repaired += 1

        self.last_repaired_clicks = total_repaired
        return AudioBuffer(samples=out, sample_rate=buffer.sample_rate, metadata=dict(buffer.metadata))


@dataclass
class SpectralDeNoiseConfig:
    """Configuration for COLA STFT Wiener / spectral-subtraction broadband denoiser."""

    nperseg: int = 2048
    hop_fraction: float = 0.25
    oversubtraction: float = 1.6
    spectral_floor_db: float = -24.0
    noise_percentile: float = 15.0
    smoothing: float = 0.65
    mix: float = 1.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.nperseg < 256 or (self.nperseg & (self.nperseg - 1)) != 0:
            raise DSPConfigError(f"nperseg must be a power of 2 >= 256, got {self.nperseg}")
        if not (0.0 < self.hop_fraction <= 0.5):
            raise DSPConfigError(f"hop_fraction must be in (0, 0.5], got {self.hop_fraction}")
        if not (0.0 <= self.mix <= 1.0):
            raise DSPConfigError(f"mix must be in [0, 1], got {self.mix}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SpectralDeNoiseConfig:
        return cls(**data)


class SpectralDeNoiser:
    """COLA-compliant STFT Wiener denoiser with automatic or explicit noise-floor estimation."""

    def __init__(self, config: SpectralDeNoiseConfig | None = None) -> None:
        self.config = config or SpectralDeNoiseConfig()

    def process(
        self,
        buffer: AudioBuffer,
        noise_profile: AudioBuffer | None = None,
    ) -> AudioBuffer:
        """Reduce broadband noise in an AudioBuffer using smoothed Wiener spectral gain."""
        cfg = self.config
        if not cfg.enabled or cfg.mix <= 1e-6 or buffer.num_samples < cfg.nperseg:
            return buffer.copy()

        sr = buffer.sample_rate
        nperseg = min(cfg.nperseg, buffer.num_samples)
        noverlap = int(round(nperseg * (1.0 - cfg.hop_fraction)))
        floor_lin = float(db_to_linear(cfg.spectral_floor_db))
        alpha = float(np.clip(cfg.smoothing, 0.0, 0.95))

        out = np.empty_like(buffer.samples)
        for ch in range(buffer.num_channels):
            _, _, zxx = stft(buffer.samples[ch], fs=sr, window="hann", nperseg=nperseg, noverlap=noverlap)
            power = np.abs(zxx) ** 2

            if noise_profile is not None and noise_profile.num_samples >= nperseg:
                n_ch = min(ch, noise_profile.num_channels - 1)
                _, _, z_noise = stft(noise_profile.samples[n_ch], fs=sr, window="hann", nperseg=nperseg, noverlap=noverlap)
                noise_psd = np.mean(np.abs(z_noise) ** 2, axis=1, keepdims=True)
            else:
                # Select the quietest time frames by broadband energy and average their PSD
                frame_energy = np.sum(power, axis=0)
                k_quiet = max(1, int(round(frame_energy.shape[0] * (cfg.noise_percentile / 100.0))))
                quiet_idx = np.argsort(frame_energy)[:k_quiet]
                noise_psd = np.mean(power[:, quiet_idx], axis=1, keepdims=True)

            # Wiener-style spectral gain with oversubtraction and floor
            clean_est = np.maximum(power - cfg.oversubtraction * noise_psd, 0.0)
            gain = np.sqrt(clean_est / np.maximum(power, EPSILON))
            gain = np.maximum(gain, floor_lin)

            # Temporal smoothing across frames to suppress musical-noise artifacts
            if alpha > 0.0 and gain.shape[1] > 1:
                smoothed = gain.copy()
                for t in range(1, gain.shape[1]):
                    smoothed[:, t] = alpha * smoothed[:, t - 1] + (1.0 - alpha) * gain[:, t]
                gain = smoothed

            _, recon = istft(zxx * gain, fs=sr, window="hann", nperseg=nperseg, noverlap=noverlap)
            n = buffer.num_samples
            if recon.shape[0] < n:
                recon = np.pad(recon, (0, n - recon.shape[0]))
            else:
                recon = recon[:n]
            out[ch] = (1.0 - cfg.mix) * buffer.samples[ch] + cfg.mix * recon

        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))


@dataclass
class ResonanceSuppressorConfig:
    """Configuration for a dynamic STFT narrowband resonance suppressor (Soothe-style)."""

    min_freq_hz: float = 500.0
    max_freq_hz: float = 12000.0
    threshold_db: float = 6.0
    depth_db: float = 6.0
    median_bins: int = 15
    nperseg: int = 2048
    hop_fraction: float = 0.25
    mix: float = 1.0
    enabled: bool = True

    def __post_init__(self) -> None:
        if self.min_freq_hz <= 0.0 or self.max_freq_hz <= self.min_freq_hz:
            raise DSPConfigError("ResonanceSuppressor requires 0 < min_freq_hz < max_freq_hz")
        if self.depth_db < 0.0 or self.threshold_db < 0.0:
            raise DSPConfigError("threshold_db and depth_db must be >= 0")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ResonanceSuppressorConfig:
        return cls(**data)


class ResonanceSuppressor:
    """Detects narrowband spectral peaks protruding above the local spectral envelope and attenuates them."""

    def __init__(self, config: ResonanceSuppressorConfig | None = None) -> None:
        self.config = config or ResonanceSuppressorConfig()
        self.last_max_suppression_db: float = 0.0

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        cfg = self.config
        if not cfg.enabled or cfg.mix <= 1e-6 or buffer.num_samples < cfg.nperseg:
            self.last_max_suppression_db = 0.0
            return buffer.copy()

        sr = buffer.sample_rate
        nperseg = min(cfg.nperseg, buffer.num_samples)
        noverlap = int(round(nperseg * (1.0 - cfg.hop_fraction)))
        med_k = max(3, cfg.median_bins | 1)

        out = np.empty_like(buffer.samples)
        max_sup = 0.0

        for ch in range(buffer.num_channels):
            freqs, _, zxx = stft(buffer.samples[ch], fs=sr, window="hann", nperseg=nperseg, noverlap=noverlap)
            mag = np.abs(zxx)
            mag_db = 20.0 * np.log10(np.maximum(mag, 1e-12))

            # Local smooth spectral envelope along frequency axis per frame
            local_env_db = median_filter(mag_db, size=(med_k, 1), mode="nearest")
            protrusion_db = mag_db - local_env_db

            band_mask = (freqs >= cfg.min_freq_hz) & (freqs <= min(cfg.max_freq_hz, 0.48 * sr))
            atten_db = np.zeros_like(protrusion_db)
            excess = np.maximum(0.0, protrusion_db - cfg.threshold_db)
            atten_db[band_mask, :] = np.minimum(excess[band_mask, :] * 0.75, cfg.depth_db)

            if atten_db.size > 0:
                max_sup = max(max_sup, float(np.max(atten_db)))

            gain = np.power(10.0, -atten_db / 20.0)
            _, recon = istft(zxx * gain, fs=sr, window="hann", nperseg=nperseg, noverlap=noverlap)
            n = buffer.num_samples
            recon = recon[:n] if recon.shape[0] >= n else np.pad(recon, (0, n - recon.shape[0]))
            out[ch] = (1.0 - cfg.mix) * buffer.samples[ch] + cfg.mix * recon

        self.last_max_suppression_db = max_sup
        return AudioBuffer(samples=out, sample_rate=sr, metadata=dict(buffer.metadata))
