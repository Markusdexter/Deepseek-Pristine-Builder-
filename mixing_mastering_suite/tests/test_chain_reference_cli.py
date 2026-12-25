"""Tests for presets, AI-assisted suggestions, reference matching, mastering chain, and CLI."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from mixing_mastering.assistant import suggest_mastering
from mixing_mastering.chain import MasteringChain, MasteringChainConfig
from mixing_mastering.cli import main as cli_main
from mixing_mastering.filters import FilterType, apply_sos, design_biquad
from mixing_mastering.gui import is_gui_available
from mixing_mastering.io import load_audio, save_audio
from mixing_mastering.metering import measure_loudness
from mixing_mastering.presets import get_preset, list_presets, load_preset, save_preset
from mixing_mastering.reference import ReferenceMatchConfig, match_reference
from mixing_mastering.types import AudioBuffer


def _make_musical_test_buffer(sr: int = 48000, duration_s: float = 2.0, level: float = 0.12) -> AudioBuffer:
    """Synthesize a rich multi-harmonic stereo test mix with bass, mids, highs, and slight stereo spread."""
    rng = np.random.default_rng(99)
    n = int(round(duration_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    bass = 0.5 * np.sin(2.0 * np.pi * 65.0 * t) + 0.3 * np.sin(2.0 * np.pi * 130.0 * t)
    mids_l = 0.25 * np.sin(2.0 * np.pi * 440.0 * t) + 0.18 * np.sin(2.0 * np.pi * 880.0 * t)
    mids_r = 0.25 * np.sin(2.0 * np.pi * 442.0 * t + 0.4) + 0.18 * np.sin(2.0 * np.pi * 884.0 * t)
    highs = 0.12 * np.sin(2.0 * np.pi * 5000.0 * t) + 0.06 * rng.normal(0.0, 1.0, size=n)

    # Gentle amplitude envelope so the track has realistic dynamics
    env = 0.65 + 0.35 * np.sin(2.0 * np.pi * 1.5 * t)
    left = level * env * (bass + mids_l + highs)
    right = level * env * (bass + mids_r + highs * 0.9)
    return AudioBuffer(samples=np.vstack([left, right]), sample_rate=sr)


def test_all_builtin_presets_load_and_roundtrip(tmp_path: Path) -> None:
    names = list_presets()
    assert len(names) >= 8
    for name in names:
        preset = get_preset(name)
        assert preset.name == name
        out_json = tmp_path / f"{name}.json"
        save_preset(preset, out_json)
        reloaded = load_preset(out_json)
        assert reloaded.name == preset.name
        assert reloaded.target.target_lufs == preset.target.target_lufs


def test_mastering_chain_reaches_target_lufs_and_ceiling() -> None:
    buf = _make_musical_test_buffer(duration_s=2.0, level=0.18)
    cfg = get_preset("pop").config
    cfg.target_lufs = -12.0
    cfg.limiter.ceiling_db = -1.0

    chain = MasteringChain(cfg)
    mastered, report = chain.process(buf, include_full_analysis=True)
    assert report.output_loudness.true_peak_dbtp <= -0.95
    assert abs(report.output_loudness.integrated_lufs - (-12.0)) < 1.2
    assert len(report.stages) >= 4
    assert "Mastering Report" in report.summary()
    assert mastered.num_samples == buf.num_samples


def test_assistant_suggestions_and_runnable_config() -> None:
    buf = _make_musical_test_buffer(duration_s=1.5, level=0.04)
    assist = suggest_mastering(buf, genre="edm")
    assert len(assist.suggestions) >= 1
    assert "AI-Assisted Mastering Suggestions" in assist.summary()

    # Synthesized config must run cleanly through MasteringChain
    mastered, report = MasteringChain(assist.suggested_config).process(buf)
    assert report.output_loudness.true_peak_dbtp <= assist.suggested_config.limiter.ceiling_db + 0.05
    assert mastered.num_samples == buf.num_samples


def test_reference_matching_moves_loudness_and_tone() -> None:
    sr = 48000
    base = _make_musical_test_buffer(sr=sr, duration_s=2.0, level=0.10)
    # Dark quiet target vs bright loud reference
    dark_target = AudioBuffer(
        samples=apply_sos(base.samples * 0.4, design_biquad(FilterType.LOWPASS, 1800.0, sr)),
        sample_rate=sr,
    )
    bright_ref = AudioBuffer(
        samples=apply_sos(base.samples * 1.4, design_biquad(FilterType.HIGHSHELF, 3000.0, sr, gain_db=5.0)),
        sample_rate=sr,
    )
    matched, result = match_reference(dark_target, bright_ref, ReferenceMatchConfig(ceiling_dbtp=-1.0))
    assert abs(result.target_after.integrated_lufs - result.reference_loudness.integrated_lufs) < 1.5
    assert result.target_after.true_peak_dbtp <= -0.95
    assert matched.num_samples == dark_target.num_samples


def test_cli_end_to_end(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    src_wav = tmp_path / "mix.wav"
    ref_wav = tmp_path / "ref.wav"
    out_wav = tmp_path / "master.wav"
    matched_wav = tmp_path / "matched.wav"
    report_json = tmp_path / "report.json"
    cfg_json = tmp_path / "suggested.json"

    save_audio(_make_musical_test_buffer(duration_s=1.5, level=0.07), src_wav, bit_depth=24, dither="none")
    save_audio(_make_musical_test_buffer(duration_s=1.5, level=0.16), ref_wav, bit_depth=24, dither="none")

    assert cli_main(["presets", "list"]) == 0
    assert "pop" in capsys.readouterr().out

    assert cli_main(["presets", "show", "rock"]) == 0
    assert '"name": "rock"' in capsys.readouterr().out

    assert cli_main(["meter", str(src_wav), "--json"]) == 0
    meter_data = json.loads(capsys.readouterr().out)
    assert "integrated_lufs" in meter_data

    assert cli_main(["analyze", str(src_wav)]) == 0
    assert "Spectral Balance" in capsys.readouterr().out

    assert cli_main(["suggest", str(src_wav), "--genre", "pop", "--export-config", str(cfg_json)]) == 0
    assert cfg_json.exists()
    capsys.readouterr()

    assert cli_main([
        "master",
        str(src_wav),
        str(out_wav),
        "--preset",
        "pop",
        "--target-lufs",
        "-13.0",
        "--ceiling",
        "-1.0",
        "--report-json",
        str(report_json),
    ]) == 0
    assert out_wav.exists()
    assert report_json.exists()
    out_buf = load_audio(out_wav)
    out_rep = measure_loudness(out_buf)
    assert out_rep.true_peak_dbtp <= -0.95
    capsys.readouterr()

    assert cli_main(["match", str(src_wav), str(ref_wav), str(matched_wav)]) == 0
    assert matched_wav.exists()
    capsys.readouterr()

    # GUI availability check fails gracefully in headless environment
    ok, reason = is_gui_available()
    if not ok:
        assert cli_main(["gui"]) == 3
        assert "Cannot launch GUI" in capsys.readouterr().err
