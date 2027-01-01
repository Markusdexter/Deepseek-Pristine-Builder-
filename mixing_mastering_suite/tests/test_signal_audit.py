"""Signal audit: bypass/null, silence, DC, determinism, NaN rejection, boundaries.

Runs every DSP module through the same contract checks so regressions in any
module surface here.
"""

from __future__ import annotations

import numpy as np
import pytest

from mixing_mastering.chain import MasteringChain
from mixing_mastering.closed_loop import closed_loop_master
from mixing_mastering.declip import declip
from mixing_mastering.dynamic_eq import DeEsser, DynamicEQ, DynamicEQConfig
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
from mixing_mastering.effects import AlgorithmicReverb, StereoDelay
from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.isp_limiter import ISPSafeLimiter
from mixing_mastering.modulation import (
    AutoPanner,
    StereoChorus,
    StereoFlanger,
    StereoPhaser,
)
from mixing_mastering.presets import get_preset
from mixing_mastering.pro_tools import (
    ClipperConfig,
    OversampledClipper,
    TransientShaper,
)
from mixing_mastering.spectral_repair import (
    DeClicker,
    DeHummer,
    ResonanceSuppressor,
    SpectralDeNoiser,
)
from mixing_mastering.stereo import (
    MultibandStereoImager,
    StereoImagerConfig,
    apply_stereo_width,
    haas_widener,
    mono_below_freq,
)
from mixing_mastering.types import AudioBuffer, DSPConfigError

SR = 48000


def _signal(channels: int = 2, n: int = SR, sr: int = SR, seed: int = 0) -> AudioBuffer:
    rng = np.random.default_rng(seed)
    t = np.arange(n) / sr
    base = 0.2 * np.sin(2 * np.pi * 220.0 * t) + 0.05 * rng.standard_normal(n)
    data = np.vstack([base * (1.0 + 0.05 * ch) for ch in range(channels)])
    return AudioBuffer(data, sr)


PROCESSORS = {
    "eq": lambda b: ParametricEQ(ParametricEQConfig(bands=[EQBand(freq_hz=1000.0, gain_db=3.0)])).process(b),
    "compressor": lambda b: Compressor(CompressorConfig()).process(b),
    "multiband_comp": lambda b: MultibandCompressor(MultibandCompressorConfig()).process(b),
    "gate": lambda b: ExpanderGate(ExpanderGateConfig()).process(b),
    "limiter": lambda b: TruePeakLimiter(LimiterConfig()).process(b),
    "isp_limiter": lambda b: ISPSafeLimiter().process(b),
    "imager": lambda b: MultibandStereoImager(StereoImagerConfig()).process(b),
    "mono_bass": lambda b: mono_below_freq(b),
    "width": lambda b: apply_stereo_width(b, 1.3),
    "haas": lambda b: haas_widener(b),
    "dehum": lambda b: DeHummer().process(b),
    "declick": lambda b: DeClicker().process(b),
    "denoise": lambda b: SpectralDeNoiser().process(b),
    "resonance": lambda b: ResonanceSuppressor().process(b),
    "declip": lambda b: declip(b, iterations=5),
    "dynamic_eq": lambda b: DynamicEQ(DynamicEQConfig()).process(b),
    "deesser": lambda b: DeEsser().process(b),
    "clipper": lambda b: OversampledClipper(ClipperConfig()).process(b),
    "transient": lambda b: TransientShaper().process(b),
    "reverb": lambda b: AlgorithmicReverb().process(b),
    "delay": lambda b: StereoDelay().process(b),
    "chorus": lambda b: StereoChorus().process(b),
    "flanger": lambda b: StereoFlanger().process(b),
    "phaser": lambda b: StereoPhaser().process(b),
    "autopan": lambda b: AutoPanner().process(b),
    "chain": lambda b: MasteringChain(get_preset("pop").config).process(b)[0],
    "closed_loop": lambda b: closed_loop_master(b, "spotify", max_iter=2)[0],
}

BYPASS = {
    "eq": lambda b: ParametricEQ(ParametricEQConfig(bands=[EQBand(freq_hz=1000.0, gain_db=6.0)], enabled=False)).process(b),
    "compressor": lambda b: Compressor(CompressorConfig(enabled=False)).process(b),
    "multiband_comp": lambda b: MultibandCompressor(MultibandCompressorConfig(enabled=False)).process(b),
    "gate": lambda b: ExpanderGate(ExpanderGateConfig(enabled=False)).process(b),
    "limiter": lambda b: TruePeakLimiter(LimiterConfig(enabled=False)).process(b),
    "imager": lambda b: MultibandStereoImager(StereoImagerConfig(enabled=False)).process(b),
    "width_unity": lambda b: apply_stereo_width(b, 1.0),
}


@pytest.mark.parametrize("name", sorted(PROCESSORS))
@pytest.mark.parametrize(
    "case",
    ["stereo", "mono", "six_channel", "empty", "single_sample", "short", "dc", "silence", "sr_8000", "sr_192000"],
)
def test_processor_boundaries_finite_and_length_preserved(name: str, case: str) -> None:
    bufs = {
        "stereo": _signal(2),
        "mono": _signal(1),
        "six_channel": _signal(6, n=SR // 2),
        "empty": _signal(2, n=0),
        "single_sample": _signal(2, n=1),
        "short": _signal(2, n=64),
        "dc": AudioBuffer(np.full((2, SR // 2), 0.1), SR),
        "silence": AudioBuffer(np.zeros((2, SR // 2)), SR),
        "sr_8000": _signal(2, n=8000, sr=8000),
        "sr_192000": _signal(2, n=SR, sr=192000),
    }
    buf = bufs[case]
    out = PROCESSORS[name](buf)
    assert isinstance(out, AudioBuffer)
    assert np.all(np.isfinite(out.samples)), f"{name}/{case} produced non-finite samples"
    assert out.num_samples == buf.num_samples, f"{name}/{case} changed length"
    assert out.sample_rate == buf.sample_rate
    if case == "silence":
        assert float(np.max(np.abs(out.samples))) < 1e-6, f"{name} produced output from silence"


@pytest.mark.parametrize("name", sorted(PROCESSORS))
def test_processor_determinism(name: str) -> None:
    buf = _signal(2, n=SR // 2, seed=3)
    a = PROCESSORS[name](buf)
    b = PROCESSORS[name](buf)
    assert np.array_equal(a.samples, b.samples), f"{name} is not deterministic"


@pytest.mark.parametrize("name", sorted(BYPASS))
def test_bypass_is_bit_identical(name: str) -> None:
    buf = _signal(2, n=SR // 2, seed=5)
    out = BYPASS[name](buf)
    assert np.array_equal(out.samples, buf.samples), f"{name} bypass is not bit-identical"


@pytest.mark.parametrize("name", sorted(PROCESSORS))
def test_non_finite_input_rejected(name: str) -> None:
    buf = _signal(2, n=SR // 4)
    buf.samples[0, 10] = np.nan
    with pytest.raises(DSPConfigError):
        PROCESSORS[name](AudioBuffer(buf.samples.copy(), SR))


def test_input_not_mutated_by_processing() -> None:
    for name, fn in PROCESSORS.items():
        buf = _signal(2, n=SR // 4, seed=9)
        before = buf.samples.copy()
        fn(buf)
        assert np.array_equal(buf.samples, before), f"{name} mutated its input"
