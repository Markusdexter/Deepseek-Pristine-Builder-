"""Multitrack mixing engine: automation, pan laws, inserts, aux buses, submix groups, and stem export."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray

from .chain import MasteringChain, MasteringChainConfig, MasteringReport
from .dynamic_eq import DeEsser, DeEsserConfig, DynamicEQ, DynamicEQConfig
from .dynamics import Compressor, CompressorConfig, ExpanderGate, ExpanderGateConfig
from .effects import (
    AlgorithmicReverb,
    DelayConfig,
    HarmonicExciter,
    ReverbConfig,
    SaturationConfig,
    StereoDelay,
)
from .eq import ParametricEQ, ParametricEQConfig
from .io import BitDepth, DitherMode, load_audio, resample_audio, save_audio
from .metering import LoudnessReport, measure_loudness
from .pro_tools import TransientShaper, TransientShaperConfig
from .types import AudioBuffer, DSPConfigError, db_to_linear

CurveType = Literal["linear", "smoothstep", "hold"]


class PanLaw(str, Enum):
    """Standard studio stereo pan laws controlling center-pan attenuation."""

    CONSTANT_POWER = "constant_power"  # -3.01 dB center (sin/cos)
    MINUS_3_DB = "minus_3db"           # Alias for constant power
    MINUS_4_5_DB = "minus_4_5db"       # -4.5 dB center (classic British console)
    MINUS_6_DB = "minus_6db"           # -6.02 dB center (linear voltage pan, mono-sum flat)
    LINEAR_0_DB = "linear_0db"         # 0 dB center (balance-style attenuation of opposite side)


def compute_pan_gains(
    pan: float | NDArray[np.float64],
    pan_law: PanLaw | str = PanLaw.CONSTANT_POWER,
) -> tuple[float | NDArray[np.float64], float | NDArray[np.float64]]:
    """Compute (left_gain, right_gain) for pan in [-1.0 (full L), +1.0 (full R)]."""
    law = PanLaw(pan_law) if isinstance(pan_law, str) else pan_law
    p = np.clip(np.asarray(pan, dtype=np.float64), -1.0, 1.0)
    # Normalized position x in [0.0 (L), 1.0 (R)]
    x = 0.5 * (p + 1.0)

    if law in (PanLaw.CONSTANT_POWER, PanLaw.MINUS_3_DB):
        angle = x * (0.5 * np.pi)
        gl = np.cos(angle)
        gr = np.sin(angle)
    elif law == PanLaw.MINUS_6_DB:
        gl = 1.0 - x
        gr = x
    elif law == PanLaw.MINUS_4_5_DB:
        # Geometric mean of constant-power (-3 dB) and linear (-6 dB) -> -4.5 dB at center
        angle = x * (0.5 * np.pi)
        gl = np.sqrt(np.maximum(np.cos(angle) * (1.0 - x), 0.0))
        gr = np.sqrt(np.maximum(np.sin(angle) * x, 0.0))
    elif law == PanLaw.LINEAR_0_DB:
        gl = np.minimum(1.0, 2.0 * (1.0 - x))
        gr = np.minimum(1.0, 2.0 * x)
    else:
        raise DSPConfigError(f"Unsupported PanLaw: {law}")

    if np.ndim(pan) == 0:
        return float(gl), float(gr)
    return np.asarray(gl, dtype=np.float64), np.asarray(gr, dtype=np.float64)


@dataclass
class AutomationPoint:
    """Single time-value breakpoint for fader or pan automation."""

    time_s: float
    value: float
    curve: CurveType = "linear"

    def __post_init__(self) -> None:
        if self.time_s < 0.0:
            raise DSPConfigError(f"AutomationPoint time_s must be >= 0, got {self.time_s}")
        if self.curve not in ("linear", "smoothstep", "hold"):
            raise DSPConfigError(f"Invalid automation curve: {self.curve}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AutomationPoint:
        return cls(
            time_s=float(data["time_s"]),
            value=float(data["value"]),
            curve=data.get("curve", "linear"),
        )


@dataclass
class AutomationEnvelope:
    """Breakpoint automation lane evaluated at audio sample rate."""

    points: list[AutomationPoint] = field(default_factory=list)
    default_value: float = 0.0

    def evaluate(self, num_samples: int, sample_rate: int) -> NDArray[np.float64]:
        """Render a sample-accurate parameter curve of length num_samples."""
        if num_samples <= 0:
            return np.array([], dtype=np.float64)
        if not self.points:
            return np.full(num_samples, self.default_value, dtype=np.float64)

        pts = sorted(self.points, key=lambda p: p.time_s)
        if len(pts) == 1:
            return np.full(num_samples, pts[0].value, dtype=np.float64)

        t = np.arange(num_samples, dtype=np.float64) / float(sample_rate)
        out = np.empty(num_samples, dtype=np.float64)

        # Fill before first and after last breakpoint
        out[t <= pts[0].time_s] = pts[0].value
        out[t >= pts[-1].time_s] = pts[-1].value

        for i in range(len(pts) - 1):
            p0 = pts[i]
            p1 = pts[i + 1]
            mask = (t >= p0.time_s) & (t < p1.time_s)
            if not np.any(mask):
                continue
            dt = max(p1.time_s - p0.time_s, 1e-12)
            u = (t[mask] - p0.time_s) / dt
            if p0.curve == "hold":
                out[mask] = p0.value
            elif p0.curve == "smoothstep":
                s = u * u * (3.0 - 2.0 * u)
                out[mask] = p0.value + (p1.value - p0.value) * s
            else:
                out[mask] = p0.value + (p1.value - p0.value) * u
        return out

    def to_dict(self) -> dict[str, Any]:
        return {
            "default_value": self.default_value,
            "points": [p.to_dict() for p in self.points],
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AutomationEnvelope:
        return cls(
            default_value=float(data.get("default_value", 0.0)),
            points=[AutomationPoint.from_dict(p) for p in data.get("points", [])],
        )


@dataclass
class AuxSend:
    """Routing send from a track or submix group to an AuxBus."""

    bus_name: str
    level_db: float = -12.0
    pre_fader: bool = False
    enabled: bool = True

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AuxSend:
        return cls(**data)


@dataclass
class TrackInsertChain:
    """Per-track or per-group insert rack following Repair -> Colour -> Dynamics order."""

    gate: ExpanderGateConfig = field(default_factory=lambda: ExpanderGateConfig(enabled=False))
    eq: ParametricEQConfig = field(default_factory=lambda: ParametricEQConfig(enabled=False))
    dynamic_eq: DynamicEQConfig = field(default_factory=lambda: DynamicEQConfig(enabled=False))
    de_esser: DeEsserConfig = field(default_factory=lambda: DeEsserConfig(enabled=False))
    saturation: SaturationConfig = field(default_factory=lambda: SaturationConfig(enabled=False))
    transient_shaper: TransientShaperConfig = field(default_factory=lambda: TransientShaperConfig(enabled=False))
    compressor: CompressorConfig = field(default_factory=lambda: CompressorConfig(enabled=False))

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Process audio through all enabled insert modules in canonical studio order."""
        cur = buffer
        if self.gate.enabled:
            cur = ExpanderGate(self.gate).process(cur)
        if self.eq.enabled and any(b.is_effective() for b in self.eq.bands):
            cur = ParametricEQ(self.eq).process(cur)
        if self.dynamic_eq.enabled and self.dynamic_eq.bands:
            cur = DynamicEQ(self.dynamic_eq).process(cur)
        if self.de_esser.enabled:
            cur = DeEsser(self.de_esser).process(cur)
        if self.saturation.enabled and self.saturation.mix > 1e-6:
            cur = HarmonicExciter(self.saturation).process(cur)
        if self.transient_shaper.enabled:
            cur = TransientShaper(self.transient_shaper).process(cur)
        if self.compressor.enabled:
            cur = Compressor(self.compressor).process(cur)
        return cur

    def to_dict(self) -> dict[str, Any]:
        return {
            "gate": self.gate.to_dict(),
            "eq": self.eq.to_dict(),
            "dynamic_eq": self.dynamic_eq.to_dict(),
            "de_esser": self.de_esser.to_dict(),
            "saturation": self.saturation.to_dict(),
            "transient_shaper": self.transient_shaper.to_dict(),
            "compressor": self.compressor.to_dict(),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TrackInsertChain:
        return cls(
            gate=ExpanderGateConfig.from_dict(data["gate"]) if "gate" in data else ExpanderGateConfig(enabled=False),
            eq=ParametricEQConfig.from_dict(data["eq"]) if "eq" in data else ParametricEQConfig(enabled=False),
            dynamic_eq=DynamicEQConfig.from_dict(data["dynamic_eq"]) if "dynamic_eq" in data else DynamicEQConfig(enabled=False),
            de_esser=DeEsserConfig.from_dict(data["de_esser"]) if "de_esser" in data else DeEsserConfig(enabled=False),
            saturation=SaturationConfig.from_dict(data["saturation"]) if "saturation" in data else SaturationConfig(enabled=False),
            transient_shaper=(
                TransientShaperConfig.from_dict(data["transient_shaper"])
                if "transient_shaper" in data
                else TransientShaperConfig(enabled=False)
            ),
            compressor=CompressorConfig.from_dict(data["compressor"]) if "compressor" in data else CompressorConfig(enabled=False),
        )


@dataclass
class MixTrack:
    """Single audio track inside a MixSession."""

    name: str
    audio_path: str | None = None
    buffer: AudioBuffer | None = field(default=None, repr=False)
    gain_db: float = 0.0
    pan: float = 0.0
    pan_law: PanLaw = PanLaw.CONSTANT_POWER
    mute: bool = False
    solo: bool = False
    polarity_invert: bool = False
    time_offset_s: float = 0.0
    group_name: str | None = None
    inserts: TrackInsertChain = field(default_factory=TrackInsertChain)
    sends: list[AuxSend] = field(default_factory=list)
    gain_automation: AutomationEnvelope | None = None
    pan_automation: AutomationEnvelope | None = None

    def __post_init__(self) -> None:
        if isinstance(self.pan_law, str):
            self.pan_law = PanLaw(self.pan_law)
        if not (-1.0 <= self.pan <= 1.0):
            raise DSPConfigError(f"Track '{self.name}' pan must be in [-1.0, 1.0], got {self.pan}")
        if self.time_offset_s < 0.0:
            raise DSPConfigError(f"Track '{self.name}' time_offset_s must be >= 0, got {self.time_offset_s}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "audio_path": self.audio_path,
            "gain_db": self.gain_db,
            "pan": self.pan,
            "pan_law": self.pan_law.value,
            "mute": self.mute,
            "solo": self.solo,
            "polarity_invert": self.polarity_invert,
            "time_offset_s": self.time_offset_s,
            "group_name": self.group_name,
            "inserts": self.inserts.to_dict(),
            "sends": [s.to_dict() for s in self.sends],
            "gain_automation": self.gain_automation.to_dict() if self.gain_automation else None,
            "pan_automation": self.pan_automation.to_dict() if self.pan_automation else None,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MixTrack:
        return cls(
            name=str(data["name"]),
            audio_path=data.get("audio_path"),
            gain_db=float(data.get("gain_db", 0.0)),
            pan=float(data.get("pan", 0.0)),
            pan_law=PanLaw(data.get("pan_law", "constant_power")),
            mute=bool(data.get("mute", False)),
            solo=bool(data.get("solo", False)),
            polarity_invert=bool(data.get("polarity_invert", False)),
            time_offset_s=float(data.get("time_offset_s", 0.0)),
            group_name=data.get("group_name"),
            inserts=TrackInsertChain.from_dict(data["inserts"]) if "inserts" in data else TrackInsertChain(),
            sends=[AuxSend.from_dict(s) for s in data.get("sends", [])],
            gain_automation=AutomationEnvelope.from_dict(data["gain_automation"]) if data.get("gain_automation") else None,
            pan_automation=AutomationEnvelope.from_dict(data["pan_automation"]) if data.get("pan_automation") else None,
        )


@dataclass
class AuxBus:
    """Aux send/return effect bus (e.g. Hall Reverb or Ping-Pong Delay)."""

    name: str
    reverb: ReverbConfig = field(default_factory=lambda: ReverbConfig(enabled=False, wet_mix=1.0))
    delay: DelayConfig = field(default_factory=lambda: DelayConfig(enabled=False, wet_mix=1.0))
    inserts: TrackInsertChain = field(default_factory=TrackInsertChain)
    return_gain_db: float = 0.0
    mute: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "reverb": self.reverb.to_dict(),
            "delay": self.delay.to_dict(),
            "inserts": self.inserts.to_dict(),
            "return_gain_db": self.return_gain_db,
            "mute": self.mute,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> AuxBus:
        return cls(
            name=str(data["name"]),
            reverb=ReverbConfig.from_dict(data["reverb"]) if "reverb" in data else ReverbConfig(enabled=False, wet_mix=1.0),
            delay=DelayConfig.from_dict(data["delay"]) if "delay" in data else DelayConfig(enabled=False, wet_mix=1.0),
            inserts=TrackInsertChain.from_dict(data["inserts"]) if "inserts" in data else TrackInsertChain(),
            return_gain_db=float(data.get("return_gain_db", 0.0)),
            mute=bool(data.get("mute", False)),
        )


@dataclass
class SubmixGroup:
    """Submix group bus (e.g., Drums, Vocals, Guitars) summed before the master bus."""

    name: str
    gain_db: float = 0.0
    pan: float = 0.0
    pan_law: PanLaw = PanLaw.CONSTANT_POWER
    mute: bool = False
    solo: bool = False
    inserts: TrackInsertChain = field(default_factory=TrackInsertChain)
    sends: list[AuxSend] = field(default_factory=list)

    def __post_init__(self) -> None:
        if isinstance(self.pan_law, str):
            self.pan_law = PanLaw(self.pan_law)

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "gain_db": self.gain_db,
            "pan": self.pan,
            "pan_law": self.pan_law.value,
            "mute": self.mute,
            "solo": self.solo,
            "inserts": self.inserts.to_dict(),
            "sends": [s.to_dict() for s in self.sends],
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SubmixGroup:
        return cls(
            name=str(data["name"]),
            gain_db=float(data.get("gain_db", 0.0)),
            pan=float(data.get("pan", 0.0)),
            pan_law=PanLaw(data.get("pan_law", "constant_power")),
            mute=bool(data.get("mute", False)),
            solo=bool(data.get("solo", False)),
            inserts=TrackInsertChain.from_dict(data["inserts"]) if "inserts" in data else TrackInsertChain(),
            sends=[AuxSend.from_dict(s) for s in data.get("sends", [])],
        )


@dataclass
class MixSession:
    """Serializable multitrack mixing session definition."""

    name: str = "untitled_mix"
    sample_rate: int = 48000
    tracks: list[MixTrack] = field(default_factory=list)
    groups: list[SubmixGroup] = field(default_factory=list)
    aux_buses: list[AuxBus] = field(default_factory=list)
    master_gain_db: float = 0.0
    master_chain: MasteringChainConfig | None = None
    tail_seconds: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "sample_rate": self.sample_rate,
            "tracks": [t.to_dict() for t in self.tracks],
            "groups": [g.to_dict() for g in self.groups],
            "aux_buses": [a.to_dict() for a in self.aux_buses],
            "master_gain_db": self.master_gain_db,
            "master_chain": self.master_chain.to_dict() if self.master_chain else None,
            "tail_seconds": self.tail_seconds,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MixSession:
        return cls(
            name=str(data.get("name", "untitled_mix")),
            sample_rate=int(data.get("sample_rate", 48000)),
            tracks=[MixTrack.from_dict(t) for t in data.get("tracks", [])],
            groups=[SubmixGroup.from_dict(g) for g in data.get("groups", [])],
            aux_buses=[AuxBus.from_dict(a) for a in data.get("aux_buses", [])],
            master_gain_db=float(data.get("master_gain_db", 0.0)),
            master_chain=MasteringChainConfig.from_dict(data["master_chain"]) if data.get("master_chain") else None,
            tail_seconds=float(data.get("tail_seconds", 0.0)),
        )

    def save_json(self, path: str | Path) -> Path:
        """Persist session configuration to JSON."""
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p

    @classmethod
    def load_json(cls, path: str | Path) -> MixSession:
        """Load session configuration from JSON."""
        p = Path(path)
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            raise DSPConfigError(f"Failed to load MixSession JSON '{p}': {exc}") from exc
        return cls.from_dict(raw)


@dataclass
class MixRenderResult:
    """Output of MixerEngine.render() including master mix, stems, and loudness telemetry."""

    master: AudioBuffer
    track_stems: dict[str, AudioBuffer]
    group_stems: dict[str, AudioBuffer]
    aux_stems: dict[str, AudioBuffer]
    master_loudness: LoudnessReport
    track_loudness: dict[str, LoudnessReport]
    mastering_report: MasteringReport | None = None

    def summary(self) -> str:
        lines = [
            "=== Multitrack Mix Render Summary ===",
            f"Master: {self.master_loudness.integrated_lufs:6.2f} LUFS | "
            f"TP {self.master_loudness.true_peak_dbtp:6.2f} dBTP | "
            f"Duration {self.master.duration:.2f} s",
            "",
            "Track Stems:",
        ]
        for name, rep in self.track_loudness.items():
            lines.append(
                f"  - {name:<20s}: {rep.integrated_lufs:6.2f} LUFS | "
                f"Peak {rep.sample_peak_dbfs:6.2f} dBFS"
            )
        return "\n".join(lines)


def _apply_pan_and_fader(
    stereo_samples: NDArray[np.float64],
    gain_db: float,
    pan: float,
    pan_law: PanLaw,
    sample_rate: int,
    gain_auto: AutomationEnvelope | None = None,
    pan_auto: AutomationEnvelope | None = None,
) -> NDArray[np.float64]:
    """Apply static or automated fader gain and stereo pan law to a (2, N) array."""
    n = stereo_samples.shape[1]
    if gain_auto is not None and gain_auto.points:
        g_db_curve = gain_db + gain_auto.evaluate(n, sample_rate)
        g_lin: float | NDArray[np.float64] = db_to_linear(g_db_curve)
    else:
        g_lin = float(db_to_linear(gain_db))

    if pan_auto is not None and pan_auto.points:
        p_curve = np.clip(pan + pan_auto.evaluate(n, sample_rate), -1.0, 1.0)
        gl, gr = compute_pan_gains(p_curve, pan_law)
    else:
        gl, gr = compute_pan_gains(pan, pan_law)

    out = np.empty_like(stereo_samples, dtype=np.float64)
    out[0] = stereo_samples[0] * g_lin * gl
    out[1] = stereo_samples[1] * g_lin * gr
    return out


class MixerEngine:
    """Offline multitrack mixing engine with full routing, automation, and stem export."""

    def __init__(self, session: MixSession) -> None:
        self.session = session

    def _resolve_track_buffer(self, track: MixTrack) -> AudioBuffer:
        if track.buffer is not None:
            buf = track.buffer.copy()
        elif track.audio_path is not None:
            buf = load_audio(track.audio_path)
        else:
            raise DSPConfigError(f"MixTrack '{track.name}' has neither buffer nor audio_path")

        if buf.sample_rate != self.session.sample_rate:
            buf = resample_audio(buf, self.session.sample_rate)
        return buf.to_stereo()

    def render(self) -> MixRenderResult:
        """Render the complete multitrack MixSession to stereo master and stems."""
        sess = self.session
        sr = sess.sample_rate
        if not sess.tracks:
            raise DSPConfigError("MixSession contains no tracks to render")

        # 1. Load/align tracks and determine total timeline length
        loaded: dict[str, tuple[MixTrack, AudioBuffer, int]] = {}
        total_samples = 0
        for tr in sess.tracks:
            buf = self._resolve_track_buffer(tr)
            offset = int(round(tr.time_offset_s * sr))
            total_samples = max(total_samples, offset + buf.num_samples)
            loaded[tr.name] = (tr, buf, offset)

        total_samples += int(round(max(0.0, sess.tail_seconds) * sr))
        total_samples = max(total_samples, 1)

        # Solo-in-place logic across tracks & groups
        any_track_solo = any(tr.solo for tr in sess.tracks)
        any_group_solo = any(g.solo for g in sess.groups)
        group_map = {g.name: g for g in sess.groups}
        aux_map = {a.name: a for a in sess.aux_buses}

        aux_accum: dict[str, NDArray[np.float64]] = {
            name: np.zeros((2, total_samples), dtype=np.float64) for name in aux_map
        }
        group_accum: dict[str, NDArray[np.float64]] = {
            name: np.zeros((2, total_samples), dtype=np.float64) for name in group_map
        }
        master_accum = np.zeros((2, total_samples), dtype=np.float64)

        track_stems: dict[str, AudioBuffer] = {}
        track_loudness: dict[str, LoudnessReport] = {}

        # 2. Process each track
        for tr in sess.tracks:
            _, raw_buf, offset = loaded[tr.name]
            # Place on full timeline
            timeline = np.zeros((2, total_samples), dtype=np.float64)
            end = offset + raw_buf.num_samples
            timeline[:, offset:end] = raw_buf.samples

            if tr.polarity_invert:
                timeline = -timeline

            # Track insert chain (pre-fader)
            pre_fader_buf = tr.inserts.process(AudioBuffer(samples=timeline, sample_rate=sr))
            pre_samples = pre_fader_buf.samples

            # Determine audible state under mute/solo rules
            grp = group_map.get(tr.group_name) if tr.group_name else None
            audible = not tr.mute
            if any_track_solo:
                audible = tr.solo and not tr.mute
            elif any_group_solo:
                audible = bool(grp and grp.solo) and not tr.mute

            # Pre-fader aux sends (active if track is audible)
            if audible:
                for send in tr.sends:
                    if send.enabled and send.pre_fader and send.bus_name in aux_accum:
                        aux_accum[send.bus_name] += pre_samples * float(db_to_linear(send.level_db))

            # Fader + Pan + Automation
            post_samples = _apply_pan_and_fader(
                pre_samples,
                gain_db=tr.gain_db,
                pan=tr.pan,
                pan_law=tr.pan_law,
                sample_rate=sr,
                gain_auto=tr.gain_automation,
                pan_auto=tr.pan_automation,
            )

            if not audible:
                post_samples = np.zeros_like(post_samples)

            stem_buf = AudioBuffer(samples=post_samples, sample_rate=sr, metadata={"track": tr.name})
            track_stems[tr.name] = stem_buf
            track_loudness[tr.name] = measure_loudness(stem_buf, oversample_tp=1)

            # Post-fader aux sends
            if audible:
                for send in tr.sends:
                    if send.enabled and not send.pre_fader and send.bus_name in aux_accum:
                        aux_accum[send.bus_name] += post_samples * float(db_to_linear(send.level_db))

            # Route to submix group or directly to master
            if tr.group_name and tr.group_name in group_accum:
                group_accum[tr.group_name] += post_samples
            else:
                master_accum += post_samples

        # 3. Process Submix Groups
        group_stems: dict[str, AudioBuffer] = {}
        for grp in sess.groups:
            g_buf = grp.inserts.process(AudioBuffer(samples=group_accum[grp.name], sample_rate=sr))
            g_audible = not grp.mute and (not any_group_solo or grp.solo)
            g_post = _apply_pan_and_fader(
                g_buf.samples,
                gain_db=grp.gain_db,
                pan=grp.pan,
                pan_law=grp.pan_law,
                sample_rate=sr,
            )
            if not g_audible:
                g_post = np.zeros_like(g_post)
            group_stems[grp.name] = AudioBuffer(samples=g_post, sample_rate=sr, metadata={"group": grp.name})

            if g_audible:
                for send in grp.sends:
                    if send.enabled and send.bus_name in aux_accum:
                        aux_accum[send.bus_name] += g_post * float(db_to_linear(send.level_db))
                master_accum += g_post

        # 4. Process Aux Return Buses
        aux_stems: dict[str, AudioBuffer] = {}
        for aux in sess.aux_buses:
            a_buf = AudioBuffer(samples=aux_accum[aux.name], sample_rate=sr)
            if aux.reverb.enabled:
                a_buf = AlgorithmicReverb(aux.reverb).process(a_buf)
            if aux.delay.enabled:
                a_buf = StereoDelay(aux.delay).process(a_buf)
            a_buf = aux.inserts.process(a_buf)
            if abs(aux.return_gain_db) > 1e-6:
                a_buf = a_buf.apply_gain_db(aux.return_gain_db)
            if aux.mute:
                a_buf = AudioBuffer(samples=np.zeros_like(a_buf.samples), sample_rate=sr)
            aux_stems[aux.name] = a_buf
            master_accum += a_buf.samples

        # 5. Master Bus + optional MasteringChain
        master_buf = AudioBuffer(samples=master_accum, sample_rate=sr, metadata={"session": sess.name})
        if abs(sess.master_gain_db) > 1e-6:
            master_buf = master_buf.apply_gain_db(sess.master_gain_db)

        mastering_report: MasteringReport | None = None
        if sess.master_chain is not None:
            master_buf, mastering_report = MasteringChain(sess.master_chain).process(master_buf)

        master_loudness = measure_loudness(master_buf)
        return MixRenderResult(
            master=master_buf,
            track_stems=track_stems,
            group_stems=group_stems,
            aux_stems=aux_stems,
            master_loudness=master_loudness,
            track_loudness=track_loudness,
            mastering_report=mastering_report,
        )

    def export_stems(
        self,
        result: MixRenderResult,
        output_dir: str | Path,
        bit_depth: BitDepth = 24,
        dither: DitherMode = "tpdf",
        include_groups: bool = True,
        include_aux: bool = True,
    ) -> dict[str, Path]:
        """Export master mix and all rendered stems to output_dir as WAV files."""
        out_root = Path(output_dir)
        out_root.mkdir(parents=True, exist_ok=True)
        written: dict[str, Path] = {}

        master_path = out_root / f"{self.session.name}_master.wav"
        save_audio(result.master, master_path, bit_depth=bit_depth, dither=dither)
        written["master"] = master_path

        for name, buf in result.track_stems.items():
            safe = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in name)
            p = out_root / f"stem_track_{safe}.wav"
            save_audio(buf, p, bit_depth=bit_depth, dither=dither)
            written[f"track:{name}"] = p

        if include_groups:
            for name, buf in result.group_stems.items():
                safe = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in name)
                p = out_root / f"stem_group_{safe}.wav"
                save_audio(buf, p, bit_depth=bit_depth, dither=dither)
                written[f"group:{name}"] = p

        if include_aux:
            for name, buf in result.aux_stems.items():
                safe = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in name)
                p = out_root / f"stem_aux_{safe}.wav"
                save_audio(buf, p, bit_depth=bit_depth, dither=dither)
                written[f"aux:{name}"] = p

        return written
