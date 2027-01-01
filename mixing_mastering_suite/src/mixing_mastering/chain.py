"""Mastering chain orchestration, serializable pipeline config, and processing reports."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .analysis import AudioAnalysis, analyze_audio
from .dynamic_eq import DeEsser, DeEsserConfig, DynamicEQ, DynamicEQConfig
from .dynamics import (
    Compressor,
    CompressorConfig,
    ExpanderGate,
    ExpanderGateConfig,
    LimiterConfig,
    MultibandCompressor,
    MultibandCompressorConfig,
    TruePeakLimiter,
)
from .effects import (
    AlgorithmicReverb,
    DelayConfig,
    HarmonicExciter,
    ReverbConfig,
    SaturationConfig,
    StereoDelay,
)
from .eq import ParametricEQ, ParametricEQConfig
from .io import BitDepth, DitherMode, load_audio, save_audio
from .metering import LoudnessReport, measure_loudness
from .pro_tools import (
    ClipperConfig,
    OversampledClipper,
    TransientShaper,
    TransientShaperConfig,
)
from .stereo import MultibandStereoImager, StereoImagerConfig
from .types import AudioBuffer, DSPConfigError


@dataclass
class MasteringChainConfig:
    """Complete, JSON-serializable configuration for the end-to-end mastering chain."""

    name: str = "custom"
    remove_dc: bool = True
    input_trim_db: float = 0.0
    gate: ExpanderGateConfig = field(default_factory=lambda: ExpanderGateConfig(enabled=False))
    eq: ParametricEQConfig = field(default_factory=ParametricEQConfig)
    dynamic_eq: DynamicEQConfig = field(default_factory=lambda: DynamicEQConfig(enabled=False))
    de_esser: DeEsserConfig = field(default_factory=lambda: DeEsserConfig(enabled=False))
    transient_shaper: TransientShaperConfig = field(default_factory=lambda: TransientShaperConfig(enabled=False))
    clipper: ClipperConfig = field(default_factory=lambda: ClipperConfig(enabled=False))
    multiband_comp: MultibandCompressorConfig = field(
        default_factory=lambda: MultibandCompressorConfig(enabled=False)
    )
    bus_comp: CompressorConfig = field(default_factory=lambda: CompressorConfig(enabled=False))
    saturation: SaturationConfig = field(default_factory=lambda: SaturationConfig(enabled=False))
    reverb: ReverbConfig = field(default_factory=lambda: ReverbConfig(enabled=False))
    delay: DelayConfig = field(default_factory=lambda: DelayConfig(enabled=False))
    stereo: StereoImagerConfig = field(default_factory=lambda: StereoImagerConfig(enabled=False))
    limiter: LimiterConfig = field(default_factory=LimiterConfig)
    target_lufs: float | None = -14.0
    max_loudness_boost_db: float = 24.0
    bit_depth: BitDepth = 24
    dither: DitherMode = "tpdf"

    def to_dict(self) -> dict[str, Any]:
        """Serialize the full mastering chain configuration to a JSON-safe dict."""
        return {
            "name": self.name,
            "remove_dc": self.remove_dc,
            "input_trim_db": self.input_trim_db,
            "gate": self.gate.to_dict(),
            "eq": self.eq.to_dict(),
            "dynamic_eq": self.dynamic_eq.to_dict(),
            "de_esser": self.de_esser.to_dict(),
            "transient_shaper": self.transient_shaper.to_dict(),
            "clipper": self.clipper.to_dict(),
            "multiband_comp": self.multiband_comp.to_dict(),
            "bus_comp": self.bus_comp.to_dict(),
            "saturation": self.saturation.to_dict(),
            "reverb": self.reverb.to_dict(),
            "delay": self.delay.to_dict(),
            "stereo": self.stereo.to_dict(),
            "limiter": self.limiter.to_dict(),
            "target_lufs": self.target_lufs,
            "max_loudness_boost_db": self.max_loudness_boost_db,
            "bit_depth": self.bit_depth,
            "dither": self.dither,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MasteringChainConfig:
        """Deserialize a MasteringChainConfig from a dictionary."""
        return cls(
            name=str(data.get("name", "custom")),
            remove_dc=bool(data.get("remove_dc", True)),
            input_trim_db=float(data.get("input_trim_db", 0.0)),
            gate=ExpanderGateConfig.from_dict(data["gate"]) if "gate" in data else ExpanderGateConfig(enabled=False),
            eq=ParametricEQConfig.from_dict(data["eq"]) if "eq" in data else ParametricEQConfig(),
            dynamic_eq=DynamicEQConfig.from_dict(data["dynamic_eq"]) if "dynamic_eq" in data else DynamicEQConfig(enabled=False),
            de_esser=DeEsserConfig.from_dict(data["de_esser"]) if "de_esser" in data else DeEsserConfig(enabled=False),
            transient_shaper=TransientShaperConfig.from_dict(data["transient_shaper"]) if "transient_shaper" in data else TransientShaperConfig(enabled=False),
            clipper=ClipperConfig.from_dict(data["clipper"]) if "clipper" in data else ClipperConfig(enabled=False),
            multiband_comp=(
                MultibandCompressorConfig.from_dict(data["multiband_comp"])
                if "multiband_comp" in data
                else MultibandCompressorConfig(enabled=False)
            ),
            bus_comp=CompressorConfig.from_dict(data["bus_comp"]) if "bus_comp" in data else CompressorConfig(enabled=False),
            saturation=SaturationConfig.from_dict(data["saturation"]) if "saturation" in data else SaturationConfig(enabled=False),
            reverb=ReverbConfig.from_dict(data["reverb"]) if "reverb" in data else ReverbConfig(enabled=False),
            delay=DelayConfig.from_dict(data["delay"]) if "delay" in data else DelayConfig(enabled=False),
            stereo=StereoImagerConfig.from_dict(data["stereo"]) if "stereo" in data else StereoImagerConfig(enabled=False),
            limiter=LimiterConfig.from_dict(data["limiter"]) if "limiter" in data else LimiterConfig(),
            target_lufs=None if data.get("target_lufs") is None else float(data["target_lufs"]),
            max_loudness_boost_db=float(data.get("max_loudness_boost_db", 18.0)),
            bit_depth=data.get("bit_depth", 24),
            dither=data.get("dither", "tpdf"),
        )

    def save_json(self, path: str | Path) -> Path:
        """Save chain configuration as formatted JSON."""
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p

    @classmethod
    def load_json(cls, path: str | Path) -> MasteringChainConfig:
        """Load chain configuration from a JSON file."""
        p = Path(path)
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            raise DSPConfigError(f"Failed to load chain config '{p}': {exc}") from exc
        return cls.from_dict(raw)


@dataclass
class StageMetrics:
    """Level and gain-reduction snapshot recorded after each DSP stage."""

    stage: str
    peak_dbfs: float
    rms_dbfs: float
    max_gr_db: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "stage": self.stage,
            "peak_dbfs": round(self.peak_dbfs, 3),
            "rms_dbfs": round(self.rms_dbfs, 3),
            "max_gr_db": round(self.max_gr_db, 3),
        }


@dataclass
class MasteringReport:
    """Detailed before/after report produced by MasteringChain.process()."""

    chain_name: str
    input_loudness: LoudnessReport
    output_loudness: LoudnessReport
    applied_loudness_gain_db: float
    stages: list[StageMetrics]
    input_analysis: AudioAnalysis | None = None
    output_analysis: AudioAnalysis | None = None

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {
            "chain_name": self.chain_name,
            "applied_loudness_gain_db": round(self.applied_loudness_gain_db, 3),
            "input_loudness": self.input_loudness.to_dict(),
            "output_loudness": self.output_loudness.to_dict(),
            "stages": [s.to_dict() for s in self.stages],
        }
        if self.input_analysis is not None:
            d["input_analysis"] = self.input_analysis.to_dict()
        if self.output_analysis is not None:
            d["output_analysis"] = self.output_analysis.to_dict()
        return d

    def summary(self) -> str:
        """Return a clean before/after mastering report summary."""
        lines = [
            f"=== Mastering Report ({self.chain_name}) ===",
            (f"Input  : {self.input_loudness.integrated_lufs:6.2f} LUFS | "
            f"TP {self.input_loudness.true_peak_dbtp:6.2f} dBTP | "
            f"LRA {self.input_loudness.loudness_range_lu:4.1f} LU | "
            f"Crest {self.input_loudness.crest_factor_db:4.1f} dB"),
            (f"Output : {self.output_loudness.integrated_lufs:6.2f} LUFS | "
            f"TP {self.output_loudness.true_peak_dbtp:6.2f} dBTP | "
            f"LRA {self.output_loudness.loudness_range_lu:4.1f} LU | "
            f"Crest {self.output_loudness.crest_factor_db:4.1f} dB"),
            f"Loudness Match Gain: {self.applied_loudness_gain_db:+.2f} dB",
            "",
            "Stage Flow:",
        ]
        for s in self.stages:
            gr_str = f" | Max GR {s.max_gr_db:5.2f} dB" if s.max_gr_db > 0.01 else ""
            lines.append(f"  - {s.stage:<18s}: Peak {s.peak_dbfs:6.2f} dBFS | RMS {s.rms_dbfs:6.2f} dBFS{gr_str}")
        return "\n".join(lines)


class MasteringChain:
    """Modular, deterministic mastering signal chain with stage metering and loudness targeting."""

    def __init__(self, config: MasteringChainConfig | None = None) -> None:
        self.config = config or MasteringChainConfig()

    def process(
        self,
        buffer: AudioBuffer,
        include_full_analysis: bool = False,
    ) -> tuple[AudioBuffer, MasteringReport]:
        """Run an AudioBuffer through the full mastering chain.

        Signal order:
        1. DC offset removal + input trim
        2. Expander / Noise Gate (optional)
        3. Parametric EQ (minimum-phase or linear-phase)
        4. Multiband Compressor (optional)
        5. Stereo Bus Compressor (optional)
        6. Harmonic Exciter / Saturation (optional)
        7. Algorithmic Reverb & Stereo Delay (optional)
        8. Multiband Stereo Imager & Mono-Bass (optional)
        9. Target LUFS gain staging + Look-Ahead True-Peak Limiter
        """
        cfg = self.config
        in_loudness = measure_loudness(buffer)
        in_analysis = analyze_audio(buffer) if include_full_analysis else None

        stages: list[StageMetrics] = []
        current = buffer.copy()

        # Stage 1: DC removal + input trim
        if cfg.remove_dc:
            current = current.remove_dc_offset()
        if abs(cfg.input_trim_db) > 1e-6:
            current = current.apply_gain_db(cfg.input_trim_db)
        stages.append(StageMetrics("input_prep", current.peak_db(), current.rms_db()))

        # Stage 2: Gate / Expander
        if cfg.gate.enabled:
            current = ExpanderGate(cfg.gate).process(current)
            stages.append(StageMetrics("expander_gate", current.peak_db(), current.rms_db()))

        # Stage 3 (Repair): Parametric EQ, Dynamic EQ & De-Esser
        if cfg.eq.enabled and any(b.is_effective() for b in cfg.eq.bands):
            current = ParametricEQ(cfg.eq).process(current)
            stages.append(StageMetrics("parametric_eq", current.peak_db(), current.rms_db()))
        if cfg.dynamic_eq.enabled and cfg.dynamic_eq.bands:
            deq = DynamicEQ(cfg.dynamic_eq)
            current = deq.process(current)
            max_dyn = max(deq.band_max_dynamic_db) if deq.band_max_dynamic_db else 0.0
            stages.append(StageMetrics("dynamic_eq", current.peak_db(), current.rms_db(), max_dyn))
        if cfg.de_esser.enabled:
            ds = DeEsser(cfg.de_esser)
            current = ds.process(current)
            stages.append(StageMetrics("de_esser", current.peak_db(), current.rms_db(), ds.last_max_gr_db))

        # Stage 4 (Colour): Harmonic Saturation / Exciter (precedes dynamics per canonical invariant)
        if cfg.saturation.enabled and cfg.saturation.mix > 1e-6:
            current = HarmonicExciter(cfg.saturation).process(current)
            stages.append(StageMetrics("saturation", current.peak_db(), current.rms_db()))

        # Stage 5 (Dynamics): Transient Shaper, Multiband Compressor & Bus Compressor
        if cfg.transient_shaper.enabled:
            current = TransientShaper(cfg.transient_shaper).process(current)
            stages.append(StageMetrics("transient_shaper", current.peak_db(), current.rms_db()))
        if cfg.multiband_comp.enabled:
            mb = MultibandCompressor(cfg.multiband_comp)
            current = mb.process(current)
            max_gr = max(mb.band_max_gr_db) if mb.band_max_gr_db else 0.0
            stages.append(StageMetrics("multiband_comp", current.peak_db(), current.rms_db(), max_gr))
        if cfg.bus_comp.enabled:
            comp = Compressor(cfg.bus_comp)
            current = comp.process(current)
            stages.append(StageMetrics("bus_comp", current.peak_db(), current.rms_db(), comp.last_max_gr_db))

        # Stage 7: Reverb / Delay
        if cfg.reverb.enabled and cfg.reverb.wet_mix > 1e-6:
            current = AlgorithmicReverb(cfg.reverb).process(current)
            stages.append(StageMetrics("reverb", current.peak_db(), current.rms_db()))
        if cfg.delay.enabled and cfg.delay.wet_mix > 1e-6:
            current = StereoDelay(cfg.delay).process(current)
            stages.append(StageMetrics("delay", current.peak_db(), current.rms_db()))

        # Stage 8: Stereo Imager
        if cfg.stereo.enabled and current.is_stereo:
            current = MultibandStereoImager(cfg.stereo).process(current)
            stages.append(StageMetrics("stereo_imager", current.peak_db(), current.rms_db()))

        # Stage 9: Target LUFS gain staging + True-Peak Limiter
        applied_gain_db = 0.0
        if cfg.target_lufs is not None and current.num_samples > 0:
            pre_lufs = measure_loudness(current).integrated_lufs
            if pre_lufs > -69.0:
                delta_db = float(
                    max(-24.0, min(cfg.max_loudness_boost_db, cfg.target_lufs - pre_lufs))
                )
                current = current.apply_gain_db(delta_db)
                applied_gain_db = delta_db

        if cfg.clipper.enabled:
            current = OversampledClipper(cfg.clipper).process(current)
            stages.append(StageMetrics("clipper", current.peak_db(), current.rms_db()))

        if cfg.limiter.enabled:
            limiter = TruePeakLimiter(cfg.limiter)
            current = limiter.process(current)
            stages.append(StageMetrics("true_peak_limiter", current.peak_db(), current.rms_db(), limiter.last_max_gr_db))

            # Optional second fine-tuning pass if limiter gain reduction pulled LUFS noticeably below target
            if cfg.target_lufs is not None and current.num_samples > 0:
                post_lufs = measure_loudness(current).integrated_lufs
                residual = cfg.target_lufs - post_lufs
                if 0.4 < residual <= 6.0 and (applied_gain_db + residual) <= cfg.max_loudness_boost_db:
                    current = current.apply_gain_db(residual)
                    current = limiter.process(current)
                    applied_gain_db += residual
                    stages.append(
                        StageMetrics("limiter_trim", current.peak_db(), current.rms_db(), limiter.last_max_gr_db)
                    )

        out_loudness = measure_loudness(current)
        out_analysis = analyze_audio(current) if include_full_analysis else None

        report = MasteringReport(
            chain_name=cfg.name,
            input_loudness=in_loudness,
            output_loudness=out_loudness,
            applied_loudness_gain_db=applied_gain_db,
            stages=stages,
            input_analysis=in_analysis,
            output_analysis=out_analysis,
        )
        return current, report


def master_file(
    input_path: str | Path,
    output_path: str | Path,
    config: MasteringChainConfig,
    target_sample_rate: int | None = None,
    include_full_analysis: bool = False,
) -> MasteringReport:
    """Load an audio file, process it through MasteringChain, and save the mastered output."""
    buf = load_audio(input_path, target_sample_rate=target_sample_rate)
    chain = MasteringChain(config)
    mastered, report = chain.process(buf, include_full_analysis=include_full_analysis)
    save_audio(
        mastered,
        output_path,
        bit_depth=config.bit_depth,
        dither=config.dither,
    )
    return report


CANONICAL_STAGE_ORDER: tuple[str, ...] = (
    "input_prep",
    "expander_gate",
    "parametric_eq",
    "dynamic_eq",
    "de_esser",
    "saturation",
    "transient_shaper",
    "multiband_comp",
    "bus_comp",
    "reverb",
    "delay",
    "stereo_imager",
    "clipper",
    "true_peak_limiter",
    "limiter_trim",
)


def validate_chain_order(stage_names: list[str]) -> bool:
    """Verify executed mastering stages obey Repair -> Colour -> Dynamics -> Limiting order."""
    order_idx = {name: i for i, name in enumerate(CANONICAL_STAGE_ORDER)}
    positions = [order_idx[s] for s in stage_names if s in order_idx]
    return positions == sorted(positions)
