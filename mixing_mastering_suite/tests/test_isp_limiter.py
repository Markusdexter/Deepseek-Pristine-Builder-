"""B24: ISP-safe lookahead true-peak limiter invariants."""

from __future__ import annotations

import numpy as np

from mixing_mastering.contract import is_bit_identical
from mixing_mastering.isp_limiter import ISPLimiterConfig, ISPSafeLimiter
from mixing_mastering.metering import measure_true_peak_db
from mixing_mastering.testsignals import (
    gen_percussive_loop,
    gen_pink_noise,
    gen_sine,
)
from mixing_mastering.types import AudioBuffer, db_to_linear


def _worst_tp(buf: AudioBuffer) -> float:
    return max(
        measure_true_peak_db(buf, oversample_factor=4),
        measure_true_peak_db(buf, oversample_factor=8),
    )


def test_isp_limiter_holds_ceiling_on_hot_material() -> None:
    sr = 48000
    drums = gen_percussive_loop(2.0, sr, 128.0, seed=3)
    hot = AudioBuffer(drums.samples * db_to_linear(9.0), sr)
    for ceiling in (-1.0, -0.3, -2.0):
        lim = ISPSafeLimiter(ISPLimiterConfig(ceiling_dbtp=ceiling))
        out = lim.process(hot)
        assert _worst_tp(out) <= ceiling + 0.1, (ceiling, _worst_tp(out))
        assert lim.last_report.passed
        assert out.num_samples == hot.num_samples


def test_isp_limiter_inter_sample_peaks_fs_over_4() -> None:
    sr = 48000
    n = sr
    t = np.arange(n) / sr
    x = 0.99 * np.sin(2 * np.pi * (sr / 4) * t + np.pi / 4)  # sample peak -3 dBFS, TP ~ 0 dBTP
    buf = AudioBuffer(np.vstack([x, x]), sr)
    lim = ISPSafeLimiter(ISPLimiterConfig(ceiling_dbtp=-1.0))
    out = lim.process(buf)
    assert _worst_tp(out) <= -0.9


def test_isp_limiter_below_ceiling_is_bit_identical_when_compensated() -> None:
    sr = 48000
    quiet = gen_sine(440.0, 0.5, sr, -12.0, 2)
    out = ISPSafeLimiter(ISPLimiterConfig(ceiling_dbtp=-1.0)).process(quiet)
    assert is_bit_identical(quiet, out)


def test_isp_limiter_latency_equals_lookahead_and_delays_audio() -> None:
    sr = 48000
    cfg = ISPLimiterConfig(ceiling_dbtp=-1.0, lookahead_ms=3.0, compensate_latency=False)
    lim = ISPSafeLimiter(cfg)
    la = lim.latency_samples(sr)
    assert la == round(0.003 * sr)
    x = np.zeros((2, 4800))
    x[:, 1000] = 0.3  # below ceiling impulse
    out = lim.process(AudioBuffer(x, sr))
    assert out.num_samples == 4800 + la
    peak_idx = int(np.argmax(np.abs(out.samples[0])))
    assert peak_idx == 1000 + la
    assert lim.last_report.latency_samples == la


def test_isp_limiter_step_no_overshoot_after_lookahead() -> None:
    sr = 48000
    n = sr // 2
    x = np.zeros(n)
    x[n // 4 :] = 1.0  # 0 dBFS step
    x[n // 4 :] *= np.cos(2 * np.pi * 50.0 * np.arange(n - n // 4) / sr) * 0 + 1.0
    buf = AudioBuffer(np.vstack([x, x]), sr)
    cfg = ISPLimiterConfig(ceiling_dbtp=-1.0, compensate_latency=False)
    lim = ISPSafeLimiter(cfg)
    out = lim.process(buf)
    ceil = db_to_linear(-1.0)
    la = lim.latency_samples(sr)
    after = out.samples[:, n // 4 + la :]
    assert float(np.max(np.abs(after))) <= ceil * 1.001


def test_isp_limiter_deterministic_and_reports_gain_reduction() -> None:
    sr = 44100
    src = gen_pink_noise(1.0, sr, -8.0, 2, seed=9)
    hot = AudioBuffer(src.samples * 2.0, sr)
    a = ISPSafeLimiter(ISPLimiterConfig(ceiling_dbtp=-1.0))
    b = ISPSafeLimiter(ISPLimiterConfig(ceiling_dbtp=-1.0))
    oa = a.process(hot)
    ob = b.process(hot)
    assert is_bit_identical(oa, ob)
    assert a.last_report.max_gain_reduction_db > 0.0
    assert a.last_report.iterations >= 1
    assert np.all(np.isfinite(oa.samples))
