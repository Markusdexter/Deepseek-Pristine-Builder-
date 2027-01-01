"""Album & batch mastering engine with multiprocessing, album loudness preservation, and CSV/JSON reports."""

from __future__ import annotations

import csv
import json
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from .chain import MasteringChain, MasteringChainConfig
from .io import load_audio, save_audio
from .metering import measure_loudness
from .types import AudioIOError, DSPConfigError

SUPPORTED_AUDIO_EXTS: frozenset[str] = frozenset({".wav", ".flac", ".aiff", ".aif", ".ogg"})
AlbumNormalizationMode = Literal["independent", "album_peak_lufs", "album_average_lufs"]


@dataclass
class BatchMasteringConfig:
    """Configuration for batch / album mastering of multiple audio files."""

    chain_config: MasteringChainConfig = field(default_factory=MasteringChainConfig)
    album_mode: AlbumNormalizationMode = "independent"
    workers: int = 1
    output_format: str = ".wav"
    target_sample_rate: int | None = None
    save_per_track_reports: bool = True
    recursive: bool = False

    def __post_init__(self) -> None:
        if self.workers < 1:
            raise DSPConfigError(f"workers must be >= 1, got {self.workers}")
        if self.album_mode not in ("independent", "album_peak_lufs", "album_average_lufs"):
            raise DSPConfigError(f"Invalid album_mode: {self.album_mode}")
        if not self.output_format.startswith("."):
            self.output_format = "." + self.output_format


