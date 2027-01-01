"""Streaming, broadcast, and physical delivery targets and compliance reports (B4).

Target values follow verified standards and clearly label third-party conventions
versus official published specifications (see docs/RESEARCH.md §3.1 & §4):
- Spotify: -14 LUFS, -1 dBTP, or -2 dBTP if integrated loudness > -14 LUFS (official)
- Apple Music: -16 LUFS (third-party convention; Apple publishes no LUFS target), -1 dBTP
- YouTube: ~-14 LUFS (measured convention; not officially published), -1 dBTP
- EBU R 128: -23 LUFS, -1 dBTP (official EBU R128 v5.0)
- Club / CD: -9 LUFS, -0.3 dBTP (industry convention, not a standard)
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from .metering import LoudnessReport, measure_loudness, measure_true_peak_db
from .stereo import phase_correlation
from .types import AudioBuffer, DSPConfigError


@dataclass(frozen=True)
class DeliveryTarget:
    """Loudness and true-peak specification for a delivery platform or standard."""

    name: str
    lufs: float | None
    ceiling_dbtp: float
    loud_ceiling_dbtp: float | None
    source: str
    lufs_tolerance_lu: float = 1.0
    max_lra_lu: float | None = None
    min_correlation: float | None = 0.0
    is_official_standard: bool = False
    notes: str = ""

    def effective_ceiling_dbtp(self, integrated_lufs: float) -> float:
        """Return the applicable true-peak ceiling for a given integrated loudness.

        For Spotify, masters louder than -14.0 LUFS must stay below -2.0 dBTP
        to avoid lossy codec clipping; otherwise -1.0 dBTP applies.
        """
        # 0.05 LU tolerance: a master sitting nominally at the target can read a
        # few hundredths of a LU above it from measurement rounding, and that
        # must not trigger the stricter loud-master ceiling.
        if (
            self.loud_ceiling_dbtp is not None
            and self.lufs is not None
            and integrated_lufs > self.lufs + 0.05
        ):
            return self.loud_ceiling_dbtp
        return self.ceiling_dbtp

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


TARGETS: dict[str, DeliveryTarget] = {
    "spotify": DeliveryTarget(
        name="Spotify",
        lufs=-14.0,
        ceiling_dbtp=-1.0,
        loud_ceiling_dbtp=-2.0,
        source="Spotify for Artists Loudness Normalization (official)",
        lufs_tolerance_lu=1.0,
        is_official_standard=True,
        notes="Official guidance: target -14 LUFS, keep below -1 dBTP, or below -2 dBTP if louder than -14 LUFS.",
    ),
    "apple_music": DeliveryTarget(
        name="Apple Music",
        lufs=-16.0,
        ceiling_dbtp=-1.0,
        loud_ceiling_dbtp=None,
        source="Third-party convention (Apple Sound Check publishes no official LUFS number; Apple Digital Masters requires >=1 dB TP headroom)",
        lufs_tolerance_lu=1.5,
        is_official_standard=False,
        notes="-16 LUFS is a widely reported third-party convention, not an official Apple specification.",
    ),
    "youtube": DeliveryTarget(
        name="YouTube",
        lufs=-14.0,
        ceiling_dbtp=-1.0,
        loud_ceiling_dbtp=None,
        source="Measured convention (not officially published by YouTube; turns loud tracks down, does not turn quiet tracks up)",
        lufs_tolerance_lu=1.5,
        is_official_standard=False,
        notes="YouTube normalizes loud content down near -14 LUFS without boosting quieter masters.",
    ),
    "ebu_r128": DeliveryTarget(
        name="EBU R 128 Broadcast",
        lufs=-23.0,
        ceiling_dbtp=-1.0,
        loud_ceiling_dbtp=None,
        source="EBU R 128 v5.0 (Nov 2023) / ITU-R BS.1770-5 (official)",
        lufs_tolerance_lu=0.5,
        max_lra_lu=20.0,
        is_official_standard=True,
        notes="Official broadcast standard: -23.0 ± 0.5 LUFS programme loudness, max -1.0 dBTP.",
    ),
    "club_cd": DeliveryTarget(
        name="Club / CD",
        lufs=-9.0,
        ceiling_dbtp=-0.3,
        loud_ceiling_dbtp=None,
        source="Industry convention (not a published standard; -0.3 dBTP leaves minimal lossy-codec margin)",
        lufs_tolerance_lu=1.5,
        is_official_standard=False,
        notes="Convention for uncompressed PCM/DJ playback; consider -1.0 dBTP if lossy encoding is expected.",
    ),
}


def get_delivery_target(name: str) -> DeliveryTarget:
    """Look up a built-in delivery target by key (case-insensitive)."""
    key = name.strip().lower().replace("-", "_").replace(" ", "_")
    if key not in TARGETS:
        valid = ", ".join(sorted(TARGETS.keys()))
        raise DSPConfigError(f"Unknown delivery target {name!r}. Valid targets: {valid}")
    return TARGETS[key]


@dataclass(frozen=True)
class RuleResult:
    """Pass/fail result for an individual delivery compliance rule."""

    rule: str
    passed: bool
    measured: float
    limit: str
    unit: str
    detail: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ComplianceReport:
    """Complete delivery compliance report for an audio master."""

    target: DeliveryTarget
    passed: bool
    rules: list[RuleResult]
    loudness: LoudnessReport
    true_peak_8x_dbtp: float
    mono_correlation: float
    effective_ceiling_dbtp: float
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "target": self.target.to_dict(),
            "passed": self.passed,
            "effective_ceiling_dbtp": self.effective_ceiling_dbtp,
            "true_peak_8x_dbtp": self.true_peak_8x_dbtp,
            "mono_correlation": self.mono_correlation,
            "loudness": self.loudness.to_dict(),
            "rules": [r.to_dict() for r in self.rules],
            "warnings": list(self.warnings),
        }

    def summary(self) -> str:
        status = "PASS" if self.passed else "FAIL"
        lines = [
            f"Delivery Compliance [{self.target.name}]: {status}",
            f"  Source             : {self.target.source}",
            f"  Integrated LUFS    : {self.loudness.integrated_lufs:7.2f} LUFS",
            (f"  True Peak (4x/8x)  : {self.loudness.true_peak_dbtp:7.2f} / {self.true_peak_8x_dbtp:7.2f} dBTP "
            f"(limit <= {self.effective_ceiling_dbtp:.2f} dBTP)"),
            f"  LRA                : {self.loudness.loudness_range_lu:7.2f} LU",
            f"  Phase Correlation  : {self.mono_correlation:7.3f}",
            "  Rules:",
        ]
        for r in self.rules:
            mark = "PASS" if r.passed else "FAIL"
            lines.append(f"    [{mark}] {r.rule}: {r.measured:.2f} {r.unit} ({r.limit}) {r.detail}".rstrip())
        if self.warnings:
            lines.append("  Warnings:")
            for w in self.warnings:
                lines.append(f"    - {w}")
        return "\n".join(lines)

    def save_json(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")
        return p


def compliance_report(
    buffer: AudioBuffer,
    target: DeliveryTarget | str,
    *,
    strict_lufs: bool = True,
    verify_8x_tp: bool = True,
) -> ComplianceReport:
    """Audit an AudioBuffer against a DeliveryTarget without modifying the audio.

    Parameters
    ----------
    buffer:
        Input audio buffer (read-only; never mutated).
    target:
        A DeliveryTarget instance or a key in TARGETS.
    strict_lufs:
        When True, integrated loudness outside target.lufs ± target.lufs_tolerance_lu
        marks the loudness rule as FAIL. When False, only true peak and phase rules gate PASS.
    verify_8x_tp:
        When True, uses the maximum of 4x and 8x polyphase true-peak readings for the ceiling rule.
    """
    tgt = get_delivery_target(target) if isinstance(target, str) else target
    loudness = measure_loudness(buffer, oversample_tp=4)
    tp_8x = measure_true_peak_db(buffer, oversample_factor=8) if verify_8x_tp else loudness.true_peak_dbtp
    tp_check = max(loudness.true_peak_dbtp, tp_8x)
    corr = phase_correlation(buffer) if buffer.is_stereo else 1.0

    eff_ceil = tgt.effective_ceiling_dbtp(loudness.integrated_lufs)
    rules: list[RuleResult] = []
    warnings: list[str] = []

    if not tgt.is_official_standard:
        warnings.append(f"{tgt.name} target is a convention, not an official published standard.")

    # Rule 1: True-peak ceiling (never clamped at 0 dBTP)
    tp_ok = tp_check <= eff_ceil + 1e-6
    loud_rule_active = (
        tgt.loud_ceiling_dbtp is not None
        and tgt.lufs is not None
        and loudness.integrated_lufs > tgt.lufs + 0.05
    )
    tp_detail = "(loud-master rule active)" if loud_rule_active else ""
    rules.append(
        RuleResult(
            rule="true_peak_ceiling",
            passed=tp_ok,
            measured=tp_check,
            limit=f"<= {eff_ceil:.2f} dBTP",
            unit="dBTP",
            detail=tp_detail,
        )
    )

    # Rule 2: Integrated loudness window
    if tgt.lufs is not None:
        lufs_err = abs(loudness.integrated_lufs - tgt.lufs)
        lufs_ok = True if not strict_lufs else (lufs_err <= tgt.lufs_tolerance_lu + 1e-6)
        rules.append(
            RuleResult(
                rule="integrated_loudness",
                passed=lufs_ok,
                measured=loudness.integrated_lufs,
                limit=f"{tgt.lufs:.1f} ± {tgt.lufs_tolerance_lu:.1f} LUFS",
                unit="LUFS",
                detail=f"(err={loudness.integrated_lufs - tgt.lufs:+.2f} LU)",
            )
        )

    # Rule 3: Optional LRA ceiling (e.g., EBU R128)
    if tgt.max_lra_lu is not None:
        lra_ok = loudness.loudness_range_lu <= tgt.max_lra_lu + 1e-6
        rules.append(
            RuleResult(
                rule="loudness_range",
                passed=lra_ok,
                measured=loudness.loudness_range_lu,
                limit=f"<= {tgt.max_lra_lu:.1f} LU",
                unit="LU",
            )
        )

    # Rule 4: Mono phase correlation floor
    if tgt.min_correlation is not None and buffer.is_stereo:
        corr_ok = corr >= tgt.min_correlation - 1e-6
        rules.append(
            RuleResult(
                rule="mono_correlation",
                passed=corr_ok,
                measured=corr,
                limit=f">= {tgt.min_correlation:.2f}",
                unit="corr",
            )
        )

    if tp_check > 0.0:
        warnings.append(f"Inter-sample clipping detected ({tp_check:+.2f} dBTP > 0 dBTP).")

    passed = all(r.passed for r in rules)
    return ComplianceReport(
        target=tgt,
        passed=passed,
        rules=rules,
        loudness=loudness,
        true_peak_8x_dbtp=tp_8x,
        mono_correlation=corr,
        effective_ceiling_dbtp=eff_ceil,
        warnings=warnings,
    )
