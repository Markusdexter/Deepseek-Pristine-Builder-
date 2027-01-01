"""B19 multiband LR4 compressor, B21 mono-bass/capped width, B22 Haas guard."""

from __future__ import annotations

import numpy as np
import pytest
from scipy.signal import butter

from mixing_mastering.contract import (
    assert_check,
    check,
    is_bit_identical,
    mutate_and_expect_failure,
    null_residual_db,
)
from mixing_mastering.dynamics import (
    CompressorConfig,
    MultibandCompressor,
    MultibandCompressorConfig,
)
from mixing_mastering.filters import LinkwitzRileyCrossover, apply_sos
from mixing_mastering.stereo import (
    decode_ms,
    encode_ms,
    haas_guard,
    haas_mono_loss_db,
    haas_widener,
    mono_below,
    phase_correlation,
    width,
)
from mixing_mastering.types import AudioBuffer, DSPConfigError

SR = 48000


def _print_check(item) -> None:
    print(item.format_line())
    assert_check(item)


def _sine_stereo(freq_hz: float, n: int = SR, amp: float = 0.25, side: bool = False) -> AudioBuffer:
    t = np.arange(n, dtype=np.float64) / SR
    tone = amp * np.sin(2.0 * np.pi * freq_hz * t)
    if side:
        samples = np.vstack([tone, -tone])
    else:
        samples = np.vstack([tone, tone])
    return AudioBuffer(samples=samples, sample_rate=SR)


def _band_gain_db(crossover_hz: float, freq_hz: float, band_idx: int) -> float:
    buf = _sine_stereo(freq_hz, n=SR * 2, amp=0.3)
    xover = LinkwitzRileyCrossover((crossover_hz,), SR)
    bands = xover.split(buf.samples)
    settled_in = buf.samples[0, SR:]
    settled_out = bands[band_idx][0, SR:]
    inn = float(np.sqrt(np.mean(settled_in * settled_in)))
    out = float(np.sqrt(np.mean(settled_out * settled_out)))
    return float(20.0 * np.log10(out / inn))


def _unity_multiband(crossovers: tuple[float, ...]) -> MultibandCompressor:
    n_bands = len(crossovers) + 1
    bands = [
        CompressorConfig(
            threshold_db=0.0,
            ratio=1.0,
            knee_db=0.0,
            makeup_gain_db=0.0,
            sidechain_hpf_hz=None,
            mix=1.0,
        )
        for _ in range(n_bands)
    ]
    return MultibandCompressor(MultibandCompressorConfig(crossover_freqs=crossovers, bands=bands))


def test_b19_lr4_sum_flat_isolation_and_unity_ratio_null() -> None:
    n = 16384
    impulse = np.zeros((1, n), dtype=np.float64)
    impulse[0, 1024] = 1.0
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    mask = (freqs >= 30.0) & (freqs <= 18000.0)

    for crossovers in ((500.0,), (200.0, 2000.0), (120.0, 1500.0, 8000.0)):
        xover = LinkwitzRileyCrossover(crossovers, SR)
        recon = xover.allpass_sum(impulse)
        spec_db = 20.0 * np.log10(np.maximum(np.abs(np.fft.rfft(recon[0])), 1e-15))
        ripple = float(np.max(np.abs(spec_db[mask])))
        _print_check(check(f"B19_lr4_sum_flat_{crossovers}", ripple, 0.0, 0.1, "dB", mode="le"))

    fc = 1000.0
    low_oct = _band_gain_db(fc, 0.5 * fc, 1)
    high_oct = _band_gain_db(fc, 2.0 * fc, 0)
    isolation_low = -low_oct
    isolation_high = -high_oct
    _print_check(check("B19_isolation_highband_at_fc_over_2", isolation_low, 24.0, 0.0, "dB", mode="ge"))
    _print_check(check("B19_isolation_lowband_at_2fc", isolation_high, 24.0, 0.0, "dB", mode="ge"))

    rng = np.random.default_rng(19)
    dry = rng.normal(0.0, 0.1, size=(2, SR))
    buf = AudioBuffer(samples=dry, sample_rate=SR)
    crossovers = (200.0, 2000.0)
    out = _unity_multiband(crossovers).process(buf)
    allpass = LinkwitzRileyCrossover(crossovers, SR).allpass_sum(dry)
    residual = null_residual_db(out.samples, allpass)
    _print_check(check("B19_unity_ratio_null_vs_allpass", residual, -120.0, 0.0, "dBFS", mode="le"))

    disabled = MultibandCompressor(MultibandCompressorConfig(enabled=False)).process(buf)
    assert is_bit_identical(disabled, buf)

    again = _unity_multiband(crossovers).process(buf)
    assert is_bit_identical(out, again)


