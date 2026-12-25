"""Tests for spectral repair (DeHummer, DeClicker, SpectralDeNoiser, ResonanceSuppressor)
and modulation effects (StereoChorus, StereoFlanger, StereoPhaser, AutoPanner)."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.modulation import (
    AutoPanConfig,
    AutoPanner,
    ChorusConfig,
    FlangerConfig,
    PhaserConfig,
    StereoChorus,
    StereoFlanger,
    StereoPhaser,
)
from mixing_mastering.spectral_repair import (
    DeClickConfig,
    DeClicker,
    DeHumConfig,
    DeHummer,
    ResonanceSuppressor,
    ResonanceSuppressorConfig,
    SpectralDeNoiseConfig,
    SpectralDeNoiser,
)
from mixing_mastering.types import AudioBuffer


def _tone(freq: float, dur_s: float = 1.0, sr: int = 48000, amp: float = 0.25) -> AudioBuffer:
    t = np.arange(int(round(dur_s * sr)), dtype=np.float64) / sr
    s = amp * np.sin(2.0 * np.pi * freq * t)
    return AudioBuffer(samples=np.vstack([s, s]), sample_rate=sr)


def test_dehummer_attenuates_60hz_and_harmonics() -> None:
    sr = 48000
    t = np.arange(sr, dtype=np.float64) / sr
    hum = 0.2 * np.sin(2 * np.pi * 60.0 * t) + 0.1 * np.sin(2 * np.pi * 120.0 * t) + 0.05 * np.sin(2 * np.pi * 180.0 * t)
    buf = AudioBuffer(samples=np.vstack([hum, hum]), sample_rate=sr)

    cleaned = DeHummer(DeHumConfig(fundamental_hz=60.0, num_harmonics=4, q=20.0)).process(buf)
    # Steady-state hum RMS should drop by > 20 dB
    in_rms = buf.slice_seconds(0.3, 0.9).rms_db()
    out_rms = cleaned.slice_seconds(0.3, 0.9).rms_db()
    assert out_rms < in_rms - 20.0


def test_declicker_repairs_injected_impulses() -> None:
    buf = _tone(440.0, dur_s=0.5, amp=0.15)
    corrupted = buf.copy()
    # Inject 3 sharp single-sample digital clicks
    corrupted.samples[:, 5000] = 0.95
    corrupted.samples[:, 12000] = -0.95
    corrupted.samples[:, 18000] = 0.92

    dc = DeClicker(DeClickConfig(threshold_sigma=6.0, max_click_samples=4))
    repaired = dc.process(corrupted)
    assert dc.last_repaired_clicks >= 6  # 3 clicks x 2 channels
    # Error relative to clean original should plummet
    err_before = float(np.max(np.abs(corrupted.samples - buf.samples)))
    err_after = float(np.max(np.abs(repaired.samples - buf.samples)))
    assert err_after < err_before * 0.15


def test_spectral_denoiser_improves_snr() -> None:
    sr = 48000
    rng = np.random.default_rng(21)
    t = np.arange(2 * sr, dtype=np.float64) / sr
    # 0.8s quiet noise-only intro + 1.2s tone + noise
    tone = np.zeros_like(t)
    tone[int(0.8 * sr) :] = 0.25 * np.sin(2 * np.pi * 1000.0 * t[int(0.8 * sr) :])
    noise = rng.normal(0.0, 0.025, size=(2, len(t)))
    noisy = AudioBuffer(samples=np.vstack([tone, tone]) + noise, sample_rate=sr)

    denoiser = SpectralDeNoiser(SpectralDeNoiseConfig(nperseg=1024, oversubtraction=1.8, spectral_floor_db=-24.0))
    clean = denoiser.process(noisy)
    # Noise-only intro RMS must drop significantly while tone section remains strong
    noise_drop_db = noisy.slice_seconds(0.1, 0.7).rms_db() - clean.slice_seconds(0.1, 0.7).rms_db()
    tone_loss_db = noisy.slice_seconds(1.0, 1.8).rms_db() - clean.slice_seconds(1.0, 1.8).rms_db()
    assert noise_drop_db > 8.0
    assert abs(tone_loss_db) < 2.0


def test_resonance_suppressor_tames_narrowband_spike() -> None:
    sr = 48000
    rng = np.random.default_rng(5)
    t = np.arange(sr, dtype=np.float64) / sr
    broadband = rng.normal(0.0, 0.05, size=(2, sr))
    harsh_spike = 0.25 * np.sin(2.0 * np.pi * 3500.0 * t)
    buf = AudioBuffer(samples=broadband + harsh_spike[np.newaxis, :], sample_rate=sr)

    rs = ResonanceSuppressor(ResonanceSuppressorConfig(min_freq_hz=1000.0, max_freq_hz=8000.0, threshold_db=6.0, depth_db=9.0))
    out = rs.process(buf)
    assert rs.last_max_suppression_db > 4.0
    assert out.rms_db() < buf.rms_db() - 1.0


def test_stereo_chorus_flanger_phaser_autopan() -> None:
    buf = _tone(440.0, dur_s=0.6, amp=0.25)

    ch_out = StereoChorus(ChorusConfig(rate_hz=1.2, depth_ms=3.0, base_delay_ms=10.0, voices=3, wet_mix=0.5)).process(buf)
    assert ch_out.samples.shape == buf.samples.shape and np.all(np.isfinite(ch_out.samples))
    # Stereo spread creates L/R difference
    assert float(np.max(np.abs(ch_out.samples[0] - ch_out.samples[1]))) > 1e-3

    fl_out = StereoFlanger(FlangerConfig(rate_hz=0.5, depth_ms=1.5, base_delay_ms=2.5, feedback=0.5, wet_mix=0.5)).process(buf)
    assert fl_out.samples.shape == buf.samples.shape and np.all(np.isfinite(fl_out.samples))

    ph_out = StereoPhaser(PhaserConfig(rate_hz=0.8, stages=4, wet_mix=0.5)).process(buf)
    assert ph_out.samples.shape == buf.samples.shape and np.all(np.isfinite(ph_out.samples))
    assert float(np.max(np.abs(ph_out.samples - buf.samples))) > 1e-3

    ap_cfg = AutoPanConfig(bpm=120.0, note_div=4.0, depth=0.9)
    assert pytest.approx(ap_cfg.rate_hz, abs=1e-6) == 2.0
    ap_out = AutoPanner(ap_cfg).process(buf)
    assert float(np.max(np.abs(ap_out.samples[0] - ap_out.samples[1]))) > 0.05
