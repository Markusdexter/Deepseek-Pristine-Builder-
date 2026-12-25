"""Tests for DynamicEQ, DeEsser (split-band & wideband), TransientShaper, OversampledClipper,
MultibandSaturator, M/S EQ helpers, Loudness-Matched A/B, and Delta Residual."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.dynamic_eq import (
    DeEsser,
    DeEsserConfig,
    DynamicEQ,
    DynamicEQBand,
    DynamicEQConfig,
)
from mixing_mastering.eq import ParametricEQ
from mixing_mastering.filters import FilterType
from mixing_mastering.metering import measure_loudness
from mixing_mastering.pro_tools import (
    ClipperConfig,
    MultibandSaturationConfig,
    MultibandSaturator,
    OversampledClipper,
    TransientShaper,
    TransientShaperConfig,
    compute_delta_residual,
    create_ms_mastering_eq,
    create_pultec_low_end_trick,
    create_tilt_eq,
    loudness_match_ab,
)
from mixing_mastering.types import AudioBuffer, db_to_linear


def _sine(freq: float, dur_s: float = 0.8, sr: int = 48000, amp: float = 0.2, ch: int = 2) -> AudioBuffer:
    t = np.arange(int(round(dur_s * sr)), dtype=np.float64) / sr
    s = amp * np.sin(2.0 * np.pi * freq * t)
    return AudioBuffer(samples=np.tile(s, (ch, 1)), sample_rate=sr)


def test_dynamic_eq_compresses_loud_band_and_leaves_quiet_alone() -> None:
    sr = 48000
    loud = _sine(2000.0, 0.5, sr=sr, amp=0.4)   # ~ -11 dBFS RMS
    quiet = _sine(2000.0, 0.5, sr=sr, amp=0.01)  # ~ -43 dBFS RMS

    band = DynamicEQBand(
        freq_hz=2000.0,
        q=1.2,
        threshold_db=-24.0,
        ratio=4.0,
        max_dynamic_db=8.0,
        mode="compress",
        attack_ms=5.0,
        release_ms=50.0,
    )
    deq = DynamicEQ(DynamicEQConfig(bands=[band], block_size=128))

    out_loud = deq.process(loud)
    assert deq.band_max_dynamic_db[0] > 3.0
    assert out_loud.slice_seconds(0.15, 0.45).rms_db() < loud.slice_seconds(0.15, 0.45).rms_db() - 2.5

    out_quiet = deq.process(quiet)
    assert deq.band_max_dynamic_db[0] < 0.2
    assert abs(out_quiet.rms_db() - quiet.rms_db()) < 0.2


def test_dynamic_eq_expand_mode_boosts_above_threshold() -> None:
    buf = _sine(3000.0, 0.5, amp=0.35)
    deq = DynamicEQ(
        DynamicEQConfig(
            bands=[
                DynamicEQBand(
                    freq_hz=3000.0,
                    q=1.2,
                    threshold_db=-24.0,
                    ratio=3.0,
                    max_dynamic_db=6.0,
                    mode="expand",
                )
            ]
        )
    )
    out = deq.process(buf)
    assert out.slice_seconds(0.15, 0.45).rms_db() > buf.slice_seconds(0.15, 0.45).rms_db() + 2.0


@pytest.mark.parametrize("mode", ["split_band", "wideband"])
def test_de_esser_tames_sibilance_without_crushing_vowels(mode: str) -> None:
    sr = 48000
    vowel = _sine(400.0, 0.4, sr=sr, amp=0.25)
    sibilant = _sine(7000.0, 0.4, sr=sr, amp=0.35)

    ds = DeEsser(
        DeEsserConfig(
            freq_low_hz=4500.0,
            freq_high_hz=10000.0,
            threshold_db=-24.0,
            ratio=5.0,
            max_reduction_db=8.0,
            mode=mode,
        )
    )
    out_sib = ds.process(sibilant)
    assert ds.last_max_gr_db > 3.0
    assert out_sib.slice_seconds(0.1, 0.35).rms_db() < sibilant.slice_seconds(0.1, 0.35).rms_db() - 2.5

    out_vow = ds.process(vowel)
    assert ds.last_max_gr_db < 0.5
    assert abs(out_vow.slice_seconds(0.1, 0.35).rms_db() - vowel.slice_seconds(0.1, 0.35).rms_db()) < 0.5


def test_transient_shaper_boosts_attack_on_percussive_hit() -> None:
    sr = 48000
    n = sr // 2
    t = np.arange(n, dtype=np.float64) / sr
    # Percussive burst starting at 0.1s with sharp attack and exponential decay
    env = np.zeros(n, dtype=np.float64)
    start = int(0.1 * sr)
    env[start:] = np.exp(-12.0 * (t[start:] - 0.1))
    sig = 0.25 * env * np.sin(2.0 * np.pi * 800.0 * t)
    buf = AudioBuffer(samples=np.vstack([sig, sig]), sample_rate=sr)

    shaper = TransientShaper(TransientShaperConfig(attack_db=6.0, sustain_db=0.0))
    out = shaper.process(buf)
    # Peak during the first 15 ms of the transient should increase noticeably
    in_att = buf.slice_seconds(0.10, 0.12).peak_db()
    out_att = out.slice_seconds(0.10, 0.12).peak_db()
    assert out_att > in_att + 1.5


@pytest.mark.parametrize("curve", ["hard", "tanh", "atan", "cubic", "quintic"])
def test_oversampled_clipper_obeys_ceiling(curve: str) -> None:
    buf = _sine(1000.0, 0.4, amp=0.5)
    clipper = OversampledClipper(
        ClipperConfig(ceiling_db=-3.0, input_gain_db=9.0, curve=curve, softness=0.4, oversample_factor=4)
    )
    out = clipper.process(buf)
    assert out.peak_db() <= -3.0 + 0.02
    assert clipper.last_clipped_ratio > 0.5


def test_multiband_saturator_and_eq_helpers() -> None:
    rng = np.random.default_rng(11)
    buf = AudioBuffer(samples=rng.normal(0.0, 0.1, size=(2, 24000)), sample_rate=48000)
    sat = MultibandSaturator(MultibandSaturationConfig())
    out = sat.process(buf)
    assert out.samples.shape == buf.samples.shape
    assert np.all(np.isfinite(out.samples))

    # M/S EQ, Tilt EQ, Pultec builders
    ms_eq = ParametricEQ(create_ms_mastering_eq())
    tilt_eq = ParametricEQ(create_tilt_eq(tilt_db=3.0))
    pultec_eq = ParametricEQ(create_pultec_low_end_trick())
    for eq in (ms_eq, tilt_eq, pultec_eq):
        res = eq.process(buf)
        assert np.all(np.isfinite(res.samples))


def test_loudness_match_ab_and_delta_residual() -> None:
    a = _sine(997.0, 1.5, amp=float(db_to_linear(-20.0)))
    b = _sine(997.0, 1.5, amp=float(db_to_linear(-12.0)))
    matched_b, gain_db = loudness_match_ab(a, b, tolerance_lu=0.05)
    assert pytest.approx(gain_db, abs=0.2) == -8.0
    assert abs(measure_loudness(matched_b).integrated_lufs - measure_loudness(a).integrated_lufs) < 0.08

    # Delta residual of identical signals is zero; modified signal yields exact difference
    delta_zero = compute_delta_residual(a, a)
    assert delta_zero.peak_linear() < 1e-12
    delta_diff = compute_delta_residual(a, a.apply_gain_db(6.0))
    assert delta_diff.peak_linear() > 0.05
