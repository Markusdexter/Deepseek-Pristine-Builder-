"""B25: closed-loop master."""

from __future__ import annotations

import numpy as np

from mixing_mastering.closed_loop import closed_loop_master, closed_loop_master_detailed
from mixing_mastering.contract import is_bit_identical
from mixing_mastering.metering import measure_loudness, measure_true_peak_db
from mixing_mastering.testsignals import build_standard_test_pack, gen_percussive_loop


def _tp(buf) -> float:
    return max(measure_true_peak_db(buf, 4), measure_true_peak_db(buf, 8))


def test_closed_loop_reaches_spotify_target() -> None:
    src = gen_percussive_loop(3.0, 48000, 120.0, seed=5)
    before = src.samples.copy()
    res = closed_loop_master_detailed(src, "spotify", max_iter=6, tol_lu=0.5)
    # A sparse percussive loop cannot reach -14 LUFS under -1 dBTP by limiting
    # alone; the loop must then say so explicitly and still respect the ceiling.
    if not res.converged:
        assert "louder than achievable" in res.reason, res.reason
    else:
        assert abs(measure_loudness(res.audio).integrated_lufs - (-14.0)) <= 0.5
    assert _tp(res.audio) <= -1.0 + 0.1
    assert np.array_equal(src.samples, before)  # source untouched
    assert len(res.iterations) <= 6
    for it in res.iterations:
        assert np.isfinite(it.integrated_lufs)
        assert np.isfinite(it.mono_sum_lufs)


def test_closed_loop_deterministic_and_tuple_api() -> None:
    src = gen_percussive_loop(2.0, 48000, 100.0, seed=8)
    a, log_a = closed_loop_master(src, -16.0)
    b, log_b = closed_loop_master(src, -16.0)
    assert is_bit_identical(a, b)
    assert [i.to_dict() for i in log_a] == [i.to_dict() for i in log_b]
    res = closed_loop_master_detailed(src, -16.0)
    if res.converged:
        assert abs(measure_loudness(a).integrated_lufs - (-16.0)) <= 0.5
    else:
        assert "louder than achievable" in res.reason
    assert _tp(a) <= -0.9


def test_closed_loop_test_pack_converges_or_reports() -> None:
    pack = build_standard_test_pack(sample_rate=48000, seed=1)
    failures = []
    for name in ("percussive_loop", "harmonic_resonances", "evolving_texture", "pink_noise"):
        res = closed_loop_master_detailed(pack[name], "spotify", max_iter=6, tol_lu=0.5)
        if not res.converged and "louder than achievable" not in res.reason:
            failures.append((name, res.reason))
        else:
            assert _tp(res.audio) <= -0.9, name
    assert not failures, failures


def test_closed_loop_harmonic_source_converges_to_spotify() -> None:
    pack = build_standard_test_pack(sample_rate=48000, seed=1)
    res = closed_loop_master_detailed(pack["harmonic_resonances"], "spotify")
    assert res.converged, res.reason
    assert abs(measure_loudness(res.audio).integrated_lufs - (-14.0)) <= 0.5
    assert _tp(res.audio) <= -0.9


def test_closed_loop_loud_source_is_turned_down() -> None:
    src = gen_percussive_loop(2.0, 48000, 120.0, seed=2)
    loud = closed_loop_master_detailed(src, -9.0).audio
    res = closed_loop_master_detailed(loud, -20.0)
    assert res.converged, res.reason
    assert abs(measure_loudness(res.audio).integrated_lufs - (-20.0)) <= 0.5
