"""Tests for ParametricEQ (IIR & linear-phase FIR), Compressor, Multiband, Gate, and TruePeakLimiter."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.dynamics import (
    Compressor,
    CompressorConfig,
    ExpanderGate,
    ExpanderGateConfig,
    LimiterConfig,
    MultibandCompressor,
    MultibandCompressorConfig,
    TruePeakLimiter,
)
from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.filters import FilterType
from mixing_mastering.metering import measure_true_peak_db
from mixing_mastering.types import AudioBuffer, db_to_linear


def _sine(freq_hz: float, dur_s: float = 1.0, sr: int = 48000, amp: float = 0.2, channels: int = 2) -> AudioBuffer:
    t = np.arange(int(round(dur_s * sr)), dtype=np.float64) / sr
    w = amp * np.sin(2.0 * np.pi * freq_hz * t)
    return AudioBuffer(samples=np.tile(w, (channels, 1)), sample_rate=sr)


@pytest.mark.parametrize("linear_phase", [False, True])
def test_parametric_eq_gain_at_center_freq(linear_phase: bool) -> None:
    sr = 48000
    buf = _sine(1000.0, dur_s=0.6, sr=sr, amp=0.1)
    cfg = ParametricEQConfig(
        bands=[EQBand(freq_hz=1000.0, gain_db=6.0, q=1.2, filter_type=FilterType.PEAK)],
        linear_phase=linear_phase,
        fir_taps=1025,
    )
    out = ParametricEQ(cfg).process(buf)
    # Measure steady-state middle segment to ignore edge transients
    mid_in = buf.slice_seconds(0.15, 0.45).rms_db()
    mid_out = out.slice_seconds(0.15, 0.45).rms_db()
    assert pytest.approx(mid_out - mid_in, abs=0.25) == 6.0


def test_parametric_eq_mid_side_routing() -> None:
    # Pure dual-mono signal has zero Side energy; boosting Side must leave it unchanged
    buf = _sine(1000.0, dur_s=0.3, sr=48000, amp=0.2, channels=2)
    cfg = ParametricEQConfig(
        bands=[EQBand(freq_hz=1000.0, gain_db=9.0, q=1.0, filter_type=FilterType.PEAK, channel_mode="side")]
    )
    out = ParametricEQ(cfg).process(buf)
    assert np.max(np.abs(out.samples - buf.samples)) < 1e-10


def test_compressor_reduces_level_above_threshold() -> None:
    sr = 48000
    # -10 dBFS RMS sine wave -> peak ~ -7 dBFS
    amp = float(db_to_linear(-10.0) * np.sqrt(2.0))
    buf = _sine(1000.0, dur_s=0.8, sr=sr, amp=amp)

    comp = Compressor(
        CompressorConfig(
            threshold_db=-20.0,
            ratio=4.0,
            attack_ms=5.0,
            release_ms=50.0,
            knee_db=0.0,
            detection_mode="rms",
            sidechain_hpf_hz=None,
        )
    )
    out = comp.process(buf)
    # Input RMS is -10 dBFS, 10 dB above -20 dB threshold -> at 4:1 ratio, expect ~7.5 dB GR
    steady_in = buf.slice_seconds(0.2, 0.7).rms_db()
    steady_out = out.slice_seconds(0.2, 0.7).rms_db()
    actual_gr = steady_in - steady_out
    assert pytest.approx(actual_gr, abs=0.4) == 7.5
    assert comp.last_max_gr_db > 6.5


def test_multiband_compressor_isolates_bands() -> None:
    sr = 48000
    low_tone = _sine(80.0, dur_s=0.6, sr=sr, amp=0.4)
    high_tone = _sine(6000.0, dur_s=0.6, sr=sr, amp=0.4)
    combined = AudioBuffer(samples=low_tone.samples + high_tone.samples, sample_rate=sr)

    cfg = MultibandCompressorConfig(
        crossover_freqs=(1000.0,),
        bands=[
            CompressorConfig(threshold_db=0.0, ratio=1.0, sidechain_hpf_hz=None),  # Low untouched
            CompressorConfig(threshold_db=-24.0, ratio=6.0, attack_ms=5.0, release_ms=60.0, sidechain_hpf_hz=None),
        ],
    )
    mb = MultibandCompressor(cfg)
    out = mb.process(combined)
    assert mb.band_max_gr_db[0] < 0.1
    assert mb.band_max_gr_db[1] > 6.0
    assert out.rms_db() < combined.rms_db() - 1.5


def test_expander_gate_attenuates_quiet_section() -> None:
    sr = 48000
    loud = _sine(1000.0, dur_s=0.4, sr=sr, amp=0.3).samples
    quiet = _sine(1000.0, dur_s=0.6, sr=sr, amp=0.001).samples  # ~ -60 dBFS
    buf = AudioBuffer(samples=np.hstack([loud, quiet]), sample_rate=sr)

    gate = ExpanderGate(
        ExpanderGateConfig(threshold_db=-35.0, ratio=4.0, range_db=24.0, attack_ms=2.0, hold_ms=20.0, release_ms=40.0)
    )
    out = gate.process(buf)
    loud_diff = abs(out.slice_seconds(0.1, 0.35).rms_db() - buf.slice_seconds(0.1, 0.35).rms_db())
    quiet_atten = buf.slice_seconds(0.7, 0.95).rms_db() - out.slice_seconds(0.7, 0.95).rms_db()
    assert loud_diff < 0.5
    assert quiet_atten > 15.0


def test_true_peak_limiter_respects_ceiling() -> None:
    sr = 48000
    # Construct a hot multi-tone signal with transients + inter-sample peaks
    t = np.arange(sr, dtype=np.float64) / sr
    sig = 0.6 * np.sin(2.0 * np.pi * 1000.0 * t) + 0.5 * np.sin(2.0 * np.pi * 11900.0 * t + 0.7)
    # Add sharp transient burst
    sig[10000:10200] *= 2.5
    buf = AudioBuffer(samples=np.vstack([sig, sig]), sample_rate=sr)

    ceiling = -1.0
    limiter = TruePeakLimiter(
        LimiterConfig(ceiling_db=ceiling, input_gain_db=9.0, lookahead_ms=5.0, release_ms=60.0, oversample_factor=4)
    )
    out = limiter.process(buf)
    tp = measure_true_peak_db(out, oversample_factor=4)
    assert out.peak_db() <= ceiling + 0.02
    assert tp <= ceiling + 0.05, f"True peak {tp:.3f} dBTP exceeded ceiling {ceiling} dBTP"
    assert limiter.last_max_gr_db > 5.0
