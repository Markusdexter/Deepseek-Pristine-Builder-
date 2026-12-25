"""Evolutionary mastering preset search, persistent TasteMemory, and multitrack mixing assistant."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from .analysis import AudioAnalysis, analyze_audio
from .chain import MasteringChain, MasteringChainConfig
from .dynamics import CompressorConfig, LimiterConfig
from .effects import SaturationConfig
from .eq import EQBand, ParametricEQConfig
from .filters import FilterType
from .presets import GenreTarget, get_preset
from .stereo import StereoImagerConfig
from .types import AudioBuffer


@dataclass
class TasteMemory:
    """Persistent exponential-moving-average memory of user/tournament mastering preferences."""

    trim_bias_db: float = 0.0
    mud_cut_bias_db: float = -0.8
    presence_bias_db: float = 0.8
    air_bias_db: float = 1.0
    saturation_drive_bias_db: float = 2.0
    width_bias: float = 1.08
    runs_trained: int = 0

    def update_from_winner(
        self,
        trim_db: float,
        mud_cut_db: float,
        presence_db: float,
        air_db: float,
        sat_drive_db: float,
        width: float,
        alpha: float = 0.2,
    ) -> TasteMemory:
        """Return an updated TasteMemory blending current biases with a tournament winner."""
        keep = 1.0 - alpha
        return TasteMemory(
            trim_bias_db=round(self.trim_bias_db * keep + trim_db * alpha, 3),
            mud_cut_bias_db=round(self.mud_cut_bias_db * keep + mud_cut_db * alpha, 3),
            presence_bias_db=round(self.presence_bias_db * keep + presence_db * alpha, 3),
            air_bias_db=round(self.air_bias_db * keep + air_db * alpha, 3),
            saturation_drive_bias_db=round(self.saturation_drive_bias_db * keep + sat_drive_db * alpha, 3),
            width_bias=round(self.width_bias * keep + width * alpha, 3),
            runs_trained=self.runs_trained + 1,
        )

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> TasteMemory:
        return cls(**data)

    def save_json(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p

    @classmethod
    def load_json(cls, path: str | Path) -> TasteMemory:
        p = Path(path)
        if not p.exists():
            return cls()
        return cls.from_dict(json.loads(p.read_text(encoding="utf-8")))


@dataclass
class MasteringGenome:
    """Compact parameter vector mutated during evolutionary preset search."""

    input_trim_db: float
    low_shelf_db: float
    mud_cut_db: float
    presence_db: float
    air_db: float
    comp_ratio: float
    sat_drive_db: float
    sat_mix: float
    high_width: float

    def to_chain_config(self, genre: str, target: GenreTarget) -> MasteringChainConfig:
        """Compile this genome into an executable MasteringChainConfig."""
        return MasteringChainConfig(
            name=f"evolved_{genre}",
            remove_dc=True,
            input_trim_db=round(self.input_trim_db, 2),
            eq=ParametricEQConfig(
                bands=[
                    EQBand(freq_hz=26.0, filter_type=FilterType.HIGHPASS, q=0.707),
                    EQBand(freq_hz=65.0, gain_db=round(self.low_shelf_db, 2), q=0.8, filter_type=FilterType.LOWSHELF),
                    EQBand(freq_hz=280.0, gain_db=round(self.mud_cut_db, 2), q=1.35, filter_type=FilterType.PEAK),
                    EQBand(freq_hz=3000.0, gain_db=round(self.presence_db, 2), q=1.15, filter_type=FilterType.PEAK),
                    EQBand(freq_hz=11000.0, gain_db=round(self.air_db, 2), q=0.7, filter_type=FilterType.HIGHSHELF),
                ]
            ),
            bus_comp=CompressorConfig(
                threshold_db=-17.0,
                ratio=round(max(1.1, self.comp_ratio), 2),
                attack_ms=20.0,
                release_ms=110.0,
                knee_db=6.0,
                auto_makeup=True,
                enabled=self.comp_ratio > 1.15,
            ),
            saturation=SaturationConfig(
                mode="tape",
                drive_db=round(max(0.0, self.sat_drive_db), 2),
                mix=round(float(np.clip(self.sat_mix, 0.0, 0.4)), 3),
                enabled=self.sat_mix > 0.02,
            ),
            stereo=StereoImagerConfig(
                band_widths=[0.0, 1.0, round(0.5 * (1.0 + self.high_width), 3), round(self.high_width, 3)],
                mono_bass_hz=target.mono_bass_hz,
                enabled=True,
            ),
            limiter=LimiterConfig(ceiling_db=target.ceiling_dbtp, lookahead_ms=5.0, release_ms=75.0),
            target_lufs=target.target_lufs,
        )


@dataclass
class TournamentResult:
    """Outcome of an evolutionary mastering preset tournament."""

    genre: str
    winner_genome: MasteringGenome
    winner_config: MasteringChainConfig
    winner_fitness: float
    generations_run: int
    candidates_evaluated: int
    updated_taste_memory: TasteMemory

    def summary(self) -> str:
        g = self.winner_genome
        return (
            f"=== Evolutionary Mastering Tournament ({self.genre}) ===\n"
            f"Evaluated {self.candidates_evaluated} candidates over {self.generations_run} generations\n"
            f"Best Fitness : {self.winner_fitness:.3f} (higher is better)\n"
            f"Winning EQ   : Low {g.low_shelf_db:+.2f} dB | Mud {g.mud_cut_db:+.2f} dB | "
            f"Pres {g.presence_db:+.2f} dB | Air {g.air_db:+.2f} dB\n"
            f"Dynamics/Col : Ratio {g.comp_ratio:.2f}:1 | Sat {g.sat_drive_db:.1f} dB ({g.sat_mix*100:.0f}%) | "
            f"Width {g.high_width:.2f}x"
        )


def _score_analysis_fitness(ana: AudioAnalysis, target: GenreTarget) -> float:
    """Multi-objective acoustic fitness score (higher is better, max ~100)."""
    # 1. Spectral band alignment penalty
    bmap = ana.band_map()
    spec_err = 0.0
    for name, tgt_rel in target.band_targets_rel_db.items():
        if name in bmap:
            spec_err += abs(bmap[name].relative_db - tgt_rel)
    spec_err /= max(1, len(target.band_targets_rel_db))

    # 2. Loudness accuracy penalty
    lufs_err = abs(ana.loudness.integrated_lufs - target.target_lufs)

    # 3. Crest factor preservation penalty
    crest = ana.loudness.crest_factor_db
    if crest < target.target_crest_min_db:
        crest_err = (target.target_crest_min_db - crest) * 2.0
    elif crest > target.target_crest_max_db:
        crest_err = (crest - target.target_crest_max_db) * 0.8
    else:
        crest_err = 0.0

    # 4. True-peak ceiling & phase correlation guardrails
    tp_pen = max(0.0, ana.loudness.true_peak_dbtp - target.ceiling_dbtp) * 20.0
    corr_pen = max(0.0, 0.25 - ana.phase_correlation) * 15.0

    return float(100.0 - 2.2 * spec_err - 3.5 * lufs_err - 1.8 * crest_err - tp_pen - corr_pen)


def run_evolutionary_tournament(
    buffer: AudioBuffer,
    genre: str = "pop",
    taste_memory: TasteMemory | None = None,
    generations: int = 3,
    population_size: int = 6,
    eval_seconds: float = 2.0,
    seed: int = 42,
) -> TournamentResult:
    """Run a deterministic evolutionary search for optimal mastering parameters on a track excerpt."""
    preset = get_preset(genre)
    target = preset.target
    tm = taste_memory or TasteMemory()
    rng = np.random.default_rng(seed)

    # Use a representative excerpt for fast evaluation
    excerpt = buffer.slice_seconds(0.0, min(buffer.duration, eval_seconds))

    def _random_genome(center: MasteringGenome | None = None, scale: float = 1.0) -> MasteringGenome:
        if center is None:
            return MasteringGenome(
                input_trim_db=float(np.clip(tm.trim_bias_db + rng.normal(0.0, 0.6), -3.0, 3.0)),
                low_shelf_db=float(np.clip(rng.normal(0.5, 1.5), -3.5, 4.0)),
                mud_cut_db=float(np.clip(tm.mud_cut_bias_db + rng.normal(0.0, 1.2), -4.0, 1.5)),
                presence_db=float(np.clip(tm.presence_bias_db + rng.normal(0.0, 1.2), -2.5, 3.5)),
                air_db=float(np.clip(tm.air_bias_db + rng.normal(0.0, 1.2), -2.5, 4.0)),
                comp_ratio=float(np.clip(rng.normal(2.2, 0.6), 1.1, 4.5)),
                sat_drive_db=float(np.clip(tm.saturation_drive_bias_db + rng.normal(0.0, 1.0), 0.5, 5.0)),
                sat_mix=float(np.clip(rng.normal(0.15, 0.08), 0.0, 0.35)),
                high_width=float(np.clip(tm.width_bias + rng.normal(0.0, 0.12), 0.85, 1.4)),
            )
        return MasteringGenome(
            input_trim_db=float(np.clip(center.input_trim_db + rng.normal(0.0, 0.3 * scale), -3.0, 3.0)),
            low_shelf_db=float(np.clip(center.low_shelf_db + rng.normal(0.0, 0.8 * scale), -3.5, 4.0)),
            mud_cut_db=float(np.clip(center.mud_cut_db + rng.normal(0.0, 0.7 * scale), -4.0, 1.5)),
            presence_db=float(np.clip(center.presence_db + rng.normal(0.0, 0.7 * scale), -2.5, 3.5)),
            air_db=float(np.clip(center.air_db + rng.normal(0.0, 0.7 * scale), -2.5, 4.0)),
            comp_ratio=float(np.clip(center.comp_ratio + rng.normal(0.0, 0.35 * scale), 1.1, 4.5)),
            sat_drive_db=float(np.clip(center.sat_drive_db + rng.normal(0.0, 0.5 * scale), 0.5, 5.0)),
            sat_mix=float(np.clip(center.sat_mix + rng.normal(0.0, 0.05 * scale), 0.0, 0.35)),
            high_width=float(np.clip(center.high_width + rng.normal(0.0, 0.07 * scale), 0.85, 1.4)),
        )

    pop = [_random_genome() for _ in range(max(2, population_size))]
    best_genome = pop[0]
    best_fitness = -1e9
    evaluated = 0

    for gen in range(max(1, generations)):
        scored: list[tuple[float, MasteringGenome]] = []
        for g in pop:
            cfg = g.to_chain_config(genre, target)
            out_buf, _ = MasteringChain(cfg).process(excerpt, include_full_analysis=False)
            ana = analyze_audio(out_buf)
            fit = _score_analysis_fitness(ana, target)
            evaluated += 1
            scored.append((fit, g))
            if fit > best_fitness:
                best_fitness = fit
                best_genome = g

        scored.sort(key=lambda item: item[0], reverse=True)
        elites = [g for _, g in scored[: max(1, len(scored) // 2)]]
        scale = 0.7 ** (gen + 1)
        next_pop = [elites[0]]
        while len(next_pop) < len(pop):
            parent = elites[int(rng.integers(0, len(elites)))]
            next_pop.append(_random_genome(center=parent, scale=scale))
        pop = next_pop

    updated_tm = tm.update_from_winner(
        trim_db=best_genome.input_trim_db,
        mud_cut_db=best_genome.mud_cut_db,
        presence_db=best_genome.presence_db,
        air_db=best_genome.air_db,
        sat_drive_db=best_genome.sat_drive_db,
        width=best_genome.high_width,
    )

    return TournamentResult(
        genre=genre,
        winner_genome=best_genome,
        winner_config=best_genome.to_chain_config(genre, target),
        winner_fitness=best_fitness,
        generations_run=max(1, generations),
        candidates_evaluated=evaluated,
        updated_taste_memory=updated_tm,
    )


# --- Multitrack Mixing Assistant ---

@dataclass
class TrackMixSuggestion:
    """Actionable per-track balance, pan, HPF, and anti-masking EQ recommendation."""

    track_name: str
    measured_lufs: float
    dominant_band: str
    suggested_gain_db: float
    suggested_pan: float
    suggested_hpf_hz: float | None
    eq_notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class MixAssistantReport:
    """Multitrack mixing analysis detecting frequency masking and balance issues."""

    genre: str
    track_suggestions: list[TrackMixSuggestion]
    masking_warnings: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {
            "genre": self.genre,
            "track_suggestions": [s.to_dict() for s in self.track_suggestions],
            "masking_warnings": list(self.masking_warnings),
        }

    def summary(self) -> str:
        lines = [f"=== Multitrack Mixing Assistant ({self.genre}) ==="]
        for s in self.track_suggestions:
            hpf_txt = f"HPF {s.suggested_hpf_hz:.0f} Hz" if s.suggested_hpf_hz else "Full-range"
            lines.append(
                f"  - {s.track_name:<18s} | {s.measured_lufs:6.1f} LUFS | dom={s.dominant_band:<9s} | "
                f"Gain {s.suggested_gain_db:+5.1f} dB | Pan {s.suggested_pan:+.2f} | {hpf_txt}"
            )
            for note in s.eq_notes:
                lines.append(f"      * {note}")
        if self.masking_warnings:
            lines.append("")
            lines.append("Frequency Masking Alerts:")
            for w in self.masking_warnings:
                lines.append(f"  ! {w}")
        return "\n".join(lines)


def suggest_multitrack_mix(
    tracks: dict[str, AudioBuffer],
    genre: str = "pop",
) -> MixAssistantReport:
    """Analyze a dictionary of named multitrack stems and suggest fader, pan, HPF, and anti-masking EQ."""
    if not tracks:
        return MixAssistantReport(genre=genre, track_suggestions=[], masking_warnings=[])

    analyses: dict[str, AudioAnalysis] = {name: analyze_audio(buf) for name, buf in tracks.items()}
    valid_lufs = [a.loudness.integrated_lufs for a in analyses.values() if a.loudness.integrated_lufs > -69.0]
    anchor_lufs = float(np.median(valid_lufs)) if valid_lufs else -18.0

    # Group tracks by dominant spectral region to detect clashes and spread stereo panning
    band_owners: dict[str, list[str]] = {}
    suggestions: list[TrackMixSuggestion] = []
    pan_side = -1.0

    for name, ana in analyses.items():
        dom_band = max(ana.bands, key=lambda b: b.energy_db).name
        band_owners.setdefault(dom_band, []).append(name)

        lower_name = name.lower()
        is_bass_role = dom_band in ("sub", "bass") or any(k in lower_name for k in ("kick", "bass", "sub", "808"))
        is_center_role = is_bass_role or any(k in lower_name for k in ("vocal", "vox", "lead", "snare"))

        # Suggest relative gain trim toward cohesive -18 LUFS stem headroom
        lufs = ana.loudness.integrated_lufs
        if lufs > -69.0:
            target_stem = -16.0 if is_center_role else -19.0
            gain_trim = float(np.clip(target_stem - lufs, -12.0, 12.0))
        else:
            gain_trim = 0.0

        # Suggest HPF on non-bass tracks to clean up low-end mud
        hpf_hz: float | None = None
        eq_notes: list[str] = []
        if not is_bass_role:
            hpf_hz = 100.0 if dom_band in ("low_mid", "mid") else 160.0
            eq_notes.append(f"High-pass at {hpf_hz:.0f} Hz to keep sub/bass pocket clean.")

        # Suggest stereo pan placement
        if is_center_role:
            pan = 0.0
        else:
            pan = round(pan_side * 0.45, 2)
            pan_side = -pan_side

        if ana.band_map()["low_mid"].relative_db > 4.0:
            eq_notes.append("Cut 250-400 Hz by -2.0 dB to reduce boxy low-mid buildup.")

        suggestions.append(
            TrackMixSuggestion(
                track_name=name,
                measured_lufs=round(lufs, 2),
                dominant_band=dom_band,
                suggested_gain_db=round(gain_trim, 1),
                suggested_pan=pan,
                suggested_hpf_hz=hpf_hz,
                eq_notes=eq_notes,
            )
        )

    # Detect frequency masking when multiple tracks dominate the same band
    masking_warnings: list[str] = []
    for band_name, owners in band_owners.items():
        if len(owners) >= 2:
            joined = ", ".join(owners)
            masking_warnings.append(
                f"Tracks [{joined}] all dominate the '{band_name}' band — consider complementary EQ cuts or stereo panning."
            )

    return MixAssistantReport(
        genre=genre,
        track_suggestions=suggestions,
        masking_warnings=masking_warnings,
    )
