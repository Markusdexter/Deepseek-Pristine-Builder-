"""B8: STFT framework with COLA check."""

from __future__ import annotations

import numpy as np

from mixing_mastering.contract import is_bit_identical
from mixing_mastering.declip import declip, detect_clipping, sdr_db
from mixing_mastering.stft import (
    STFTFramework,
    cola_deviation,
    parseval_error,
    periodic_hann,
    reconstruction_error_db,
)
from mixing_mastering.testsignals import (
    gen_clipped_sine,
    gen_harmonic_resonances,
    gen_percussive_loop,
    gen_pink_noise,
    gen_sine,
)
from mixing_mastering.types import AudioBuffer


def test_periodic_hann_cola_hop_quarter() -> None:
    for n in (2048, 4096):
        assert cola_deviation(n, n // 4) < 1e-6
        # 50 % overlap is COLA for w but not for w^2 (WOLA uses sum of w^2).
        assert cola_deviation(n, n // 2) > 1e-3
    w = periodic_hann(8)
    assert w[0] == 0.0  # periodic, not symmetric
    assert abs(float(np.sum(w)) - 4.0) < 1e-12


def test_identity_reconstruction_below_minus_120_db() -> None:
    for sr in (44100, 48000):
        buf = gen_pink_noise(2.0, sr, -18.0, 2, seed=4)
        for n in (2048, 4096):
            err = reconstruction_error_db(buf, n)
            assert err < -120.0, (sr, n, err)
    drums = gen_percussive_loop(2.0, 48000, 120.0, seed=6)
    assert reconstruction_error_db(drums, 2048) < -120.0


def test_parseval() -> None:
    x = gen_pink_noise(1.0, 48000, -18.0, 1, seed=2).samples[0]
    assert parseval_error(x) < 1e-12


def test_stft_shapes_and_short_signals() -> None:
    fw = STFTFramework(2048)
    x = np.random.default_rng(0).standard_normal(100)
    spec = fw.stft(x)
    assert spec.shape[1] == 1025
    y = fw.istft(spec, 100)
    assert y.shape == (100,)
    assert np.max(np.abs(y - x)) < 1e-10


# ---------------------------------------------------------------------------
# B9: De-clipping
# ---------------------------------------------------------------------------


def test_detect_clipping_flat_tops_only() -> None:
    clipped = gen_clipped_sine(440.0, 1.0, 48000, 0.5, 0.9, 2)
    rep = detect_clipping(clipped)
    assert rep.clipped
    assert abs(rep.threshold_pos - 0.5) < 1e-6
    clean = gen_sine(440.0, 1.0, 48000, -1.0, 2)
    assert not detect_clipping(clean).clipped


def test_declip_clean_audio_unchanged() -> None:
    clean = gen_sine(440.0, 0.5, 48000, -6.0, 2)
    assert is_bit_identical(clean, declip(clean))
    drums = gen_percussive_loop(1.0, 48000, 120.0, seed=3)
    assert is_bit_identical(drums, declip(drums))


def test_declip_restores_clipped_sine_and_harmonics() -> None:
    sr = 48000
    t = np.arange(sr) / sr
    clean = 0.9 * np.sin(2.0 * np.pi * 440.0 * t)
    clipped = np.clip(clean, -0.5, 0.5)
    buf = AudioBuffer(np.vstack([clipped, clipped]), sr)
    out = declip(buf)
    gain = sdr_db(np.vstack([clean, clean]), out.samples) - sdr_db(np.vstack([clean, clean]), buf.samples)
    assert gain >= 6.0, gain

    h = gen_harmonic_resonances(1.0, sr).samples
    hc = np.clip(h, -0.25, 0.25)
    hout = declip(AudioBuffer(hc, sr))
    assert sdr_db(h, hout.samples) - sdr_db(h, hc) >= 6.0

    # Reliable samples unchanged (< -100 dBFS), restored samples beyond threshold.
    mask = np.abs(clipped) < 0.5 - 1e-9
    diff = np.max(np.abs(out.samples[0, mask] - clipped[mask]))
    assert diff < 10 ** (-100 / 20)
    cmask = clipped >= 0.5 - 1e-9
    assert np.all(out.samples[0, cmask] >= 0.5 - 1e-12)
    nmask = clipped <= -0.5 + 1e-9
    assert np.all(out.samples[0, nmask] <= -0.5 + 1e-12)