def test_b19_mutation_lr2_fails_isolation_and_missing_allpass_fails_null() -> None:
    fc = 1000.0
    nyquist = 0.5 * SR
    bw_hp = butter(2, fc / nyquist, btype="high", output="sos")
    buf = _sine_stereo(0.5 * fc, n=SR * 2, amp=0.3, side=False)
    lr2 = apply_sos(buf.samples, bw_hp)
    inn = float(np.sqrt(np.mean(buf.samples[0, SR:] ** 2)))
    out = float(np.sqrt(np.mean(lr2[0, SR:] ** 2)))
    broken_isolation = -float(20.0 * np.log10(out / inn))
    print(f"B19 mutation LR2 high-band isolation at fc/2: measured={broken_isolation:.4f} dB, expected>=24 dB")

    def isolation_holds(measured: float) -> bool:
        return check("mut_iso", measured, 24.0, 0.0, "dB", mode="ge").passed

    assert mutate_and_expect_failure(isolation_holds, broken_isolation)

    rng = np.random.default_rng(20)
    dry = rng.normal(0.0, 0.1, size=(2, SR))
    xover = LinkwitzRileyCrossover((200.0, 2000.0), SR)
    bands = xover.split(dry)
    # Break reconstruction by dropping the top band, so the sum is no longer the all-pass.
    broken = bands[0] + bands[1]
    allpass = xover.allpass_sum(dry)
    broken_null = null_residual_db(broken, allpass)
    print(f"B19 mutation missing band null: measured={broken_null:.4f} dBFS, expected<=-120")

    def null_holds(measured: float) -> bool:
        return check("mut_null", measured, -120.0, 0.0, "dBFS", mode="le").passed

    assert mutate_and_expect_failure(null_holds, broken_null)


def test_b21_mono_below_width_cap_null_mutation_determinism() -> None:
    fc = 110.0
    side_tone = _sine_stereo(fc / 2.0, n=SR * 2, amp=0.3, side=True)
    monoed = mono_below(side_tone, fc=fc)
    _, side_in = encode_ms(side_tone.samples[:, SR:])
    _, side_out = encode_ms(monoed.samples[:, SR:])
    atten = float(
        20.0
        * np.log10(
            float(np.sqrt(np.mean(side_out * side_out)))
            / float(np.sqrt(np.mean(side_in * side_in)))
        )
    )
    _print_check(check("B21_side_atten_below_fc_over_2", -atten, 20.0, 0.0, "dB", mode="ge"))

    mono_in = side_tone.samples[0] + side_tone.samples[1]
    mono_out = monoed.samples[0] + monoed.samples[1]
    mono_null = null_residual_db(mono_in, mono_out)
    _print_check(check("B21_mono_sum_unchanged", mono_null, -120.0, 0.0, "dBFS", mode="le"))

    rng = np.random.default_rng(21)
    stereo = rng.normal(0.0, 0.2, size=(2, SR))
    buf = AudioBuffer(samples=stereo, sample_rate=SR)
    mid, side = encode_ms(stereo)
    roundtrip = decode_ms(mid, side)
    ms_null = null_residual_db(roundtrip, stereo)
    _print_check(check("B21_ms_roundtrip_null", ms_null, -140.0, 0.0, "dBFS", mode="le"))

    widened = width(buf, amount=2.0, min_correlation=0.0)
    corr = phase_correlation(widened)
    uncapped = width(buf, amount=2.0, min_correlation=-1.0)
    uncapped_corr = phase_correlation(uncapped)
    print(
        f"B21 width cap: requested=2.0 floor=0.0 measured_corr={corr:.6f} "
        f"uncapped_corr={uncapped_corr:.6f}"
    )
    _print_check(check("B21_correlation_floor", corr, 0.0, 0.0, "", mode="ge"))
    assert uncapped_corr < 0.0

    unity = width(buf, amount=1.0, min_correlation=-1.0)
    unity_null = null_residual_db(unity.samples, buf.samples)
    _print_check(check("B21_width_unity_null", unity_null, -140.0, 0.0, "dBFS", mode="le"))

    again = width(buf, amount=2.0, min_correlation=0.0)
    assert is_bit_identical(widened, again)
    assert is_bit_identical(mono_below(side_tone, fc=fc), monoed)

    def floor_holds(measured_corr: float) -> bool:
        return check("mut_corr", measured_corr, 0.0, 0.0, "", mode="ge").passed

    print(f"B21 mutation uncapped width correlation: measured={uncapped_corr:.6f}, expected>=0")
    assert mutate_and_expect_failure(floor_holds, uncapped_corr)


