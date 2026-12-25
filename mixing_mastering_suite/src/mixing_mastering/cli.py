"""Command-line interface for the mixing & mastering suite."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

from . import __version__
from .analysis import analyze_audio
from .batch import BatchMasteringConfig, batch_master_directory
from .evolution import TasteMemory, run_evolutionary_tournament, suggest_multitrack_mix
from .mixer import MixSession, MixerEngine, MixTrack
from .plots import generate_mastering_dashboard, plot_goniometer, plot_loudness_timeline, plot_spectrum_comparison
from .assistant import suggest_mastering
from .chain import MasteringChain, MasteringChainConfig
from .io import load_audio, save_audio
from .metering import measure_loudness
from .presets import get_preset, list_presets, load_preset, save_preset
from .reference import ReferenceMatchConfig, match_reference
from .types import AudioError


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mixing-mastering",
        description="Professional Python Audio Mixing & Mastering Suite (pure NumPy/SciPy DSP)",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    # master
    p_master = sub.add_parser("master", help="Master an audio file using a preset, config, or AI assistant")
    p_master.add_argument("input", type=str, help="Input audio file path (WAV, FLAC, AIFF, etc.)")
    p_master.add_argument("output", type=str, help="Output audio file path")
    p_master.add_argument("--preset", type=str, default="streaming_neutral", help="Built-in genre preset name")
    p_master.add_argument("--config", type=str, default=None, help="Path to custom MasteringChainConfig JSON")
    p_master.add_argument("--auto-assist", action="store_true", help="Synthesize chain settings via AI assistant for --preset genre")
    p_master.add_argument("--target-lufs", type=float, default=None, help="Override target integrated LUFS")
    p_master.add_argument("--ceiling", type=float, default=None, help="Override true-peak limiter ceiling (dBTP)")
    p_master.add_argument("--linear-phase", action="store_true", help="Force linear-phase FIR EQ mode")
    p_master.add_argument("--sample-rate", type=int, default=None, help="Optional target output sample rate (Hz)")
    p_master.add_argument("--bit-depth", type=int, choices=[16, 24, 32], default=24, help="Output bit depth")
    p_master.add_argument("--dither", type=str, choices=["none", "tpdf", "tpdf_shaped", "lipshitz_5th", "wannamaker_9th", "shibata_high"], default="tpdf", help="Dither mode")
    p_master.add_argument("--report-json", type=str, default=None, help="Optional path to save mastering report JSON")

    # analyze
    p_analyze = sub.add_parser("analyze", help="Run full spectral, dynamic, stereo, and technical analysis")
    p_analyze.add_argument("input", type=str, help="Input audio file path")
    p_analyze.add_argument("--json", action="store_true", dest="as_json", help="Print machine-readable JSON")

    # meter
    p_meter = sub.add_parser("meter", help="Measure ITU-R BS.1770-4 / EBU R128 loudness and true peak")
    p_meter.add_argument("input", type=str, help="Input audio file path")
    p_meter.add_argument("--json", action="store_true", dest="as_json", help="Print machine-readable JSON")

    # match
    p_match = sub.add_parser("match", help="Match a track's tonal balance, stereo width, and loudness to a reference")
    p_match.add_argument("target", type=str, help="Target mix file path")
    p_match.add_argument("reference", type=str, help="Reference track file path")
    p_match.add_argument("output", type=str, help="Output matched audio file path")
    p_match.add_argument("--eq-strength", type=float, default=0.75, help="Spectral EQ match strength [0.0 - 1.0]")
    p_match.add_argument("--width-strength", type=float, default=0.6, help="Stereo width match strength [0.0 - 1.0]")
    p_match.add_argument("--ceiling", type=float, default=-1.0, help="Limiter ceiling in dBTP")
    p_match.add_argument("--no-loudness", action="store_true", help="Disable loudness matching")
    p_match.add_argument("--no-width", action="store_true", help="Disable stereo width matching")
    p_match.add_argument("--phase-mode", type=str, choices=["linear", "minimum"], default="linear", help="Matching FIR phase mode")
    p_match.add_argument("--bit-depth", type=int, choices=[16, 24, 32], default=24, help="Output bit depth")
    p_match.add_argument("--report-json", type=str, default=None, help="Optional path to save match report JSON")

    # suggest
    p_suggest = sub.add_parser("suggest", help="Generate AI-assisted mastering suggestions against a genre target")
    p_suggest.add_argument("input", type=str, help="Input audio file path")
    p_suggest.add_argument("--genre", type=str, default="streaming_neutral", help="Target genre profile")
    p_suggest.add_argument("--export-config", type=str, default=None, help="Save suggested chain config JSON to path")
    p_suggest.add_argument("--json", action="store_true", dest="as_json", help="Print machine-readable JSON")

    # presets
    p_presets = sub.add_parser("presets", help="List, inspect, or export built-in genre mastering presets")
    presets_sub = p_presets.add_subparsers(dest="presets_action", required=True)
    presets_sub.add_parser("list", help="List available built-in presets")
    p_show = presets_sub.add_parser("show", help="Show details of a preset")
    p_show.add_argument("name", type=str, help="Preset name or path to preset JSON")
    p_export = presets_sub.add_parser("export", help="Export a built-in preset to a JSON file")
    p_export.add_argument("name", type=str, help="Preset name")
    p_export.add_argument("output", type=str, help="Destination JSON file path")

    # batch
    p_batch = sub.add_parser("batch", help="Batch/album master an entire directory of audio files")
    p_batch.add_argument("input_dir", type=str, help="Input directory containing audio files")
    p_batch.add_argument("output_dir", type=str, help="Output directory for mastered files & summaries")
    p_batch.add_argument("--preset", type=str, default="streaming_neutral", help="Built-in genre preset")
    p_batch.add_argument("--album-mode", type=str, choices=["independent", "album_peak_lufs", "album_average_lufs"], default="independent")
    p_batch.add_argument("--target-lufs", type=float, default=None, help="Override target LUFS")
    p_batch.add_argument("--ceiling", type=float, default=None, help="Override ceiling dBTP")
    p_batch.add_argument("--workers", type=int, default=1, help="Parallel worker processes")
    p_batch.add_argument("--dither", type=str, choices=["none", "tpdf", "tpdf_shaped", "lipshitz_5th", "wannamaker_9th", "shibata_high"], default="tpdf")
    p_batch.add_argument("--recursive", action="store_true", help="Recurse into subdirectories")

    # mix
    p_mix = sub.add_parser("mix", help="Render a multitrack MixSession JSON or folder of stems")
    p_mix.add_argument("source", type=str, help="Path to MixSession .json file or directory of stem WAVs")
    p_mix.add_argument("output", type=str, help="Output master WAV file path")
    p_mix.add_argument("--stems-dir", type=str, default=None, help="Optional directory to export rendered stems")
    p_mix.add_argument("--master-preset", type=str, default=None, help="Optional mastering preset on master bus")
    p_mix.add_argument("--suggest-only", action="store_true", help="Run multitrack mixing assistant instead of rendering")
    p_mix.add_argument("--genre", type=str, default="pop", help="Genre for mixing assistant")

    # evolve
    p_evolve = sub.add_parser("evolve", help="Run evolutionary preset search with persistent TasteMemory")
    p_evolve.add_argument("input", type=str, help="Input audio file path")
    p_evolve.add_argument("--genre", type=str, default="pop", help="Target genre profile")
    p_evolve.add_argument("--generations", type=int, default=3, help="Tournament generations")
    p_evolve.add_argument("--population", type=int, default=6, help="Population size per generation")
    p_evolve.add_argument("--taste-memory", type=str, default=None, help="Path to TasteMemory JSON (loaded & updated)")
    p_evolve.add_argument("--export-config", type=str, default=None, help="Save winning MasteringChainConfig JSON")

    # plot
    p_plot = sub.add_parser("plot", help="Generate PNG visual analysis plots (spectrum, loudness, goniometer)")
    p_plot.add_argument("input", type=str, help="Input audio file path")
    p_plot.add_argument("output", type=str, help="Output PNG file path")
    p_plot.add_argument("--kind", type=str, choices=["loudness", "goniometer", "spectrum_compare"], default="loudness")
    p_plot.add_argument("--compare", type=str, default=None, help="Second audio file for spectrum_compare")

    # gui
    sub.add_parser("gui", help="Launch optional Tkinter desktop GUI (requires display)")

    return parser


def _cmd_master(args: argparse.Namespace) -> int:
    buf = load_audio(args.input, target_sample_rate=args.sample_rate)

    if args.config:
        cfg = MasteringChainConfig.load_json(args.config)
    elif args.auto_assist:
        report_assist = suggest_mastering(buf, genre=args.preset)
        cfg = report_assist.suggested_config
        print(report_assist.summary())
        print()
    else:
        cfg = get_preset(args.preset).config

    if args.target_lufs is not None:
        cfg.target_lufs = args.target_lufs
    if args.ceiling is not None:
        cfg.limiter.ceiling_db = args.ceiling
    if args.linear_phase:
        cfg.eq.linear_phase = True
    cfg.bit_depth = args.bit_depth
    cfg.dither = args.dither

    chain = MasteringChain(cfg)
    mastered, report = chain.process(buf, include_full_analysis=bool(args.report_json))
    save_audio(mastered, args.output, bit_depth=cfg.bit_depth, dither=cfg.dither)

    print(report.summary())
    print(f"\nSaved mastered audio to: {args.output}")

    if args.report_json:
        out_p = Path(args.report_json)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report.to_dict(), indent=2), encoding="utf-8")
        print(f"Saved report JSON to: {out_p}")
    return 0


def _cmd_analyze(args: argparse.Namespace) -> int:
    buf = load_audio(args.input)
    analysis = analyze_audio(buf)
    if args.as_json:
        print(json.dumps(analysis.to_dict(), indent=2))
    else:
        print(analysis.summary())
    return 0


def _cmd_meter(args: argparse.Namespace) -> int:
    buf = load_audio(args.input)
    report = measure_loudness(buf)
    if args.as_json:
        print(json.dumps(report.to_dict(), indent=2))
    else:
        print(report.summary())
    return 0


def _cmd_match(args: argparse.Namespace) -> int:
    target = load_audio(args.target)
    reference = load_audio(args.reference)
    cfg = ReferenceMatchConfig(
        eq_strength=args.eq_strength,
        width_strength=args.width_strength,
        ceiling_dbtp=args.ceiling,
        match_loudness=not args.no_loudness,
        match_stereo_width=not args.no_width,
        phase_mode=args.phase_mode,
    )
    matched, result = match_reference(target, reference, cfg)
    save_audio(matched, args.output, bit_depth=args.bit_depth)
    print(result.summary())
    print(f"\nSaved reference-matched audio to: {args.output}")
    if args.report_json:
        p = Path(args.report_json)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(result.to_dict(), indent=2), encoding="utf-8")
    return 0


def _cmd_suggest(args: argparse.Namespace) -> int:
    buf = load_audio(args.input)
    report = suggest_mastering(buf, genre=args.genre)
    if args.export_config:
        report.suggested_config.save_json(args.export_config)
    if args.as_json:
        print(json.dumps(report.to_dict(), indent=2))
    else:
        print(report.summary())
        if args.export_config:
            print(f"\nExported suggested config JSON to: {args.export_config}")
    return 0


def _cmd_presets(args: argparse.Namespace) -> int:
    if args.presets_action == "list":
        for name in list_presets():
            p = get_preset(name)
            print(f"{name:<18s} | {p.target.target_lufs:6.1f} LUFS | {p.description}")
        return 0
    if args.presets_action == "show":
        candidate = Path(args.name)
        preset = load_preset(candidate) if candidate.exists() else get_preset(args.name)
        print(json.dumps(preset.to_dict(), indent=2))
        return 0
    if args.presets_action == "export":
        preset = get_preset(args.name)
        save_preset(preset, args.output)
        print(f"Exported preset '{preset.name}' to {args.output}")
        return 0
    return 1


def _cmd_batch(args: argparse.Namespace) -> int:
    chain_cfg = get_preset(args.preset).config
    if args.target_lufs is not None:
        chain_cfg.target_lufs = args.target_lufs
    if args.ceiling is not None:
        chain_cfg.limiter.ceiling_db = args.ceiling
    chain_cfg.dither = args.dither

    bcfg = BatchMasteringConfig(
        chain_config=chain_cfg,
        album_mode=args.album_mode,
        workers=args.workers,
        recursive=args.recursive,
    )
    report = batch_master_directory(args.input_dir, args.output_dir, bcfg)
    print(report.summary())
    return 0 if report.failed == 0 else 4


def _cmd_mix(args: argparse.Namespace) -> int:
    src = Path(args.source)
    if src.is_dir():
        stems = sorted(p for p in src.iterdir() if p.is_file() and p.suffix.lower() in (".wav", ".flac", ".aiff"))
        if not stems:
            raise AudioError(f"No stem files found in '{src}'")
        if args.suggest_only:
            loaded = {p.stem: load_audio(p) for p in stems}
            rep = suggest_multitrack_mix(loaded, genre=args.genre)
            print(rep.summary())
            return 0
        tracks = [MixTrack(name=p.stem, audio_path=str(p)) for p in stems]
        session = MixSession(name=src.name, tracks=tracks)
    else:
        session = MixSession.load_json(src)
        if args.suggest_only:
            loaded = {t.name: load_audio(t.audio_path) for t in session.tracks if t.audio_path}
            rep = suggest_multitrack_mix(loaded, genre=args.genre)
            print(rep.summary())
            return 0

    if args.master_preset:
        session.master_chain = get_preset(args.master_preset).config

    engine = MixerEngine(session)
    res = engine.render()
    save_audio(res.master, args.output, bit_depth=24, dither="tpdf")
    print(res.summary())
    print(f"\nSaved mixed master to: {args.output}")
    if args.stems_dir:
        written = engine.export_stems(res, args.stems_dir)
        print(f"Exported {len(written)} stem files to: {args.stems_dir}")
    return 0


def _cmd_evolve(args: argparse.Namespace) -> int:
    buf = load_audio(args.input)
    tm = TasteMemory.load_json(args.taste_memory) if args.taste_memory else TasteMemory()
    res = run_evolutionary_tournament(
        buf,
        genre=args.genre,
        taste_memory=tm,
        generations=args.generations,
        population_size=args.population,
    )
    print(res.summary())
    if args.taste_memory:
        res.updated_taste_memory.save_json(args.taste_memory)
        print(f"Updated TasteMemory saved to: {args.taste_memory}")
    if args.export_config:
        res.winner_config.save_json(args.export_config)
        print(f"Exported winning config to: {args.export_config}")
    return 0


def _cmd_plot(args: argparse.Namespace) -> int:
    buf = load_audio(args.input)
    if args.kind == "loudness":
        plot_loudness_timeline(buf, args.output)
    elif args.kind == "goniometer":
        plot_goniometer(buf, args.output)
    else:
        if not args.compare:
            raise AudioError("--compare <second_file> is required for spectrum_compare")
        other = load_audio(args.compare)
        plot_spectrum_comparison(buf, other, args.output)
    print(f"Saved plot to: {args.output}")
    return 0


def _cmd_gui() -> int:
    from .gui import launch_gui

    launch_gui()
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point returning an integer exit code."""
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "master":
            return _cmd_master(args)
        if args.command == "analyze":
            return _cmd_analyze(args)
        if args.command == "meter":
            return _cmd_meter(args)
        if args.command == "match":
            return _cmd_match(args)
        if args.command == "suggest":
            return _cmd_suggest(args)
        if args.command == "presets":
            return _cmd_presets(args)
        if args.command == "batch":
            return _cmd_batch(args)
        if args.command == "mix":
            return _cmd_mix(args)
        if args.command == "evolve":
            return _cmd_evolve(args)
        if args.command == "plot":
            return _cmd_plot(args)
        if args.command == "gui":
            return _cmd_gui()
        parser.print_help()
        return 1
    except AudioError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2
    except RuntimeError as exc:
        print(f"RuntimeError: {exc}", file=sys.stderr)
        return 3
