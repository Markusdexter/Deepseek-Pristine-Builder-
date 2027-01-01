"""B13: minimum-phase matching EQ."""

from __future__ import annotations

import numpy as np

from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.filters import FilterType
from mixing_mastering.match_eq import match_eq, zeros_inside_unit_circle
from mixing_mastering.testsignals import gen_pink_noise


def test_match_to_self_is_flat() -> None:
    src = gen_pink_noise(4.0, 48000, -18.0, 2, seed=11)
    meq = match_eq(src, src)
    f = np.geomspace(40.0, 18000.0, 60)
    resp = meq.response_db(f)
    assert np.max(np.abs(resp)) <= 0.1, np.max(np.abs(resp))
    assert np.max(np.abs(meq.gain_db)) <= 0.1


def test_known_shelf_recovered_and_minimum_phase() -> None:
    sr = 48000
    src = gen_pink_noise(6.0, sr, -18.0, 2, seed=12)
    shelf = ParametricEQ(
        ParametricEQConfig(
            bands=[EQBand(freq_hz=4000.0, gain_db=4.0, q=0.7071, filter_type=FilterType.HIGHSHELF)]
        )
    )
    ref = shelf.process(src)
    meq = match_eq(src, ref, max_gain_db=6.0, phase="minimum")
    low = meq.response_db(np.array([100.0, 200.0, 400.0]))
    high = meq.response_db(np.array([12000.0, 15000.0, 18000.0]))
    # Both signals are loudness-matched first, so the absolute curve is offset;
    # the +4 dB shelf is recovered as the difference between the bands.
    assert np.all(np.abs((high.mean() - low) - 4.0) <= 0.5), (low, high)
    assert np.max(low) - np.min(low) <= 0.5
    ok, max_r = zeros_inside_unit_circle(meq.fir)
    assert ok, max_r


def test_gain_cap_and_linear_phase_option() -> None:
    sr = 48000
    src = gen_pink_noise(4.0, sr, -18.0, 2, seed=13)
    shelf = ParametricEQ(
        ParametricEQConfig(
            bands=[EQBand(freq_hz=3000.0, gain_db=15.0, q=0.7071, filter_type=FilterType.HIGHSHELF)]
        )
    )
    ref = shelf.process(src)
    meq = match_eq(src, ref, max_gain_db=6.0)
    assert np.max(np.abs(meq.gain_db)) <= 6.0 + 1e-9
    assert np.max(meq.response_db(np.geomspace(30, 20000, 80))) <= 6.0 + 0.3
    lin = match_eq(src, ref, phase="linear")
    assert lin.latency_samples == lin.fir.shape[0] // 2
    out = lin.process(src)
    assert out.num_samples == src.num_samples
    applied = meq.process(src)
    assert applied.num_samples == src.num_samples
    assert np.all(np.isfinite(applied.samples))
