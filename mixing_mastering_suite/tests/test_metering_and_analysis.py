"""Tests for ITU-R BS.1770-4 / EBU R128 loudness metering, true peak, and spectral analysis."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.analysis import analyze_audio
from mixing_mastering.metering import measure_loudness, measure_true_peak_db
from mixing_mastering.types import AudioBuffer, db_to_linear


@pytest.mark.parametrize("sr", [48000, 44100])
def test_bs1770_calibration_sine_waves(sr: int) -> None:
    """Verify ITU-R BS.1770-4 / EBU Tech 3341 calibration vectors at 48 kHz and 44.1 kHz.

    - 997 Hz mono sine at -20 dBFS peak -> ~ -23.01 LUFS
    - 997 Hz stereo sine at -23 dBFS peak -> ~ -23.00 LUFS
    - 997 Hz stereo sine at -20 dBFS peak -> ~ -20.00 LUFS
    """
    dur_s = 2.0
    t = np.arange(int(dur_s * sr), dtype=np.float64) / sr

    amp_m20 = float(db_to_linear(-20.0))
    mono_m20 = AudioBuffer(samples=(amp_m20 * np.sin(2.0 * np.pi * 997.0 * t))[np.newaxis, :], sample_rate=sr)
    rep_mono = measure_loudness(mono_m20)
    assert pytest.approx(rep_mono.integrated_lufs, abs=0.15) == -23.01

    amp_m23 = float(db_to_linear(-23.0))
    st_m23 = AudioBuffer(samples=np.tile(amp_m23 * np.sin(2.0 * np.pi * 997.0 * t), (2, 1)), sample_rate=sr)
    rep_st23 = measure_loudness(st_m23)
    assert pytest.approx(rep_st23.integrated_lufs, abs=0.15) == -23.00

    st_m20 = AudioBuffer(samples=np.tile(amp_m20 * np.sin(2.0 * np.pi * 997.0 * t), (2, 1)), sample_rate=sr)
    rep_st20 = measure_loudness(st_m20)
    assert pytest.approx(rep_st20.integrated_lufs, abs=0.15) == -20.00


def test_bs1770_gating_and_lra() -> None:
    sr = 48000
    t4 = np.arange(4 * sr, dtype=np.float64) / sr
    # 4 seconds loud (-14 LUFS-ish) + 4 seconds silence -> gating should ignore silence!
    loud = float(db_to_linear(-14.0)) * np.sin(2.0 * np.pi * 997.0 * t4)
    silent = np.zeros_like(t4)
    buf_gated = AudioBuffer(samples=np.tile(np.concatenate([loud, silent]), (2, 1)), sample_rate=sr)
    rep = measure_loudness(buf_gated)
    assert pytest.approx(rep.integrated_lufs, abs=0.3) == -14.0

    # Dynamic program: 4s at -26 dBFS + 4s at -14 dBFS -> LRA should be substantial (> 6 LU)
    quiet = float(db_to_linear(-26.0)) * np.sin(2.0 * np.pi * 997.0 * t4)
    buf_dyn = AudioBuffer(samples=np.tile(np.concatenate([quiet, loud]), (2, 1)), sample_rate=sr)
    rep_dyn = measure_loudness(buf_dyn)
    assert rep_dyn.loudness_range_lu > 6.0


def test_true_peak_detects_intersample_peak() -> None:
    sr = 48000
    # Quarter-Nyquist (12 kHz) sine sampled at +45 deg phase: samples are +/- 0.7071 (-3.01 dBFS)
    # while true continuous peak is 1.0 (0.0 dBTP)!
    n = 4800
    idx = np.arange(n, dtype=np.float64)
    x = np.sin(0.5 * np.pi * idx + 0.25 * np.pi)
    buf = AudioBuffer(samples=x[np.newaxis, :], sample_rate=sr)
    assert pytest.approx(buf.peak_db(), abs=0.05) == -3.01
    tp = measure_true_peak_db(buf, oversample_factor=4)
    assert tp > -0.25, f"Expected true peak near 0 dBTP, got {tp:.2f} dBTP"


def test_analyze_audio_diagnostics() -> None:
    sr = 48000
    rng = np.random.default_rng(7)
    # White noise has flat spectrum (tilt ~ 0 dB/oct)
    noise = rng.normal(0.0, 0.08, size=(2, sr * 2))
    noise[0] += 0.02  # Inject DC offset
    noise[0, 50:55] = 1.0  # Inject clipped samples
    buf = AudioBuffer(samples=noise, sample_rate=sr)

    ana = analyze_audio(buf)
    assert len(ana.bands) == 7
    assert ana.dc_offset_max > 0.015
    assert ana.clipped_samples >= 5
    assert 3000.0 < ana.spectral_centroid_hz < 18000.0
    assert "Spectral Balance" in ana.summary()