def test_b22_haas_off_by_default_reports_loss_and_guards() -> None:
    rng = np.random.default_rng(22)
    stereo = rng.normal(0.0, 0.15, size=(2, SR))
    buf = AudioBuffer(samples=stereo, sample_rate=SR)

    default_out = haas_widener(buf)
    assert is_bit_identical(default_out, buf)
    disabled, disabled_report = haas_guard(buf)
    assert is_bit_identical(disabled, buf)
    _print_check(check("B22_default_mono_loss", disabled_report.mono_loss_db, 0.0, 0.0, "dB"))
    assert disabled_report.enabled is False

    wet, report = haas_guard(buf, delay_ms=8.0, mix=0.45, max_mono_loss_db=12.0, on_exceed="limit")
    independent_loss = haas_mono_loss_db(buf.samples, wet.samples)
    print(
        f"B22 Haas mono-sum loss: measured={report.mono_loss_db:.4f} dB, "
        f"independent={independent_loss:.4f} dB, "
        f"mix_applied={report.mix_applied:.4f}, limit={report.max_mono_loss_db:.4f} dB"
    )
    _print_check(check("B22_reported_loss_matches_independent", report.mono_loss_db, independent_loss, 1e-9, "dB"))
    assert report.mono_loss_db > 0.5
    assert wet.samples.shape == buf.samples.shape

    limited, limited_report = haas_guard(
        buf, delay_ms=12.0, mix=0.9, max_mono_loss_db=0.25, on_exceed="limit"
    )
    print(
        f"B22 limited Haas: requested_mix=0.9 applied={limited_report.mix_applied:.6f} "
        f"loss={limited_report.mono_loss_db:.4f} dB"
    )
    _print_check(
        check("B22_limited_loss", limited_report.mono_loss_db, 0.25, 1e-6, "dB", mode="le")
    )
    assert limited_report.limited is True
    assert limited_report.mix_applied < 0.9
    assert limited.num_samples == buf.num_samples

    with pytest.raises(DSPConfigError):
        haas_guard(buf, delay_ms=12.0, mix=0.9, max_mono_loss_db=0.05, on_exceed="block")

    again, again_report = haas_guard(buf, delay_ms=8.0, mix=0.45, max_mono_loss_db=12.0)
    assert is_bit_identical(wet, again)
    assert again_report.mono_loss_db == report.mono_loss_db

    def default_is_off(mix_default: float) -> bool:
        out = haas_widener(buf, mix=mix_default)
        return is_bit_identical(out, buf)

    print("B22 mutation default mix 0.25 must not be bit-identical")
    assert mutate_and_expect_failure(default_is_off, 0.25)
