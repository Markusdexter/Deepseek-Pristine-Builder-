"""Rule-based AI-assisted mastering advisor that generates diagnostics and concrete DSP configs."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

from .analysis import AudioAnalysis, analyze_audio
from .chain import MasteringChainConfig
from .dynamics import CompressorConfig, LimiterConfig
from .eq import EQBand, ParametricEQConfig
from .filters import FilterType
from .presets import GenreTarget, get_preset
from .stereo import StereoImagerConfig
from .types import AudioBuffer

Severity = Literal["info", "warning", "action"]


@dataclass
class MasteringSuggestion:
    """Single actionable recommendation produced by the mastering assistant."""

    category: str
    severity: Severity
    message: str
    parameter_hint: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class AssistantReport:
    """Full AI-assisted mastering report with human advice and ready-to-apply chain config."""

    genre: str
    analysis: AudioAnalysis
    suggestions: list[MasteringSuggestion]
    suggested_config: MasteringChainConfig

    def to_dict(self) -> dict[str, Any]:
        return {
            "genre": self.genre,
            "suggestions": [s.to_dict() for s in self.suggestions],
            "suggested_config": self.suggested_config.to_dict(),
            "analysis": self.analysis.to_dict(),
        }

    def summary(self) -> str:
        """Render a readable list of prioritized mastering recommendations."""
        lines = [
            f"=== AI-Assisted Mastering Suggestions (Genre Target: {self.genre}) ===",
            (f"Measured: {self.analysis.loudness.integrated_lufs:.2f} LUFS | "
            f"TP {self.analysis.loudness.true_peak_dbtp:.2f} dBTP | "
            f"Crest {self.analysis.loudness.crest_factor_db:.1f} dB | "
            f"Tilt {self.analysis.spectral_tilt_db_per_oct:+.2f} dB/oct"),
            "",
        ]
        if not self.suggestions:
            lines.append("Track is already well-aligned with the genre target.")
        else:
            for idx, s in enumerate(self.suggestions, start=1):
                lines.append(f"{idx}. [{s.severity.upper():7s}] ({s.category}) {s.message}")
                lines.append(f"      -> {s.parameter_hint}")
        return "\n".join(lines)


# Center frequencies and Q values for corrective EQ per spectral region
_BAND_EQ_CENTERS: dict[str, tuple[float, float, FilterType]] = {
    "sub": (42.0, 0.9, FilterType.LOWSHELF),
    "bass": (125.0, 1.0, FilterType.PEAK),
    "low_mid": (340.0, 1.3, FilterType.PEAK),
    "mid": (1000.0, 1.1, FilterType.PEAK),
    "upper_mid": (2800.0, 1.2, FilterType.PEAK),
    "presence": (5600.0, 1.1, FilterType.PEAK),
    "air": (11000.0, 0.75, FilterType.HIGHSHELF),
}


def suggest_mastering(
    buffer: AudioBuffer,
    genre: str = "streaming_neutral",
    analysis: AudioAnalysis | None = None,
) -> AssistantReport:
    """Analyze an AudioBuffer against a genre target and synthesize concrete DSP settings.

    Compares loudness, dynamic range / crest factor, 7-band spectral balance,
    spectral tilt, stereo width, low-end correlation, DC offset, and clipping
    against the chosen GenreTarget.
    """
    preset = get_preset(genre)
    target: GenreTarget = preset.target
    ana = analysis if analysis is not None else analyze_audio(buffer)
    suggestions: list[MasteringSuggestion] = []

    # Start from a clean config anchored on the target genre's baseline
    eq_bands: list[EQBand] = [
        EQBand(freq_hz=26.0 if genre != "podcast" else 80.0, filter_type=FilterType.HIGHPASS, q=0.707)
    ]

    # 1. Technical health checks (DC offset & clipping)
    if ana.dc_offset_max > 0.005:
        suggestions.append(
            MasteringSuggestion(
                category="technical",
                severity="warning",
                message=f"Noticeable DC offset detected ({ana.dc_offset_max:.4f}).",
                parameter_hint="Enable remove_dc=True and sub-sonic HPF at 25-30 Hz.",
            )
        )
    if ana.clipped_samples > 0:
        suggestions.append(
            MasteringSuggestion(
                category="technical",
                severity="warning",
                message=f"Detected {ana.clipped_samples} full-scale clipped samples in source mix.",
                parameter_hint="Apply -1.5 dB input trim before EQ/limiting to preserve headroom.",
            )
        )
        input_trim = -1.5
    else:
        input_trim = 0.0

    # 2. Spectral band balance vs genre target
    band_map = ana.band_map()
    for name, target_rel in target.band_targets_rel_db.items():
        if name not in band_map:
            continue
        diff = target_rel - band_map[name].relative_db
        # Suggest gentle corrective EQ (50% of deviation, clamped to +/- 3.5 dB)
        if abs(diff) >= 2.0:
            corr_db = float(max(-3.5, min(3.5, diff * 0.5)))
            freq, q, ftype = _BAND_EQ_CENTERS[name]
            eq_bands.append(EQBand(freq_hz=freq, gain_db=round(corr_db, 2), q=q, filter_type=ftype))
            direction = "Boost" if corr_db > 0 else "Cut"
            suggestions.append(
                MasteringSuggestion(
                    category="eq",
                    severity="action",
                    message=(
                        f"'{name}' band is {abs(diff):.1f} dB "
                        f"{'below' if diff > 0 else 'above'} {genre} target."
                    ),
                    parameter_hint=f"{direction} {abs(corr_db):.1f} dB at {freq:.0f} Hz (Q={q:.2f}, {ftype.value}).",
                )
            )

    # 3. Dynamics & compression
    crest = ana.loudness.crest_factor_db
    lra = ana.loudness.loudness_range_lu
    if crest > target.target_crest_max_db or lra > target.target_lra_max:
        ratio = 2.5 if crest > target.target_crest_max_db + 3.0 else 1.8
        thresh = max(-28.0, min(-10.0, ana.loudness.rms_dbfs + 2.0))
        bus_comp = CompressorConfig(
            threshold_db=round(thresh, 1),
            ratio=ratio,
            attack_ms=20.0,
            release_ms=110.0,
            knee_db=6.0,
            auto_makeup=True,
            enabled=True,
        )
        suggestions.append(
            MasteringSuggestion(
                category="dynamics",
                severity="action",
                message=f"Dynamics are wider than {genre} target (Crest {crest:.1f} dB, LRA {lra:.1f} LU).",
                parameter_hint=f"Apply bus compression: threshold {thresh:.1f} dB, ratio {ratio:.1f}:1, 20 ms attack.",
            )
        )
    elif crest < target.target_crest_min_db:
        bus_comp = CompressorConfig(enabled=False)
        suggestions.append(
            MasteringSuggestion(
                category="dynamics",
                severity="warning",
                message=f"Mix is already heavily compressed (Crest {crest:.1f} dB < {target.target_crest_min_db:.1f} dB).",
                parameter_hint="Bypass bus compression and keep limiter gain reduction minimal (< 2 dB).",
            )
        )
    else:
        bus_comp = CompressorConfig(
            threshold_db=round(max(-24.0, ana.loudness.rms_dbfs + 3.5), 1),
            ratio=1.5,
            attack_ms=25.0,
            release_ms=130.0,
            knee_db=6.0,
            auto_makeup=True,
            enabled=True,
        )
        suggestions.append(
            MasteringSuggestion(
                category="dynamics",
                severity="info",
                message=f"Dynamic range fits {genre} guidelines well (Crest {crest:.1f} dB).",
                parameter_hint="Use light 1.5:1 glue compression for cohesion.",
            )
        )

    # 4. Stereo field & low-end mono compatibility
    band_widths = [0.0, 1.0, 1.0, 1.0]
    stereo_enabled = False
    if buffer.is_stereo:
        if ana.phase_correlation < 0.15:
            band_widths = [0.0, 0.8, 0.85, 0.9]
            stereo_enabled = True
            suggestions.append(
                MasteringSuggestion(
                    category="stereo",
                    severity="warning",
                    message=f"Low stereo phase correlation ({ana.phase_correlation:+.2f}); mono sum may cancel.",
                    parameter_hint="Narrow mid/high stereo width to 0.80-0.90 and mono bass below "
                    f"{target.mono_bass_hz:.0f} Hz.",
                )
            )
        elif ana.mid_side_ratio_db < target.target_ms_ratio_db - 3.0 and genre != "podcast":
            band_widths = [0.0, 1.05, 1.15, 1.22]
            stereo_enabled = True
            suggestions.append(
                MasteringSuggestion(
                    category="stereo",
                    severity="action",
                    message=f"Stereo image is narrower than {genre} reference (S/M {ana.mid_side_ratio_db:+.1f} dB).",
                    parameter_hint="Widen upper-mids/highs by 15-22% while keeping sub-bass mono.",
                )
            )

        if ana.low_end_correlation < 0.85:
            stereo_enabled = True
            suggestions.append(
                MasteringSuggestion(
                    category="stereo",
                    severity="action",
                    message=f"Low-end (<150 Hz) has stereo spread (correlation {ana.low_end_correlation:+.2f}).",
                    parameter_hint=f"Collapse bass to mono below {target.mono_bass_hz:.0f} Hz.",
                )
            )

    stereo_cfg = StereoImagerConfig(
        band_widths=band_widths,
        mono_bass_hz=target.mono_bass_hz,
        balance_db=round(-ana.stereo_balance_db, 2) if abs(ana.stereo_balance_db) > 0.75 else 0.0,
        enabled=stereo_enabled or abs(ana.stereo_balance_db) > 0.75,
    )

    # 5. Loudness & True-Peak limiting
    lufs_delta = target.target_lufs - ana.loudness.integrated_lufs
    if abs(lufs_delta) >= 1.0 or ana.loudness.true_peak_dbtp > target.ceiling_dbtp:
        suggestions.append(
            MasteringSuggestion(
                category="loudness",
                severity="action",
                message=(
                    f"Integrated loudness is {ana.loudness.integrated_lufs:.1f} LUFS "
                    f"(target {target.target_lufs:.1f} LUFS, delta {lufs_delta:+.1f} dB)."
                ),
                parameter_hint=(
                    f"Stage gain to {target.target_lufs:.1f} LUFS into TruePeakLimiter "
                    f"with ceiling {target.ceiling_dbtp:.1f} dBTP."
                ),
            )
        )

    suggested_config = MasteringChainConfig(
        name=f"auto_{genre}",
        remove_dc=True,
        input_trim_db=input_trim,
        eq=ParametricEQConfig(bands=eq_bands, linear_phase=(genre in ("jazz", "classical"))),
        bus_comp=bus_comp,
        saturation=preset.config.saturation,
        stereo=stereo_cfg,
        limiter=LimiterConfig(ceiling_db=target.ceiling_dbtp, lookahead_ms=5.0, release_ms=75.0),
        target_lufs=target.target_lufs,
    )

    return AssistantReport(
        genre=genre,
        analysis=ana,
        suggestions=suggestions,
        suggested_config=suggested_config,
    )