@dataclass
class BatchTrackResult:
    """Per-track outcome in a batch / album mastering run."""

    input_path: str
    output_path: str
    success: bool
    input_lufs: float = -70.0
    output_lufs: float = -70.0
    output_true_peak_dbtp: float = -120.0
    output_lra_lu: float = 0.0
    applied_gain_db: float = 0.0
    duration_s: float = 0.0
    report_json_path: str | None = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class BatchMasteringReport:
    """Album-wide summary report for a batch mastering run."""

    album_mode: str
    target_lufs: float | None
    total_tracks: int
    succeeded: int
    failed: int
    tracks: list[BatchTrackResult]

    def to_dict(self) -> dict[str, Any]:
        return {
            "album_mode": self.album_mode,
            "target_lufs": self.target_lufs,
            "total_tracks": self.total_tracks,
            "succeeded": self.succeeded,
            "failed": self.failed,
            "tracks": [t.to_dict() for t in self.tracks],
        }

    def save_json(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p

    def save_csv(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        fieldnames = [
            "input_path",
            "output_path",
            "success",
            "input_lufs",
            "output_lufs",
            "output_true_peak_dbtp",
            "output_lra_lu",
            "applied_gain_db",
            "duration_s",
            "error",
        ]
        with p.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=fieldnames)
            writer.writeheader()
            for tr in self.tracks:
                row = {k: getattr(tr, k) for k in fieldnames}
                writer.writerow(row)
        return p

    def summary(self) -> str:
        lines = [
            f"=== Batch Mastering Summary ({self.album_mode}) ===",
            f"Tracks: {self.succeeded}/{self.total_tracks} succeeded ({self.failed} failed)",
        ]
        for tr in self.tracks:
            if tr.success:
                lines.append(
                    f"  [OK]   {Path(tr.input_path).name:<28s} | "
                    f"{tr.input_lufs:6.2f} -> {tr.output_lufs:6.2f} LUFS | "
                    f"TP {tr.output_true_peak_dbtp:6.2f} dBTP"
                )
            else:
                lines.append(f"  [FAIL] {Path(tr.input_path).name:<28s} | {tr.error}")
        return "\n".join(lines)


def _discover_audio_files(input_dir: Path, recursive: bool = False) -> list[Path]:
    if not input_dir.exists() or not input_dir.is_dir():
        raise AudioIOError(f"Input directory not found: {input_dir}")
    iterator = input_dir.rglob("*") if recursive else input_dir.iterdir()
    files = sorted(
        p for p in iterator if p.is_file() and p.suffix.lower() in SUPPORTED_AUDIO_EXTS
    )
    return files


def _process_one_track(
    input_path_str: str,
    output_path_str: str,
    config_dict: dict[str, Any],
    target_sample_rate: int | None,
    save_report: bool,
    override_target_lufs: float | None,
) -> BatchTrackResult:
    """Worker function for ProcessPoolExecutor (must be top-level picklable)."""
    try:
        cfg = MasteringChainConfig.from_dict(config_dict)
        if override_target_lufs is not None:
            cfg.target_lufs = override_target_lufs

        buf = load_audio(input_path_str, target_sample_rate=target_sample_rate)
        mastered, report = MasteringChain(cfg).process(buf, include_full_analysis=False)
        save_audio(mastered, output_path_str, bit_depth=cfg.bit_depth, dither=cfg.dither)

        rep_path_str: str | None = None
        if save_report:
            rep_path = Path(output_path_str).with_suffix(".report.json")
            rep_path.write_text(json.dumps(report.to_dict(), indent=2), encoding="utf-8")
            rep_path_str = str(rep_path)

        return BatchTrackResult(
            input_path=input_path_str,
            output_path=output_path_str,
            success=True,
            input_lufs=round(report.input_loudness.integrated_lufs, 3),
            output_lufs=round(report.output_loudness.integrated_lufs, 3),
            output_true_peak_dbtp=round(report.output_loudness.true_peak_dbtp, 3),
            output_lra_lu=round(report.output_loudness.loudness_range_lu, 3),
            applied_gain_db=round(report.applied_loudness_gain_db, 3),
            duration_s=round(report.output_loudness.duration_s, 3),
            report_json_path=rep_path_str,
        )
    except Exception as exc:  # noqa: BLE001
        return BatchTrackResult(
            input_path=input_path_str,
            output_path=output_path_str,
            success=False,
            error=str(exc),
        )


def _compute_album_targets(
    files: list[Path],
    config: BatchMasteringConfig,
) -> dict[str, float | None]:
    """Compute per-track target LUFS preserving relative inter-track loudness in album modes."""
    base_target = config.chain_config.target_lufs
    if config.album_mode == "independent" or base_target is None:
        return {str(f): base_target for f in files}

    measured: dict[str, float] = {}
    for f in files:
        try:
            buf = load_audio(f, target_sample_rate=config.target_sample_rate)
            lufs = measure_loudness(buf, oversample_tp=1).integrated_lufs
            measured[str(f)] = lufs
        except Exception:  # noqa: BLE001
            measured[str(f)] = base_target

    valid_vals = [v for v in measured.values() if v > -69.0]
    if not valid_vals:
        return {str(f): base_target for f in files}

    if config.album_mode == "album_peak_lufs":
        # Loudest track hits base_target; quieter tracks stay proportionally quieter
        anchor = max(valid_vals)
    else:
        # Mean album loudness hits base_target; relative offsets preserved
        anchor = sum(valid_vals) / float(len(valid_vals))

    offset = base_target - anchor
    return {str(f): round(measured[str(f)] + offset, 3) for f in files}


def batch_master_directory(
    input_dir: str | Path,
    output_dir: str | Path,
    config: BatchMasteringConfig | None = None,
) -> BatchMasteringReport:
    """Master all audio files in input_dir, writing mastered files and summary reports to output_dir."""
    cfg = config or BatchMasteringConfig()
    in_root = Path(input_dir)
    out_root = Path(output_dir)
    out_root.mkdir(parents=True, exist_ok=True)

    files = _discover_audio_files(in_root, recursive=cfg.recursive)
    if not files:
        raise AudioIOError(f"No supported audio files found in '{in_root}'")

    per_track_targets = _compute_album_targets(files, cfg)
    cfg_dict = cfg.chain_config.to_dict()

    tasks: list[tuple[str, str, float | None]] = []
    for f in files:
        rel = f.relative_to(in_root)
        out_file = (out_root / rel).with_suffix(cfg.output_format)
        out_file.parent.mkdir(parents=True, exist_ok=True)
        tasks.append((str(f), str(out_file), per_track_targets[str(f)]))

    results_by_input: dict[str, BatchTrackResult] = {}
    if cfg.workers == 1 or len(tasks) == 1:
        for inp, outp, tgt in tasks:
            res = _process_one_track(
                inp, outp, cfg_dict, cfg.target_sample_rate, cfg.save_per_track_reports, tgt
            )
            results_by_input[inp] = res
    else:
        with ProcessPoolExecutor(max_workers=cfg.workers) as pool:
            fut_map = {
                pool.submit(
                    _process_one_track,
                    inp,
                    outp,
                    cfg_dict,
                    cfg.target_sample_rate,
                    cfg.save_per_track_reports,
                    tgt,
                ): inp
                for inp, outp, tgt in tasks
            }
            for fut in as_completed(fut_map):
                res = fut.result()
                results_by_input[res.input_path] = res

    ordered = [results_by_input[inp] for inp, _, _ in tasks]
    succeeded = sum(1 for r in ordered if r.success)
    failed = len(ordered) - succeeded

    report = BatchMasteringReport(
        album_mode=cfg.album_mode,
        target_lufs=cfg.chain_config.target_lufs,
        total_tracks=len(ordered),
        succeeded=succeeded,
        failed=failed,
        tracks=ordered,
    )
    report.save_json(out_root / "batch_summary.json")
    report.save_csv(out_root / "batch_summary.csv")
    return report
