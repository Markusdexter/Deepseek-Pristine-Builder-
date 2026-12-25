"""Tests for core types, audio I/O, resampling, TPDF dither, RBJ biquads, and LR4 crossovers."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from mixing_mastering.filters import (
    FilterType,
    LinkwitzRileyCrossover,
    apply_sos,
    design_biquad,
    frequency_response,
)
from mixing_mastering.io import (
    apply_tpdf_dither,
    load_audio,
    probe_audio,
    resample_audio,
    save_audio,
)
from mixing_mastering.types import AudioBuffer, AudioIOError, DSPConfigError, db_to_linear, linear_to_db


def _make_sine(freq_hz: float, duration_s: float = 1.0, sr: int = 48000, amp: float = 0.5, channels: int = 2) -> AudioBuffer:
    t = np.arange(int(round(duration_s * sr)), dtype=np.float64) / sr
    wave = amp * np.sin(2.0 * np.pi * freq_hz * t)
    samples = np.tile(wave, (channels, 1))
    return AudioBuffer(samples=samples, sample_rate=sr)


def test_audio_buffer_basics() -> None:
    buf = _make_sine(440.0, duration_s=0.5, sr=48000, amp=0.5, channels=2)
    assert buf.num_channels == 2
    assert buf.num_samples == 24000
    assert pytest.approx(buf.duration, abs=1e-6) == 0.5
    assert buf.is_stereo and not buf.is_mono
    assert pytest.approx(buf.peak_db(), abs=0.05) == linear_to_db(0.5)

    mono = buf.to_mono()
    assert mono.is_mono
    assert mono.to_stereo().is_stereo

    # DC offset removal
    dc_buf = AudioBuffer(samples=buf.samples + 0.15, sample_rate=48000)
    cleaned = dc_buf.remove_dc_offset()
    assert np.max(np.abs(np.mean(cleaned.samples, axis=1))) < 1e-12

    # Gain & slice
    gained = buf.apply_gain_db(-6.0)
    assert pytest.approx(gained.peak_linear(), rel=1e-3) == 0.5 * db_to_linear(-6.0)
    sliced = buf.slice_seconds(0.1, 0.3)
    assert sliced.num_samples == int(round(0.2 * 48000))

    with pytest.raises(DSPConfigError):
        AudioBuffer(samples=np.zeros((2, 100)), sample_rate=0)


def test_wav_and_flac_io_roundtrip(tmp_path: Path) -> None:
    buf = _make_sine(1000.0, duration_s=0.25, sr=48000, amp=0.25, channels=2)

    wav24 = tmp_path / "test_24.wav"
    save_audio(buf, wav24, bit_depth=24, dither="tpdf", dither_seed=42)
    info = probe_audio(wav24)
    assert info.sample_rate == 48000
    assert info.channels == 2
    assert info.subtype == "PCM_24"

    loaded = load_audio(wav24)
    assert loaded.samples.shape == buf.samples.shape
    assert np.max(np.abs(loaded.samples - buf.samples)) < 1e-5

    # 16-bit with noise-shaped TPDF dither
    wav16 = tmp_path / "test_16.wav"
    save_audio(buf, wav16, bit_depth=16, dither="tpdf_shaped", dither_seed=7)
    loaded16 = load_audio(wav16)
    assert np.max(np.abs(loaded16.samples - buf.samples)) < 2e-4

    # FLAC export
    flac_path = tmp_path / "test.flac"
    save_audio(buf, flac_path, bit_depth=24, dither="none")
    loaded_flac = load_audio(flac_path)
    assert loaded_flac.num_samples == buf.num_samples

    with pytest.raises(AudioIOError):
        load_audio(tmp_path / "does_not_exist.wav")


def test_resampling_preserves_tone_and_duration() -> None:
    buf = _make_sine(1000.0, duration_s=0.5, sr=44100, amp=0.5, channels=2)
    res = resample_audio(buf, 48000)
    assert res.sample_rate == 48000
    assert abs(res.duration - buf.duration) < 0.002
    assert pytest.approx(res.rms_db(), abs=0.2) == buf.rms_db()


def test_tpdf_dither_bounds() -> None:
    x = np.linspace(-0.9, 0.9, 4096, dtype=np.float64)[np.newaxis, :]
    d16 = apply_tpdf_dither(x, bit_depth=16, noise_shaping=False, seed=123)
    assert np.max(np.abs(d16 - x)) < 2.0 / (2 ** 15)


def test_rbj_biquad_responses() -> None:
    sr = 48000
    # Peak +6 dB at 1000 Hz
    sos_peak = design_biquad(FilterType.PEAK, 1000.0, sr, q=1.414, gain_db=6.0)
    _, mag_peak, _ = frequency_response(sos_peak, sr, freqs_hz=np.array([100.0, 1000.0, 10000.0]))
    assert pytest.approx(mag_peak[1], abs=0.05) == 6.0
    assert abs(mag_peak[0]) < 0.3 and abs(mag_peak[2]) < 0.3

    # Lowpass -3 dB at cutoff
    sos_lp = design_biquad(FilterType.LOWPASS, 2000.0, sr, q=0.70710678)
    _, mag_lp, _ = frequency_response(sos_lp, sr, freqs_hz=np.array([100.0, 2000.0, 16000.0]))
    assert abs(mag_lp[0]) < 0.1
    assert pytest.approx(mag_lp[1], abs=0.1) == -3.01
    assert mag_lp[2] < -25.0

    # Notch deep attenuation at center
    sos_notch = design_biquad(FilterType.NOTCH, 1000.0, sr, q=4.0)
    _, mag_notch, _ = frequency_response(sos_notch, sr, freqs_hz=np.array([100.0, 1000.0, 10000.0]))
    assert mag_notch[1] < -40.0
    assert abs(mag_notch[0]) < 0.2


@pytest.mark.parametrize("crossovers", [(500.0,), (150.0, 2500.0), (120.0, 1500.0, 8000.0)])
def test_lr4_crossover_sums_flat(crossovers: tuple[float, ...]) -> None:
    sr = 48000
    n = 16384
    impulse = np.zeros((1, n), dtype=np.float64)
    impulse[0, 1024] = 1.0

    xover = LinkwitzRileyCrossover(crossovers, sample_rate=sr)
    bands = xover.split(impulse)
    assert len(bands) == len(crossovers) + 1
    recombined = xover.sum_bands(bands)

    # Check FFT magnitude flatness from 30 Hz to 18 kHz
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    spec_db = 20.0 * np.log10(np.maximum(np.abs(np.fft.rfft(recombined[0])), 1e-12))
    mask = (freqs >= 30.0) & (freqs <= 18000.0)
    max_ripple_db = float(np.max(np.abs(spec_db[mask])))
    assert max_ripple_db < 0.05, f"LR4 sum ripple too high: {max_ripple_db:.4f} dB"
