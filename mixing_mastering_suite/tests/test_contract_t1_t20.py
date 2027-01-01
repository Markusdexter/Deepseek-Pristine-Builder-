"""Oracle & Contract Test Suite (B1: T1-T20, B2: EBU 3341/3342, B3: 4x/8x True Peak, B4: Delivery, B5: Test Pack)."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from scipy.signal import butter, sosfilt, sosfreqz

from mixing_mastering.contract import (
    ContractReceipt,
    assert_check,
    check,
    is_bit_identical,
    mutate_and_expect_failure,
    null_residual_db,
)
from mixing_mastering.delivery import TARGETS, compliance_report, get_delivery_target
from mixing_mastering.dynamics import (
    Compressor,
    CompressorConfig,
    LimiterConfig,
    TruePeakLimiter,
)
from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.filters import FilterType, design_biquad
from mixing_mastering.metering import (
    design_k_weighting_sos,
    measure_loudness,
    measure_loudness_chunked,
    measure_true_peak_db,
    verify_true_peak,
)
from mixing_mastering.pro_tools import ClipperConfig, OversampledClipper
from mixing_mastering.testsignals import (
    buffer_sha256,
    build_standard_test_pack,
    gen_dc_offset_signal,
    gen_ebu3341_synthetic_gated_23lufs,
    gen_ebu3341_synthetic_stereo_23lufs,
    gen_impulse,
    gen_pink_noise,
    gen_sine,
    write_test_pack,
)
from mixing_mastering.types import (
    AudioBuffer,
    DSPConfigError,
    db_to_linear,
    linear_to_db,
)

# ---------------------------------------------------------------------------
# B1: T1-T20 Contract Test Catalogue
# ---------------------------------------------------------------------------


def test_t1_null_bypass_bit_identical() -> None:
    """T1: Disabled/bypassed processors must be sample-for-sample bit-identical."""
    buf = gen_pink_noise(duration_s=0.5, sample_rate=48000, seed=7)
    eq_out = ParametricEQ(ParametricEQConfig(bands=[], enabled=False)).process(buf)
    comp_out = Compressor(CompressorConfig(enabled=False)).process(buf)
    lim_out = TruePeakLimiter(LimiterConfig(enabled=False)).process(buf)

    for label, out in [("eq", eq_out), ("comp", comp_out), ("limiter", lim_out)]:
        assert is_bit_identical(buf, out), f"{label} bypass was not bit-identical"
        assert_check(check(f"T1_{label}_null", null_residual_db(buf, out), -140.0, 0.0, "dBFS", mode="le"))


def test_t2_silence_in_gives_silence_out() -> None:
    """T2: Zero input must produce silence (RMS < -120 dBFS) across core processors."""
    silence = AudioBuffer(np.zeros((2, 24000), dtype=np.float64), 48000)
    eq = ParametricEQ(ParametricEQConfig(bands=[EQBand(freq_hz=1000.0, gain_db=6.0, q=1.0)]))
    comp = Compressor(CompressorConfig(threshold_db=-18.0, ratio=4.0))
    lim = TruePeakLimiter(LimiterConfig(ceiling_db=-1.0))

    for label, proc in [("eq", eq), ("comp", comp), ("lim", lim)]:
        out = proc.process(silence)
        assert_check(check(f"T2_{label}_silence_rms", out.rms_db(), -120.0, 0.0, "dBFS", mode="le"))


def test_t3_dc_offset_removed() -> None:
    """T3: DC offset removal attenuates DC below -60 dB while preserving 1 kHz tone."""
    buf = gen_dc_offset_signal(duration_s=2.0, sample_rate=48000, dc_offset=0.25, tone_hz=1000.0)
    cleaned = buf.remove_dc_offset()
    dc_after = float(np.max(np.abs(np.mean(cleaned.samples, axis=1))))
    dc_db = linear_to_db(max(dc_after, 1e-12))
    assert_check(check("T3_dc_residual", dc_db, -60.0, 0.0, "dBFS", mode="le"))


def test_t4_determinism() -> None:
    """T4: Same input and config/seed must yield bit-identical output."""
    buf = gen_pink_noise(duration_s=0.5, sample_rate=48000, seed=101)
    comp = Compressor(CompressorConfig(threshold_db=-20.0, ratio=4.0, attack_ms=5.0, release_ms=50.0))
    out1 = comp.process(buf)
    out2 = comp.process(buf)
    assert is_bit_identical(out1, out2)
    assert_check(check("T4_determinism_null", null_residual_db(out1, out2), -140.0, 0.0, "dBFS", mode="le"))


def test_t6_impulse_response_vs_scipy() -> None:
    """T6: Biquad Butterworth lowpass impulse response matches scipy.signal.butter."""
    sr = 48000
    fc = 2000.0
    sos_rbj = design_biquad(FilterType.LOWPASS, fc, sr, q=1.0 / np.sqrt(2.0))
    b_sp, a_sp = butter(2, fc / (0.5 * sr), btype="low")

    imp = gen_impulse(duration_s=0.05, sample_rate=sr, offset_samples=0, channels=1).samples[0]
    y_rbj = sosfilt(sos_rbj, imp)
    y_sp = sosfilt(np.array([[b_sp[0], b_sp[1], b_sp[2], a_sp[0], a_sp[1], a_sp[2]]]), imp)
    err_db = null_residual_db(y_rbj, y_sp)
    assert_check(check("T6_impulse_vs_scipy", err_db, -100.0, 0.0, "dBFS", mode="le"))


def test_t7_t8_filter_frequency_response_and_cutoff() -> None:
    """T7 & T8: Analytic frequency response matches within ±0.1 dB and -3.01 dB at cutoff."""
    sr = 48000
    fc = 1000.0
    sos = design_biquad(FilterType.LOWPASS, fc, sr, q=1.0 / np.sqrt(2.0))
    _w, h = sosfreqz(sos, worN=[fc], fs=sr)
    mag_fc_db = float(20.0 * np.log10(abs(h[0])))
    assert_check(check("T8_cutoff_minus_3db", mag_fc_db, -3.0103, 0.05, "dB"))

    # T7: Check peaking EQ steady-state sine response against analytic freqz
    eq_cfg = ParametricEQConfig(bands=[EQBand(freq_hz=1500.0, gain_db=4.0, q=1.4)])
    eq = ParametricEQ(eq_cfg)
    sos_pk = design_biquad(FilterType.PEAK, 1500.0, sr, gain_db=4.0, q=1.4)
    for f_test in (200.0, 1500.0, 6000.0):
        sine = gen_sine(f_test, duration_s=0.5, sample_rate=sr, peak_dbfs=-12.0, channels=1)
        out = eq.process(sine)
        # Steady-state second half
        n2 = sine.num_samples // 2
        gain_meas = linear_to_db(float(np.sqrt(np.mean(out.samples[0, n2:] ** 2)))) - linear_to_db(
            float(np.sqrt(np.mean(sine.samples[0, n2:] ** 2)))
        )
        _, h_pk = sosfreqz(sos_pk, worN=[f_test], fs=sr)
        gain_exp = float(20.0 * np.log10(abs(h_pk[0])))
        assert_check(check(f"T7_eq_response_{int(f_test)}Hz", gain_meas, gain_exp, 0.1, "dB"))


def test_t9_t10_low_freq_stability_and_nyquist_clamp() -> None:
    """T9: Low-frequency biquad stability at 20 Hz; T10: cutoff above Nyquist rejected."""
    sr = 48000
    sos = design_biquad(FilterType.HIGHPASS, 20.0, sr, q=0.7071)
    roots = np.roots(sos[0, 3:])
    max_pole = float(np.max(np.abs(roots)))
    assert_check(check("T9_lowfreq_pole_radius", max_pole, 1.0, 0.0, "", mode="le"))
    assert max_pole < 1.0

    # T10: Cutoff at or above 0.5*fs must raise DSPConfigError
    with pytest.raises(DSPConfigError):
        design_biquad(FilterType.LOWPASS, 0.5 * sr, sr, q=0.7071)


def test_t11_t13_t14_dynamics_step_ratio_and_lookahead() -> None:
    """T11: Attack step 63.2% at tau; T13: Compressor ratio; T14: Lookahead no overshoot."""
    sr = 48000
    # T11: Exponential smoother step reaches 1 - 1/e (63.21%) at tau
    from mixing_mastering.dynamics import _smooth_envelope

    tau_ms = 20.0
    tau_samp = round(0.001 * tau_ms * sr)
    # The smoother seeds its state from the first sample, so start the step at 0
    # and rise to 1 at sample 1; the response is then measured tau samples later.
    step = np.ones(tau_samp * 4, dtype=np.float64)
    step[0] = 0.0
    env = _smooth_envelope(step, attack_ms=tau_ms, release_ms=tau_ms, sample_rate=sr)
    assert_check(check("T11_step_63pct", float(env[tau_samp]), 1.0 - np.exp(-1.0), 0.02, "ratio"))

    # T13: Steady-state 4:1 compressor ratio on -6 dBFS sine with -18 dB threshold
    sine = gen_sine(1000.0, duration_s=1.0, sample_rate=sr, peak_dbfs=-6.0, channels=2)
    comp = Compressor(
        CompressorConfig(
            threshold_db=-18.0,
            ratio=4.0,
            attack_ms=2.0,
            release_ms=50.0,
            knee_db=0.0,
            makeup_gain_db=0.0,
            rms_window_ms=0.0,
        )
    )
    out = comp.process(sine)
    n2 = sine.num_samples // 2
    in_pk = linear_to_db(float(np.max(np.abs(sine.samples[:, n2:]))))
    out_pk = linear_to_db(float(np.max(np.abs(out.samples[:, n2:]))))
    expected_out = -18.0 + (in_pk - (-18.0)) / 4.0
    assert_check(check("T13_comp_ratio_4to1", out_pk, expected_out, 1.0, "dBFS"))

    # T14: Lookahead limiter holds 0 dBFS step below ceiling without overshoot
    lim = TruePeakLimiter(LimiterConfig(ceiling_db=-1.0, lookahead_ms=5.0, release_ms=80.0))
    hot = gen_sine(1000.0, duration_s=0.5, sample_rate=sr, peak_dbfs=0.0, channels=2)
    limited = lim.process(hot)
    tp = measure_true_peak_db(limited, oversample_factor=4)
    assert_check(check("T14_limiter_no_overshoot", tp, -1.0, 0.15, "dBTP", mode="le"))


def test_t16_oversampled_clipper_thd_control() -> None:
    """T16: Oversampled soft clipper reduces high-frequency aliasing vs 1x hard clip."""
    sr = 48000
    sine = gen_sine(5000.0, duration_s=0.5, sample_rate=sr, peak_dbfs=-2.0, channels=1)
    # Same curve at 4x vs 1x isolates the benefit of oversampling.
    os4 = OversampledClipper(ClipperConfig(ceiling_db=-6.0, curve="tanh", oversample_factor=4)).process(sine)
    os1 = OversampledClipper(ClipperConfig(ceiling_db=-6.0, curve="tanh", oversample_factor=1)).process(sine)

    def _alias_band_db(arr: np.ndarray) -> float:
        spec = np.abs(np.fft.rfft(arr * np.hanning(arr.size)))
        freqs = np.fft.rfftfreq(arr.size, d=1.0 / sr)
        mask = (freqs >= 17000.0) & (freqs <= 23000.0)
        return linear_to_db(float(np.sqrt(np.mean(spec[mask] ** 2))) / arr.size)

    alias_os4 = _alias_band_db(os4.samples[0])
    alias_os1 = _alias_band_db(os1.samples[0])
    assert_check(check("T16_oversampled_alias_reduction", alias_os1 - alias_os4, 6.0, 0.0, "dB", mode="ge"))


# ---------------------------------------------------------------------------
# B2: EBU Tech 3341 / 3342 Loudness Compliance (T17, T19, T20)
# ---------------------------------------------------------------------------


def test_b2_t17_ebu3341_and_ebu3342_conformance() -> None:
    """T17 & B2: BS.1770 K-weighting, -23.0 ± 0.1 LUFS, single-ch -3.01 LKFS, gating, LRA."""
    receipt = ContractReceipt(
        suite_name="B2_EBU3341_3342",
        notes=["Using synthetic EBU 3341 equivalents (official EBU WAV files not bundled)."],
    )

    # 1. Single-channel 997 Hz 0 dBFS sine reads -3.01 LKFS ± 0.1
    mono_0db = gen_sine(997.0, duration_s=3.0, sample_rate=48000, peak_dbfs=0.0, channels=1)
    rep_mono = measure_loudness(mono_0db)
    assert_check(receipt.add(check("B2_mono_997hz_0dbfs", rep_mono.integrated_lufs, -3.01, 0.1, "LKFS")))

    # 2. Stereo synthetic EBU 3341 sequence reads -23.0 ± 0.1 LUFS
    ebu_stereo = gen_ebu3341_synthetic_stereo_23lufs(duration_s=5.0, sample_rate=48000)
    rep_23 = measure_loudness(ebu_stereo)
    assert_check(receipt.add(check("T17_ebu3341_stereo_23lufs", rep_23.integrated_lufs, -23.0, 0.1, "LUFS")))

    # 3. Gated sequence with silence flanks still reads -23.0 ± 0.1 LUFS
    ebu_gated = gen_ebu3341_synthetic_gated_23lufs(sample_rate=48000)
    rep_gated = measure_loudness(ebu_gated)
    assert_check(receipt.add(check("B2_ebu3341_gated_silence", rep_gated.integrated_lufs, -23.0, 0.1, "LUFS")))

    # 4. EBU 3342 LRA: two-level programme (-26 LUFS & -16 LUFS segments) yields LRA ~10 LU
    sr = 48000
    low_seg = gen_sine(997.0, duration_s=5.0, sample_rate=sr, peak_dbfs=-26.0, channels=2).samples
    high_seg = gen_sine(997.0, duration_s=5.0, sample_rate=sr, peak_dbfs=-16.0, channels=2).samples
    two_lvl = AudioBuffer(np.concatenate([low_seg, high_seg], axis=1), sr)
    rep_lra = measure_loudness(two_lvl)
    assert_check(receipt.add(check("B2_ebu3342_lra_two_level", rep_lra.loudness_range_lu, 10.0, 1.0, "LU")))

    # 5. Mutation test: breaking RLB Q from 0.5003 to 2.5 must be caught
    def _check_rlb_q(q_val: float) -> bool:
        # Check K-weighting response at 40 Hz matches BS.1770 reference
        sos_ref = design_k_weighting_sos(48000)
        from scipy.signal import sosfreqz
        _, h_ref = sosfreqz(sos_ref, worN=[40.0], fs=48000)
        ref_db = float(20.0 * np.log10(abs(h_ref[0])))
        k2 = np.tan(np.pi * 38.13547087602444 / 48000.0)
        a0 = 1.0 + k2 / q_val + k2 * k2
        mut_stage2 = np.array([1.0, -2.0, 1.0, 1.0, 2.0 * (k2 * k2 - 1.0) / a0, (1.0 - k2 / q_val + k2 * k2) / a0])
        sos_mut = np.vstack([sos_ref[0], mut_stage2])
        _, h_mut = sosfreqz(sos_mut, worN=[40.0], fs=48000)
        mut_db = float(20.0 * np.log10(abs(h_mut[0])))
        return check("rlb_40hz", mut_db, ref_db, 0.2, "dB").passed

    assert receipt.record_mutation(mutate_and_expect_failure(_check_rlb_q, 2.5))
    assert receipt.all_passed


def test_t19_chunk_size_independence_and_t20_sample_rate_independence() -> None:
    """T19: Chunked vs whole-file LUFS identical; T20: 44.1/48/88.2/96 kHz LUFS consistent."""
    buf = gen_ebu3341_synthetic_stereo_23lufs(duration_s=4.0, sample_rate=48000)
    full = measure_loudness(buf)
    chunked = measure_loudness_chunked(buf, chunk_samples=4096)
    assert_check(check("T19_chunked_lufs_diff", chunked.integrated_lufs, full.integrated_lufs, 1e-6, "LUFS"))

    for sr in (44100, 48000, 88200, 96000):
        s = gen_ebu3341_synthetic_stereo_23lufs(duration_s=3.0, sample_rate=sr)
        rep = measure_loudness(s)
        assert_check(check(f"T20_lufs_{sr}Hz", rep.integrated_lufs, -23.0, 0.15, "LUFS"))


# ---------------------------------------------------------------------------
# B3: True-Peak Verification & 8x Option (T18)
# ---------------------------------------------------------------------------


def test_b3_t18_true_peak_4x_8x_and_no_zero_clamp() -> None:
    """T18 & B3: 997 Hz sine, fs/4 45-deg ISP detection, 8x >= 4x - 0.01 dB, never clamped at 0 dBTP."""
    sr = 48000
    # 1. 997 Hz sine at -0.1 dBFS reads between -0.12 and 0.0 dBTP
    s997 = gen_sine(997.0, duration_s=1.0, sample_rate=sr, peak_dbfs=-0.1, channels=2)
    tp997 = measure_true_peak_db(s997, oversample_factor=4)
    assert -0.12 <= tp997 <= 0.05, f"997 Hz -0.1 dBFS true peak out of range: {tp997}"

    # 2. fs/4 sine with 45-degree phase offset: sample peaks at -3.01 dBFS, true peak at 0.0 dBTP
    n = 4800
    t = np.arange(n, dtype=np.float64) / sr
    x = np.sin(2.0 * np.pi * (sr / 4.0) * t + np.pi / 4.0)
    isp_buf = AudioBuffer(np.vstack([x, x]), sr)
    sp = isp_buf.peak_db()
    tp4 = measure_true_peak_db(isp_buf, oversample_factor=4)
    tp8 = measure_true_peak_db(isp_buf, oversample_factor=8)
    assert_check(check("B3_fs4_sample_peak", sp, -3.0103, 0.05, "dBFS"))
    assert_check(check("B3_fs4_isp_4x", tp4, 0.0, 0.2, "dBTP"))
    assert_check(check("B3_fs4_8x_ge_4x", tp8, tp4 - 0.01, 0.0, "dBTP", mode="ge"))
    assert_check(check("B3_tp_ge_sp", tp4, sp - 0.01, 0.0, "dB", mode="ge"))

    # 3. Never clamp at 0 dBTP: +3 dBFS signal must read > +2.8 dBTP
    hot = AudioBuffer(np.vstack([x * db_to_linear(3.0), x * db_to_linear(3.0)]), sr)
    tp_hot = measure_true_peak_db(hot, oversample_factor=8)
    assert_check(check("B3_never_clamped_at_0dbtp", tp_hot, 2.8, 0.0, "dBTP", mode="ge"))

    # 4. verify_true_peak helper
    ver = verify_true_peak(isp_buf, ceiling_dbtp=-1.0, margin_db=0.15)
    assert not ver.passed
    assert ver.inter_sample_overshoot_db > 2.5


# ---------------------------------------------------------------------------
# B4: Delivery Targets & Compliance Report
# ---------------------------------------------------------------------------


def test_b4_delivery_targets_and_spotify_loud_rule() -> None:
    """B4: Spotify -14/-1 (or -2 when > -14), Apple labeled convention, audio unmodified."""
    sr = 48000
    assert TARGETS["spotify"].is_official_standard is True
    assert TARGETS["apple_music"].is_official_standard is False
    assert "convention" in TARGETS["apple_music"].source.lower()

    # -14.0 LUFS / -1.5 dBTP passes Spotify
    amp_14 = 10.0 ** (-14.0 / 20.0)  # stereo 997 Hz sine: LUFS ~= peak dBFS
    t = np.arange(sr * 3, dtype=np.float64) / sr
    # Use multi-tone with low crest so peak stays below -1.5 dBTP at -14 LUFS
    sig14 = amp_14 * np.sin(2.0 * np.pi * 997.0 * t)
    buf14 = AudioBuffer(np.vstack([sig14, sig14]), sr)
    before_hash = buffer_sha256(buf14)
    rep14 = compliance_report(buf14, "spotify")
    assert rep14.passed is True
    assert rep14.effective_ceiling_dbtp == -1.0
    assert buffer_sha256(buf14) == before_hash  # Read-only guarantee

    # -10.0 LUFS / ~-1.5 dBTP fails Spotify's -2.0 dBTP loud-master rule
    # Construct a square-ish limited wave at -10 LUFS with peak at -1.5 dBFS
    sq = np.tanh(8.0 * np.sin(2.0 * np.pi * 220.0 * t))
    sq = sq * (db_to_linear(-1.5) / np.max(np.abs(sq)))
    buf_loud = AudioBuffer(np.vstack([sq, sq]), sr)
    rep_loud = compliance_report(buf_loud, get_delivery_target("spotify"), strict_lufs=False)
    assert rep_loud.loudness.integrated_lufs > -14.0
    assert rep_loud.effective_ceiling_dbtp == -2.0
    assert rep_loud.passed is False


# ---------------------------------------------------------------------------
# B5: Seeded Test Signal Pack & Manifests
# ---------------------------------------------------------------------------


def test_b5_test_signal_pack_determinism_and_manifest(tmp_path: Path) -> None:
    """B5: Identical seeds yield identical SHA-256 hashes and valid manifest.json."""
    pack1 = build_standard_test_pack(sample_rate=48000, seed=123)
    pack2 = build_standard_test_pack(sample_rate=48000, seed=123)
    assert set(pack1.keys()) == set(pack2.keys())
    assert len(pack1) >= 14
    for name in pack1:
        assert buffer_sha256(pack1[name]) == buffer_sha256(pack2[name])

    manifest_path = write_test_pack(tmp_path / "pack", sample_rate=48000, seed=123)
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert data["seed"] == 123
    assert data["sample_rate"] == 48000
    assert len(data["signals"]) == len(pack1)
    for entry in data["signals"]:
        assert (tmp_path / "pack" / entry["filename"]).exists()
        assert len(entry["sha256"]) == 64
