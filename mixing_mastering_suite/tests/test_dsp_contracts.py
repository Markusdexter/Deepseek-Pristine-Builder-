"""DSP Contract Invariant Tests: COLA unity gain, identity-at-zero, adversarial signal boundedness,
RBJ frequency/time cross-check, BS.1770 multi-sample-rate accuracy, chain order, and block envelope equivalence."""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.chain import MasteringChain, MasteringChainConfig, validate_chain_order
from mixing_mastering.dynamic_eq import DeEsser, DeEsserConfig, DynamicEQ, DynamicEQBand, DynamicEQConfig
from mixing_mastering.dynamics import Compressor, CompressorConfig, LimiterConfig, TruePeakLimiter, _smooth_envelope
from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.filters import FilterType, apply_sos, design_biquad, frequency_response
from mixing_mastering.metering import compute_cola_error, measure_loudness
from mixing_mastering.pro_tools import ClipperConfig, OversampledClipper, TransientShaper, TransientShaperConfig
from mixing_mastering.stereo import apply_stereo_width, decode_ms, encode_ms
from mixing_mastering.types import AudioBuffer, db_to_linear


@pytest.mark.parametrize(
    "window,nperseg,hop",
    [
        ("hann", 1024, 512),
        ("hann", 2048, 512),
        ("hamming", 1024, 512),
        ("blackmanharris", 1024, 256),
    ],
)
def test_contract_stft_cola_unity_gain(window: str, nperseg: int, hop: int) -> None:
    """Contract: COLA window-hop pairs reconstruct constant unity gain within < 1e-6."""
    err = compute_cola_error(window_name=window, nperseg=nperseg, hop=hop)
    assert err < 1e-6, f"COLA error for {window} ({nperseg}/{hop}) was {err}"


def test_contract_identity_at_zero() -> None:
    """Contract: neutral/zero DSP parameters produce exact identity output."""
    rng = np.random.default_rng(1)
    buf = AudioBuffer(samples=rng.normal(0.0, 0.1, size=(2, 8192)), sample_rate=48000)

    # 0 dB EQ
    eq_out = ParametricEQ(ParametricEQConfig(bands=[EQBand(1000.0, gain_db=0.0)])).process(buf)
    assert np.max(np.abs(eq_out.samples - buf.samples)) < 1e-12

    # Width 1.0
    st_out = apply_stereo_width(buf, width=1.0)
    assert np.max(np.abs(st_out.samples - buf.samples)) < 1e-12

    # Transient shaper 0/0
    ts_out = TransientShaper(TransientShaperConfig(attack_db=0.0, sustain_db=0.0)).process(buf)
    assert np.max(np.abs(ts_out.samples - buf.samples)) < 1e-12


@pytest.mark.parametrize("sr", [44100, 48000, 96000])
def test_contract_bs1770_multi_sample_rate(sr: int) -> None:
    """Contract: BS.1770-4 K-weighting stays calibrated across 44.1 kHz, 48 kHz, and 96 kHz."""
    t = np.arange(int(1.5 * sr), dtype=np.float64) / sr
    amp = float(db_to_linear(-20.0))
    buf = AudioBuffer(samples=np.tile(amp * np.sin(2.0 * np.pi * 997.0 * t), (2, 1)), sample_rate=sr)
    rep = measure_loudness(buf, oversample_tp=1)
    assert pytest.approx(rep.integrated_lufs, abs=0.2) == -20.0


def test_contract_rbj_freq_domain_matches_time_domain() -> None:
    """Contract: RBJ analytical sosfreqz magnitude matches empirical time-domain sine gain."""
    sr = 48000
    sos = design_biquad(FilterType.PEAK, 1500.0, sr, q=1.5, gain_db=4.5)
    _, mag_db, _ = frequency_response(sos, sr, freqs_hz=np.array([1500.0]))

    t = np.arange(sr, dtype=np.float64) / sr
    x = 0.2 * np.sin(2.0 * np.pi * 1500.0 * t)[np.newaxis, :]
    y = apply_sos(x, sos)
    emp_gain_db = 20.0 * np.log10(np.sqrt(np.mean(y[:, 10000:] ** 2)) / np.sqrt(np.mean(x[:, 10000:] ** 2)))
    assert pytest.approx(emp_gain_db, abs=0.05) == float(mag_db[0])


def test_contract_adversarial_signals_never_produce_nan_or_inf() -> None:
    """Contract: DC, Nyquist, pure silence, single impulse, and extreme peaks stay finite."""
    sr = 48000
    n = 4096
    signals = {
        "silence": np.zeros((2, n)),
        "dc": np.full((2, n), 0.5),
        "nyquist": np.tile(np.where(np.arange(n) % 2 == 0, 0.5, -0.5), (2, 1)),
        "impulse": np.eye(2, n, k=100),
        "extreme": np.full((2, n), 10.0),
    }
    chain = MasteringChain(
        MasteringChainConfig(
            eq=ParametricEQConfig(bands=[EQBand(1000.0, 2.0)]),
            dynamic_eq=DynamicEQConfig(bands=[DynamicEQBand(2000.0)], enabled=True),
            de_esser=DeEsserConfig(enabled=True),
            bus_comp=CompressorConfig(enabled=True),
            clipper=ClipperConfig(enabled=True),
            limiter=LimiterConfig(ceiling_db=-1.0, enabled=True),
            target_lufs=-14.0,
        )
    )
    for name, arr in signals.items():
        buf = AudioBuffer(samples=arr, sample_rate=sr)
        out, report = chain.process(buf)
        assert np.all(np.isfinite(out.samples)), f"Non-finite output on adversarial signal '{name}'"
        assert out.peak_db() <= -0.95 or name == "silence"
        assert validate_chain_order([s.stage for s in report.stages])


def test_contract_block_vs_sample_envelope_equivalence() -> None:
    """Contract: block-accelerated envelope smoothing tracks sample-accurate smoothing closely."""
    sr = 48000
    t = np.arange(sr, dtype=np.float64) / sr
    # Realistic smooth RMS-like detector curve
    det = 6.0 * (0.5 + 0.5 * np.sin(2.0 * np.pi * 2.0 * t)) + 2.0 * np.exp(-20.0 * ((t - 0.5) ** 2))
    env_exact = _smooth_envelope(det, attack_ms=10.0, release_ms=100.0, sample_rate=sr, block_size=1)
    env_blk = _smooth_envelope(det, attack_ms=10.0, release_ms=100.0, sample_rate=sr, block_size=16)
    max_diff = float(np.max(np.abs(env_exact - env_blk)))
    assert max_diff < 0.05, f"Block envelope diverged from sample-accurate by {max_diff:.4f} dB"
