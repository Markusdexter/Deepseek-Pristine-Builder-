"""Tests for stereo M/S imaging, mono-bass, reverb, stereo/ping-pong delay, and saturation."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.effects import (
    AlgorithmicReverb,
    DelayConfig,
    HarmonicExciter,
    ReverbConfig,
    SaturationConfig,
    StereoDelay,
)
from mixing_mastering.stereo import (
    MultibandStereoImager,
    StereoImagerConfig,
    apply_stereo_width,
    decode_ms,
    encode_ms,
    haas_widener,
    mid_side_ratio_db,
    mono_below_freq,
    phase_correlation,
    stereo_balance_db,
)
from mixing_mastering.types import AudioBuffer


def test_ms_encode_decode_roundtrip_and_energy() -> None:
    rng = np.random.default_rng(10)
    stereo = rng.normal(0.0, 0.2, size=(2, 4096))
    mid, side = encode_ms(stereo)
    reconstructed = decode_ms(mid, side)
    assert np.max(np.abs(reconstructed - stereo)) < 1e-12
    # Energy preservation: M^2 + S^2 == L^2 + R^2
    assert pytest.approx(float(np.sum(mid ** 2 + side ** 2)), rel=1e-12) == float(np.sum(stereo ** 2))


def test_stereo_width_and_mono_bass() -> None:
    sr = 48000
    t = np.arange(sr, dtype=np.float64) / sr
    # Stereo sub-bass (L=60Hz, R=60Hz shifted) + stereo highs (L=4kHz, R=4.2kHz)
    left = 0.3 * np.sin(2.0 * np.pi * 60.0 * t) + 0.2 * np.sin(2.0 * np.pi * 4000.0 * t)
    right = 0.3 * np.sin(2.0 * np.pi * 60.0 * t + 1.2) + 0.2 * np.sin(2.0 * np.pi * 4200.0 * t)
    buf = AudioBuffer(samples=np.vstack([left, right]), sample_rate=sr)

    # Width 0 -> mono
    mono_out = apply_stereo_width(buf, width=0.0)
    assert pytest.approx(phase_correlation(mono_out), abs=1e-6) == 1.0

    # Width 1.5 -> higher Side/Mid ratio
    wide_out = apply_stereo_width(buf, width=1.5)
    assert mid_side_ratio_db(wide_out) > mid_side_ratio_db(buf) + 2.0

    # Mono below 150 Hz
    mb_out = mono_below_freq(buf, cutoff_hz=150.0)
    from mixing_mastering.filters import FilterType, apply_sos, design_biquad

    low_only = AudioBuffer(samples=apply_sos(mb_out.samples, design_biquad(FilterType.LOWPASS, 90.0, sr)), sample_rate=sr)
    assert phase_correlation(low_only) > 0.995


def test_multiband_stereo_imager_and_haas() -> None:
    rng = np.random.default_rng(42)
    buf = AudioBuffer(samples=rng.normal(0.0, 0.1, size=(2, 24000)), sample_rate=48000)
    imager = MultibandStereoImager(
        StereoImagerConfig(band_widths=[0.0, 1.0, 1.2, 1.3], mono_bass_hz=120.0, balance_db=2.0, enabled=True)
    )
    out = imager.process(buf)
    assert out.samples.shape == buf.samples.shape
    assert stereo_balance_db(out) > stereo_balance_db(buf) + 1.5

    haas = haas_widener(buf, delay_ms=6.0, mix=0.3)
    assert np.all(np.isfinite(haas.samples))


def test_algorithmic_reverb_creates_decaying_tail() -> None:
    sr = 48000
    imp = np.zeros((2, sr), dtype=np.float64)
    imp[:, 100] = 0.8
    buf = AudioBuffer(samples=imp, sample_rate=sr)

    rev = AlgorithmicReverb(ReverbConfig(room_size=0.7, damping=0.4, predelay_ms=10.0, wet_mix=0.5, enabled=True))
    out = rev.process(buf)
    # Tail energy after 50 ms should be significant and decay over time
    early = out.slice_seconds(0.05, 0.25).rms_linear()
    late = out.slice_seconds(0.6, 0.95).rms_linear()
    assert early > 1e-3
    assert late < early


def test_stereo_delay_and_ping_pong() -> None:
    sr = 48000
    imp = np.zeros((2, sr), dtype=np.float64)
    imp[:, 100] = 0.8
    buf = AudioBuffer(samples=imp, sample_rate=sr)

    delay = StereoDelay(
        DelayConfig(left_delay_ms=100.0, right_delay_ms=150.0, feedback=0.4, ping_pong=True, wet_mix=0.5, enabled=True)
    )
    out = delay.process(buf)
    # Expect energy near 100 ms in Left and near 250 ms (100+150) in Right
    l_echo = float(np.max(np.abs(out.samples[0, 4700:5100])))
    r_echo = float(np.max(np.abs(out.samples[1, 11800:12400])))
    assert l_echo > 0.05
    assert r_echo > 0.01

    # BPM sync check
    synced = DelayConfig(bpm=120.0, left_note_div=4.0, right_note_div=8.0, enabled=True)
    assert pytest.approx(synced.left_delay_ms, abs=0.1) == 500.0
    assert pytest.approx(synced.right_delay_ms, abs=0.1) == 250.0


@pytest.mark.parametrize("mode", ["tape", "tube", "soft_clip", "exciter"])
def test_harmonic_exciter_adds_harmonics(mode: str) -> None:
    sr = 48000
    t = np.arange(sr // 2, dtype=np.float64) / sr
    freq = 4000.0 if mode == "exciter" else 1000.0
    s = 0.4 * np.sin(2.0 * np.pi * freq * t)
    buf = AudioBuffer(samples=np.vstack([s, s]), sample_rate=sr)

    sat = HarmonicExciter(SaturationConfig(mode=mode, drive_db=6.0, mix=0.5, oversample_factor=2, enabled=True))
    out = sat.process(buf)
    assert np.all(np.isfinite(out.samples))
    # Verify non-linear distortion changed the waveform shape
    assert np.max(np.abs(out.samples - buf.samples)) > 1e-3
