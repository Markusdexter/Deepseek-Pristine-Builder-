"""Tests for high-order psychoacoustic dither, batch/album mastering, matplotlib plots,
evolutionary TasteMemory search, multitrack mix assistant, new genre presets, and minimum-phase matching."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
import pytest

from mixing_mastering.batch import BatchMasteringConfig, batch_master_directory
from mixing_mastering.chain import MasteringChain
from mixing_mastering.cli import main as cli_main
from mixing_mastering.dither import DitherShape, apply_dither, noise_transfer_function_db
from mixing_mastering.eq import EQBand, ParametricEQ, ParametricEQConfig
from mixing_mastering.evolution import TasteMemory, run_evolutionary_tournament, suggest_multitrack_mix
from mixing_mastering.filters import FilterType
from mixing_mastering.io import save_audio
from mixing_mastering.plots import (
    HAS_MATPLOTLIB,
    generate_mastering_dashboard,
    plot_eq_curve,
    plot_goniometer,
    plot_loudness_timeline,
    plot_spectrum_comparison,
)
from mixing_mastering.presets import get_preset, list_presets
from mixing_mastering.reference import ReferenceMatchConfig, design_minimum_phase_fir, match_reference
from mixing_mastering.types import AudioBuffer


def _mix_buf(sr: int = 48000, dur_s: float = 1.5, level: float = 0.15) -> AudioBuffer:
    t = np.arange(int(round(dur_s * sr)), dtype=np.float64) / sr
    rng = np.random.default_rng(7)
    l = level * (0.5 * np.sin(2 * np.pi * 80 * t) + 0.3 * np.sin(2 * np.pi * 440 * t) + 0.1 * rng.normal(0, 1, size=len(t)))
    r = level * (0.5 * np.sin(2 * np.pi * 80 * t) + 0.3 * np.sin(2 * np.pi * 442 * t + 0.3) + 0.1 * rng.normal(0, 1, size=len(t)))
    return AudioBuffer(samples=np.vstack([l, r]), sample_rate=sr)


@pytest.mark.parametrize(
    "shape",
    [DitherShape.TPDF, DitherShape.FIRST_ORDER, DitherShape.LIPSHITZ_5TH, DitherShape.WANNAMAKER_9TH, DitherShape.SHIBATA_HIGH],
)
def test_psychoacoustic_dither_shapes_and_hf_tilt(shape: DitherShape) -> None:
    sr = 44100
    t = np.arange(sr // 2, dtype=np.float64) / sr
    x = 0.25 * np.sin(2.0 * np.pi * 997.0 * t)[np.newaxis, :]
    q = apply_dither(x, bit_depth=16, shape=shape, seed=42)
    assert q.shape == x.shape
    assert np.all(np.isfinite(q))
    assert np.max(np.abs(q)) <= 1.0

    # Verify shaped curves push quantization noise energy into high frequencies (>12 kHz) vs midband (1-4 kHz)
    if shape in (DitherShape.LIPSHITZ_5TH, DitherShape.WANNAMAKER_9TH, DitherShape.SHIBATA_HIGH):
        freqs, ntf_db = noise_transfer_function_db(shape, sample_rate=sr)
        mid_ntf = float(np.mean(ntf_db[(freqs >= 1000.0) & (freqs <= 4000.0)]))
        hi_ntf = float(np.mean(ntf_db[freqs >= 14000.0]))
        assert hi_ntf > mid_ntf + 8.0, f"{shape} should suppress midband noise vs >14kHz ({mid_ntf:.1f} vs {hi_ntf:.1f})"


def test_new_genre_presets_exist_and_run() -> None:
    names = list_presets()
    for g in ("metal", "rnb", "country", "ambient", "dnb", "acoustic"):
        assert g in names
        preset = get_preset(g)
        assert preset.target.genre == g
    assert len(names) >= 15


def test_minimum_phase_reference_matching() -> None:
    sr = 48000
    freqs = np.geomspace(30.0, 18000.0, 64)
    delta = np.linspace(-3.0, 3.0, 64)
    ir = design_minimum_phase_fir(freqs, delta, sr, num_taps=513)
    # Minimum-phase impulse concentrates energy near t=0 (causal), not at midpoint
    early_energy = float(np.sum(ir[:64] ** 2))
    total_energy = float(np.sum(ir ** 2))
    assert early_energy / max(total_energy, 1e-12) > 0.85

    target = _mix_buf(sr=sr, dur_s=1.2, level=0.08)
    ref = _mix_buf(sr=sr, dur_s=1.2, level=0.22)
    matched, res = match_reference(target, ref, ReferenceMatchConfig(phase_mode="minimum", fir_taps=513))
    assert matched.num_samples == target.num_samples
    assert res.target_after.true_peak_dbtp <= -0.95


def test_batch_album_mastering_preserves_relative_loudness(tmp_path: Path) -> None:
    in_dir = tmp_path / "album_in"
    out_dir = tmp_path / "album_out"
    in_dir.mkdir()

    # Track 1 is ~6 dB quieter than Track 2 (e.g. ballad vs banger)
    save_audio(_mix_buf(dur_s=1.2, level=0.08), in_dir / "01_ballad.wav", bit_depth=24, dither="none")
    save_audio(_mix_buf(dur_s=1.2, level=0.16), in_dir / "02_single.wav", bit_depth=24, dither="none")

    cfg = get_preset("streaming_neutral").config
    cfg.target_lufs = -14.0
    bcfg = BatchMasteringConfig(chain_config=cfg, album_mode="album_peak_lufs", workers=1)
    report = batch_master_directory(in_dir, out_dir, bcfg)

    assert report.succeeded == 2 and report.failed == 0
    assert (out_dir / "batch_summary.json").exists()
    assert (out_dir / "batch_summary.csv").exists()

    # Verify relative loudness difference (~6 dB) is preserved!
    ballad, single = report.tracks[0], report.tracks[1]
    assert single.output_lufs > ballad.output_lufs + 4.0
    assert abs(single.output_lufs - (-14.0)) < 1.2

    with (out_dir / "batch_summary.csv").open("r", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
        assert len(rows) == 2


def test_matplotlib_visual_reports(tmp_path: Path) -> None:
    if not HAS_MATPLOTLIB:
        pytest.skip("matplotlib not installed")

    before = _mix_buf(dur_s=1.5, level=0.10)
    after, report = MasteringChain(get_preset("pop").config).process(before)

    p1 = plot_spectrum_comparison(before, after, tmp_path / "spec.png")
    p2 = plot_loudness_timeline(after, tmp_path / "lufs.png", target_lufs=-11.0)
    p3 = plot_goniometer(after, tmp_path / "gonio.png")
    p4 = plot_eq_curve(ParametricEQ(ParametricEQConfig(bands=[EQBand(1000.0, 3.0)])), 48000, tmp_path / "eq.png")
    p5 = generate_mastering_dashboard(before, after, report, tmp_path / "dash.png")

    for p in (p1, p2, p3, p4, p5):
        assert p.exists() and p.stat().st_size > 2000


def test_evolutionary_tournament_and_taste_memory(tmp_path: Path) -> None:
    buf = _mix_buf(dur_s=1.2, level=0.12)
    tm_path = tmp_path / "taste.json"
    tm = TasteMemory()
    res = run_evolutionary_tournament(buf, genre="pop", taste_memory=tm, generations=2, population_size=4, eval_seconds=1.0, seed=7)
    assert res.candidates_evaluated == 8
    assert res.updated_taste_memory.runs_trained == 1
    assert "Evolutionary Mastering Tournament" in res.summary()

    res.updated_taste_memory.save_json(tm_path)
    loaded_tm = TasteMemory.load_json(tm_path)
    assert loaded_tm.runs_trained == 1


def test_multitrack_mixing_assistant_detects_masking() -> None:
    sr = 48000
    t = np.arange(sr, dtype=np.float64) / sr
    tracks = {
        "kick": AudioBuffer(samples=np.tile(0.25 * np.sin(2 * np.pi * 55 * t), (2, 1)), sample_rate=sr),
        "bass": AudioBuffer(samples=np.tile(0.22 * np.sin(2 * np.pi * 50 * t), (2, 1)), sample_rate=sr),
        "guitar": AudioBuffer(samples=np.tile(0.15 * np.sin(2 * np.pi * 1200 * t), (2, 1)), sample_rate=sr),
        "lead_vocal": AudioBuffer(samples=np.tile(0.18 * np.sin(2 * np.pi * 1500 * t), (2, 1)), sample_rate=sr),
    }
    rep = suggest_multitrack_mix(tracks, genre="rock")
    assert len(rep.track_suggestions) == 4
    assert len(rep.masking_warnings) >= 1
    assert "Multitrack Mixing Assistant" in rep.summary()


def test_new_cli_subcommands_batch_mix_evolve_plot(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    stems_dir = tmp_path / "stems"
    stems_dir.mkdir()
    save_audio(_mix_buf(dur_s=1.0, level=0.10), stems_dir / "kick.wav", bit_depth=24, dither="none")
    save_audio(_mix_buf(dur_s=1.0, level=0.14), stems_dir / "synth.wav", bit_depth=24, dither="none")

    # mix --suggest-only
    assert cli_main(["mix", str(stems_dir), str(tmp_path / "unused.wav"), "--suggest-only"]) == 0
    assert "Multitrack Mixing Assistant" in capsys.readouterr().out

    # mix render
    mixed_wav = tmp_path / "mixed.wav"
    assert cli_main(["mix", str(stems_dir), str(mixed_wav), "--master-preset", "streaming_neutral"]) == 0
    assert mixed_wav.exists()
    capsys.readouterr()

    # batch
    batch_out = tmp_path / "batch_out"
    assert cli_main(["batch", str(stems_dir), str(batch_out), "--preset", "pop", "--album-mode", "album_peak_lufs"]) == 0
    assert (batch_out / "batch_summary.csv").exists()
    capsys.readouterr()

    # evolve
    tm_json = tmp_path / "tm.json"
    cfg_json = tmp_path / "winner.json"
    assert cli_main(["evolve", str(mixed_wav), "--generations", "2", "--population", "3", "--taste-memory", str(tm_json), "--export-config", str(cfg_json)]) == 0
    assert tm_json.exists() and cfg_json.exists()
    capsys.readouterr()

    # plot
    if HAS_MATPLOTLIB:
        png_path = tmp_path / "lufs.png"
        assert cli_main(["plot", str(mixed_wav), str(png_path), "--kind", "loudness"]) == 0
        assert png_path.exists()
