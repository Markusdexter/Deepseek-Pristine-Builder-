"""Visual mastering and mixing reports using Matplotlib (headless Agg backend with graceful fallback)."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .chain import MasteringReport
from .eq import ParametricEQ
from .metering import (
    compute_spectrum,
    goniometer_points,
    loudness_timeline,
    measure_loudness,
)
from .stereo import phase_correlation
from .types import AudioBuffer

try:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    HAS_MATPLOTLIB = True
except Exception:  # pragma: no cover - environment dependent  # noqa: BLE001
    plt = None  # type: ignore[assignment]
    HAS_MATPLOTLIB = False


def _require_matplotlib() -> None:
    if not HAS_MATPLOTLIB:
        raise RuntimeError(
            "matplotlib is not installed. Install it (e.g. 'pip install matplotlib') to generate visual reports."
        )


def plot_spectrum_comparison(
    before: AudioBuffer,
    after: AudioBuffer,
    output_path: str | Path,
    title: str = "Spectral Comparison (Before vs After)",
) -> Path:
    """Export a log-frequency Welch PSD comparison PNG showing before, after, and delta dB."""
    _require_matplotlib()
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    f_b, db_b = compute_spectrum(before, nperseg=4096)
    f_a, db_a = compute_spectrum(after, nperseg=4096)

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10, 6), sharex=True, gridspec_kw={"height_ratios": [3, 1]})
    mask_b = (f_b >= 20.0) & (f_b <= 20000.0)
    mask_a = (f_a >= 20.0) & (f_a <= 20000.0)

    ax1.semilogx(f_b[mask_b], db_b[mask_b], label="Before", color="#64748b", alpha=0.85, linewidth=1.3)
    ax1.semilogx(f_a[mask_a], db_a[mask_a], label="After", color="#2563eb", linewidth=1.6)
    ax1.set_ylabel("Magnitude (dB)")
    ax1.set_title(title)
    ax1.grid(True, which="both", linestyle=":", alpha=0.45)
    ax1.legend(loc="upper right")

    # Interpolate delta onto before's frequency grid
    f_grid = f_b[mask_b]
    delta = np.interp(f_grid, f_a, db_a) - db_b[mask_b]
    ax2.semilogx(f_grid, delta, color="#16a34a", linewidth=1.3)
    ax2.axhline(0.0, color="#94a3b8", linestyle="--", linewidth=0.9)
    ax2.set_xlabel("Frequency (Hz)")
    ax2.set_ylabel("Delta (dB)")
    ax2.set_xlim(20.0, 20000.0)
    ax2.grid(True, which="both", linestyle=":", alpha=0.45)

    fig.tight_layout()
    fig.savefig(str(out_p), dpi=130)
    plt.close(fig)
    return out_p


def plot_loudness_timeline(
    buffer: AudioBuffer,
    output_path: str | Path,
    target_lufs: float | None = None,
    title: str = "ITU-R BS.1770-4 Loudness Timeline",
) -> Path:
    """Export Momentary (400 ms) and Short-Term (3 s) LUFS timeline PNG."""
    _require_matplotlib()
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    tl = loudness_timeline(buffer)
    rep = measure_loudness(buffer)

    fig, ax = plt.subplots(figsize=(10, 4))
    ax.plot(tl["momentary_times_s"], tl["momentary_lufs"], label="Momentary (400 ms)", color="#93c5fd", linewidth=1.1)
    ax.plot(tl["short_term_times_s"], tl["short_term_lufs"], label="Short-Term (3 s)", color="#1d4ed8", linewidth=1.8)
    ax.axhline(rep.integrated_lufs, color="#16a34a", linestyle="-", linewidth=1.4, label=f"Integrated ({rep.integrated_lufs:.2f} LUFS)")
    if target_lufs is not None:
        ax.axhline(target_lufs, color="#dc2626", linestyle="--", linewidth=1.2, label=f"Target ({target_lufs:.1f} LUFS)")

    ax.set_title(title)
    ax.set_xlabel("Time (s)")
    ax.set_ylabel("Loudness (LUFS)")
    ax.set_ylim(max(-60.0, min(rep.integrated_lufs - 18.0, -36.0)), 0.0)
    ax.grid(True, linestyle=":", alpha=0.45)
    ax.legend(loc="lower right")

    fig.tight_layout()
    fig.savefig(str(out_p), dpi=130)
    plt.close(fig)
    return out_p


def plot_goniometer(
    buffer: AudioBuffer,
    output_path: str | Path,
    max_points: int = 8000,
    title: str = "Stereo Vectorscope / Goniometer",
) -> Path:
    """Export a 45-degree rotated Mid/Side stereo vectorscope PNG."""
    _require_matplotlib()
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    x_side, y_mid = goniometer_points(buffer, max_points=max_points)
    corr = phase_correlation(buffer)

    fig, ax = plt.subplots(figsize=(5.5, 5.5))
    ax.scatter(x_side, y_mid, s=2.5, alpha=0.35, color="#2563eb", edgecolors="none")
    ax.axhline(0.0, color="#94a3b8", linewidth=0.8)
    ax.axvline(0.0, color="#94a3b8", linewidth=0.8)
    # L / R diagonal axes
    ax.plot([-1, 1], [-1, 1], color="#cbd5e1", linestyle="--", linewidth=0.8)
    ax.plot([-1, 1], [1, -1], color="#cbd5e1", linestyle="--", linewidth=0.8)
    ax.set_xlim(-1.05, 1.05)
    ax.set_ylim(-1.05, 1.05)
    ax.set_aspect("equal", "box")
    ax.set_xlabel("Side (L - R)")
    ax.set_ylabel("Mid (L + R)")
    ax.set_title(f"{title} (Corr: {corr:+.3f})")

    fig.tight_layout()
    fig.savefig(str(out_p), dpi=130)
    plt.close(fig)
    return out_p


def plot_eq_curve(
    eq: ParametricEQ,
    sample_rate: int,
    output_path: str | Path,
    title: str = "Parametric EQ Magnitude Response",
) -> Path:
    """Export a ParametricEQ magnitude frequency response curve PNG."""
    _require_matplotlib()
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    freqs, mag_db = eq.frequency_response(sample_rate)
    fig, ax = plt.subplots(figsize=(9, 4))
    ax.semilogx(freqs, mag_db, color="#2563eb", linewidth=2.0)
    ax.axhline(0.0, color="#94a3b8", linestyle="--", linewidth=0.9)
    ax.set_xlim(20.0, min(20000.0, 0.495 * sample_rate))
    ax.set_xlabel("Frequency (Hz)")
    ax.set_ylabel("Gain (dB)")
    ax.set_title(title)
    ax.grid(True, which="both", linestyle=":", alpha=0.45)

    fig.tight_layout()
    fig.savefig(str(out_p), dpi=130)
    plt.close(fig)
    return out_p


def generate_mastering_dashboard(
    before: AudioBuffer,
    after: AudioBuffer,
    report: MasteringReport,
    output_path: str | Path,
) -> Path:
    """Export a 2x2 studio mastering dashboard PNG (Spectrum, Loudness, Goniometer, Stage Levels)."""
    _require_matplotlib()
    out_p = Path(output_path)
    out_p.parent.mkdir(parents=True, exist_ok=True)

    fig, axes = plt.subplots(2, 2, figsize=(13, 8.5))
    ax_spec, ax_lufs = axes[0]
    ax_gonio, ax_stages = axes[1]

    # 1. Spectrum comparison
    f_b, db_b = compute_spectrum(before, nperseg=4096)
    f_a, db_a = compute_spectrum(after, nperseg=4096)
    mb = (f_b >= 20.0) & (f_b <= 20000.0)
    ma = (f_a >= 20.0) & (f_a <= 20000.0)
    ax_spec.semilogx(f_b[mb], db_b[mb], label="Input", color="#64748b", alpha=0.8)
    ax_spec.semilogx(f_a[ma], db_a[ma], label="Mastered", color="#2563eb", linewidth=1.5)
    ax_spec.set_title("Spectrum (Before vs After)")
    ax_spec.set_xlabel("Frequency (Hz)")
    ax_spec.set_ylabel("dB")
    ax_spec.grid(True, which="both", linestyle=":", alpha=0.4)
    ax_spec.legend(fontsize=8)

    # 2. Loudness timeline
    tl = loudness_timeline(after)
    ax_lufs.plot(tl["momentary_times_s"], tl["momentary_lufs"], color="#93c5fd", label="Momentary")
    ax_lufs.plot(tl["short_term_times_s"], tl["short_term_lufs"], color="#1d4ed8", label="Short-Term")
    ax_lufs.axhline(report.output_loudness.integrated_lufs, color="#16a34a", linestyle="--", label=f"Int {report.output_loudness.integrated_lufs:.1f} LUFS")
    ax_lufs.set_title("Mastered Loudness Timeline")
    ax_lufs.set_xlabel("Time (s)")
    ax_lufs.set_ylabel("LUFS")
    ax_lufs.grid(True, linestyle=":", alpha=0.4)
    ax_lufs.legend(fontsize=8)

    # 3. Goniometer
    xs, ym = goniometer_points(after, max_points=5000)
    ax_gonio.scatter(xs, ym, s=2.0, alpha=0.35, color="#2563eb", edgecolors="none")
    ax_gonio.axhline(0.0, color="#94a3b8", linewidth=0.7)
    ax_gonio.axvline(0.0, color="#94a3b8", linewidth=0.7)
    ax_gonio.set_xlim(-1.05, 1.05)
    ax_gonio.set_ylim(-1.05, 1.05)
    ax_gonio.set_aspect("equal", "box")
    ax_gonio.set_title(f"Stereo Goniometer (Corr {phase_correlation(after):+.2f})")
    ax_gonio.set_xlabel("Side")
    ax_gonio.set_ylabel("Mid")

    # 4. Stage flow peak/RMS bar chart
    names = [s.stage for s in report.stages]
    peaks = [s.peak_dbfs for s in report.stages]
    rmss = [s.rms_dbfs for s in report.stages]
    x_idx = np.arange(len(names))
    ax_stages.bar(x_idx - 0.18, peaks, width=0.35, label="Peak (dBFS)", color="#f59e0b")
    ax_stages.bar(x_idx + 0.18, rmss, width=0.35, label="RMS (dBFS)", color="#10b981")
    ax_stages.set_xticks(x_idx)
    ax_stages.set_xticklabels(names, rotation=28, ha="right", fontsize=8)
    ax_stages.set_ylabel("Level (dBFS)")
    ax_stages.set_title(f"Stage Flow ({report.chain_name})")
    ax_stages.grid(True, axis="y", linestyle=":", alpha=0.4)
    ax_stages.legend(fontsize=8)

    fig.suptitle(
        f"Mastering Dashboard — {report.chain_name} | "
        f"{report.input_loudness.integrated_lufs:.1f} -> {report.output_loudness.integrated_lufs:.1f} LUFS | "
        f"TP {report.output_loudness.true_peak_dbtp:.2f} dBTP",
        fontsize=12,
        fontweight="bold",
    )
    fig.tight_layout(rect=(0.0, 0.0, 1.0, 0.96))
    fig.savefig(str(out_p), dpi=130)
    plt.close(fig)
    return out_p
