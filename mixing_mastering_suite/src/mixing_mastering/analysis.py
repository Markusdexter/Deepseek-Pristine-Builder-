"""Spectral, dynamic, and stereo field analysis for mixing and mastering diagnostics."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

import numpy as np

from .filters import FilterType, apply_sos, design_biquad
from .metering import LoudnessReport, compute_spectrum, measure_loudness
from .stereo import mid_side_ratio_db, phase_correlation, stereo_balance_db
from .types import EPSILON, AudioBuffer

# Standard 7-band mastering spectral regions (name, low_hz, high_hz)
SPECTRAL_BANDS: tuple[tuple[str, float, float], ...] = (
    ("sub", 20.0, 60.0),
    ("bass", 60.0, 250.0),
    ("low_mid", 250.0, 500.0),
    ("mid", 500.0, 2000.0),
    ("upper_mid", 2000.0, 4000.0),
    ("presence", 4000.0, 8000.0),
    ("air", 8000.0, 20000.0),
)


@dataclass
class SpectralBandEnergy:
    """Energy statistics for a single frequency band."""

    name: str
    low_hz: float
    high_hz: float
    energy_db: float
    relative_db: float


@dataclass
class AudioAnalysis:
    """Comprehensive spectral, dynamic, stereo, and technical analysis of an AudioBuffer."""

    loudness: LoudnessReport
    bands: list[SpectralBandEnergy]
    spectral_centroid_hz: float
    spectral_rolloff_hz: float
    spectral_tilt_db_per_oct: float
    phase_correlation: float
    low_end_correlation: float
    stereo_balance_db: float
    mid_side_ratio_db: float
    dc_offset_max: float
    clipped_samples: int

    def band_map(self) -> dict[str, SpectralBandEnergy]:
        """Return a dict mapping band name to SpectralBandEnergy."""
        return {b.name: b for b in self.bands}

    def to_dict(self) -> dict[str, Any]:
        return {
            "loudness": self.loudness.to_dict(),
            "bands": [asdict(b) for b in self.bands],
            "spectral_centroid_hz": self.spectral_centroid_hz,
            "spectral_rolloff_hz": self.spectral_rolloff_hz,
            "spectral_tilt_db_per_oct": self.spectral_tilt_db_per_oct,
            "phase_correlation": self.phase_correlation,
            "low_end_correlation": self.low_end_correlation,
            "stereo_balance_db": self.stereo_balance_db,
            "mid_side_ratio_db": self.mid_side_ratio_db,
            "dc_offset_max": self.dc_offset_max,
            "clipped_samples": self.clipped_samples,
        }

    def summary(self) -> str:
        """Return a human-readable diagnostic report."""
        lines = [
            "=== Loudness & Dynamics ===",
            self.loudness.summary(),
            "",
            "=== Spectral Balance ===",
            f"Spectral Centroid   : {self.spectral_centroid_hz:7.1f} Hz",
            f"Spectral Rolloff 85%: {self.spectral_rolloff_hz:7.1f} Hz",
            f"Spectral Tilt       : {self.spectral_tilt_db_per_oct:+7.2f} dB/oct",
        ]
        for b in self.bands:
            lines.append(
                f"  {b.name:<10s} ({b.low_hz:5.0f}-{b.high_hz:5.0f} Hz): "
                f"{b.energy_db:6.1f} dB  (rel {b.relative_db:+5.1f} dB)"
            )
        lines.extend(
            [
                "",
                "=== Stereo & Technical ===",
                f"Phase Correlation   : {self.phase_correlation:+.3f}",
                f"Low-End (<150Hz) Cor: {self.low_end_correlation:+.3f}",
                f"L/R Balance         : {self.stereo_balance_db:+.2f} dB",
                f"Side/Mid Ratio      : {self.mid_side_ratio_db:+.2f} dB",
                f"Max DC Offset       : {self.dc_offset_max:.6f}",
                f"Clipped Samples     : {self.clipped_samples}",
            ]
        )
        return "\n".join(lines)


def analyze_audio(buffer: AudioBuffer) -> AudioAnalysis:
    """Run full loudness, spectral, stereo, and technical analysis on an AudioBuffer."""
    loudness = measure_loudness(buffer)
    freqs, mag_db = compute_spectrum(buffer, nperseg=4096)
    lin_power = np.power(10.0, mag_db / 10.0) if mag_db.size > 0 else np.array([], dtype=np.float64)

    # 7-band energy distribution
    raw_band_db: list[tuple[str, float, float, float]] = []
    for name, lo, hi in SPECTRAL_BANDS:
        if freqs.size == 0:
            raw_band_db.append((name, lo, hi, -120.0))
            continue
        mask = (freqs >= lo) & (freqs < min(hi, 0.495 * buffer.sample_rate))
        if np.any(mask):
            band_pow = float(np.mean(lin_power[mask]))
            e_db = float(10.0 * np.log10(max(band_pow, 1e-24)))
        else:
            e_db = -120.0
        raw_band_db.append((name, lo, hi, e_db))

    mean_band_db = float(np.mean([x[3] for x in raw_band_db])) if raw_band_db else -120.0
    bands = [
        SpectralBandEnergy(
            name=name,
            low_hz=lo,
            high_hz=hi,
            energy_db=e_db,
            relative_db=e_db - mean_band_db,
        )
        for name, lo, hi, e_db in raw_band_db
    ]

    # Spectral centroid, 85% rolloff, and log-frequency tilt (dB/octave)
    if freqs.size > 1 and np.sum(lin_power) > EPSILON:
        valid = (freqs >= 20.0) & (freqs <= min(20000.0, 0.49 * buffer.sample_rate))
        f_v = freqs[valid]
        p_v = lin_power[valid]
        m_v = mag_db[valid]
        total_p = float(np.sum(p_v))
        if total_p > EPSILON and f_v.size > 2:
            centroid = float(np.sum(f_v * p_v) / total_p)
            cum_p = np.cumsum(p_v) / total_p
            rolloff_idx = int(np.searchsorted(cum_p, 0.85))
            rolloff = float(f_v[min(rolloff_idx, f_v.size - 1)])
            # Weighted linear regression of dB vs log2(freq)
            log2_f = np.log2(f_v)
            slope = float(np.polyfit(log2_f, m_v, deg=1)[0])
        else:
            centroid, rolloff, slope = 0.0, 0.0, 0.0
    else:
        centroid, rolloff, slope = 0.0, 0.0, 0.0

    # Stereo metrics & low-end correlation (< 150 Hz)
    corr = phase_correlation(buffer)
    if buffer.is_stereo and buffer.num_samples > 32 and buffer.sample_rate > 400:
        lp_sos = design_biquad(FilterType.LOWPASS, 150.0, buffer.sample_rate, q=0.7071)
        low_buf = AudioBuffer(samples=apply_sos(buffer.samples, lp_sos), sample_rate=buffer.sample_rate)
        low_corr = phase_correlation(low_buf)
    else:
        low_corr = 1.0

    balance = stereo_balance_db(buffer)
    ms_ratio = mid_side_ratio_db(buffer)

    dc_max = float(np.max(np.abs(np.mean(buffer.samples, axis=1)))) if buffer.num_samples > 0 else 0.0
    clipped = int(np.sum(np.abs(buffer.samples) >= 0.9999)) if buffer.num_samples > 0 else 0

    return AudioAnalysis(
        loudness=loudness,
        bands=bands,
        spectral_centroid_hz=centroid,
        spectral_rolloff_hz=rolloff,
        spectral_tilt_db_per_oct=slope,
        phase_correlation=corr,
        low_end_correlation=low_corr,
        stereo_balance_db=balance,
        mid_side_ratio_db=ms_ratio,
        dc_offset_max=dc_max,
        clipped_samples=clipped,
    )
