"""Closed-loop mastering controller (B25).

closed_loop_master(buffer, target) drives a source to a delivery target by
routing the largest error on each iteration:
- true peak above the ceiling  -> limiter specialist (ISP-safe limiter, re-render)
- integrated LUFS off target   -> gain specialist (apply gain, re-render)

Every iteration is rendered from the ORIGINAL source (gain on the source, then
one limiter pass), so processing never accumulates across iterations. Each
iteration is logged with measured integrated LUFS, true peak (4x and 8x), LRA
and mono-sum LUFS.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np

from .delivery import DeliveryTarget, get_delivery_target
from .isp_limiter import ISPLimiterConfig, ISPSafeLimiter
from .metering import measure_loudness, measure_true_peak_db
from .types import AudioBuffer, DSPConfigError, db_to_linear


@dataclass
class ClosedLoopIteration:
    """One logged closed-loop iteration."""

    iteration: int
    action: str
    gain_db: float
    limiter_ceiling_dbtp: float
    integrated_lufs: float
    true_peak_4x_dbtp: float
    true_peak_8x_dbtp: float
    loudness_range_lu: float
    mono_sum_lufs: float
    lufs_error_lu: float
    true_peak_over_db: float
    within_tolerance: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ClosedLoopResult:
    """Outcome of a closed-loop master run."""

    audio: AudioBuffer
    iterations: list[ClosedLoopIteration] = field(default_factory=list)
    converged: bool = False
    reason: str = ""
    target_name: str = ""
    target_lufs: float | None = None
    ceiling_dbtp: float = -1.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "converged": self.converged,
            "reason": self.reason,
            "target_name": self.target_name,
            "target_lufs": self.target_lufs,
            "ceiling_dbtp": self.ceiling_dbtp,
            "iterations": [i.to_dict() for i in self.iterations],
        }


def _mono_sum_lufs(buffer: AudioBuffer) -> float:
    if buffer.num_channels < 2:
        return measure_loudness(buffer).integrated_lufs
    mono = 0.5 * (buffer.samples[0] + buffer.samples[1])
    return measure_loudness(AudioBuffer(mono[np.newaxis, :], buffer.sample_rate)).integrated_lufs


def _resolve_target(target: DeliveryTarget | str | float) -> tuple[str, float | None, float]:
    if isinstance(target, (int, float)) and not isinstance(target, bool):
        return "custom", float(target), -1.0
    tgt = get_delivery_target(target) if isinstance(target, str) else target
    if not isinstance(tgt, DeliveryTarget):
        raise DSPConfigError(f"Unsupported target type: {type(target)!r}")
    return tgt.name, tgt.lufs, tgt.ceiling_dbtp


def closed_loop_master(
    buffer: AudioBuffer,
    target: DeliveryTarget | str | float = "spotify",
    max_iter: int = 6,
    tol_lu: float = 0.5,
    *,
    ceiling_dbtp: float | None = None,
    tp_margin_db: float = 0.1,
    max_gain_db: float = 36.0,
) -> tuple[AudioBuffer, list[ClosedLoopIteration]]:
    """Master buffer to a loudness/true-peak target with a closed loop.

    Returns (mastered_audio, iteration_log). Use closed_loop_master_detailed
    for convergence status and the reason when the loop stops.
    """
    res = closed_loop_master_detailed(
        buffer,
        target,
        max_iter=max_iter,
        tol_lu=tol_lu,
        ceiling_dbtp=ceiling_dbtp,
        tp_margin_db=tp_margin_db,
        max_gain_db=max_gain_db,
    )
    return res.audio, res.iterations


def closed_loop_master_detailed(
    buffer: AudioBuffer,
    target: DeliveryTarget | str | float = "spotify",
    max_iter: int = 6,
    tol_lu: float = 0.5,
    *,
    ceiling_dbtp: float | None = None,
    tp_margin_db: float = 0.1,
    max_gain_db: float = 36.0,
) -> ClosedLoopResult:
    """Closed-loop master returning the full result including convergence reason."""
    if max_iter < 1:
        raise DSPConfigError(f"max_iter must be >= 1, got {max_iter}")
    if tol_lu <= 0.0:
        raise DSPConfigError(f"tol_lu must be > 0, got {tol_lu}")
    name, target_lufs, tgt_ceiling = _resolve_target(target)
    ceiling = tgt_ceiling if ceiling_dbtp is None else float(ceiling_dbtp)
    result = ClosedLoopResult(
        audio=buffer.copy(), target_name=name, target_lufs=target_lufs, ceiling_dbtp=ceiling
    )
    if buffer.num_samples == 0:
        result.reason = "empty buffer"
        return result

    sr = buffer.sample_rate
    source = buffer.samples
    gain_db = 0.0
    lim_ceiling = ceiling
    best: tuple[float, AudioBuffer] | None = None
    last_action = "measure"

    for it in range(1, max_iter + 1):
        # Always render from the original source: gain, then a single limiter pass.
        gained = source * float(db_to_linear(gain_db))
        limiter = ISPSafeLimiter(
            ISPLimiterConfig(ceiling_dbtp=lim_ceiling, compensate_latency=True)
        )
        rendered = limiter.process(AudioBuffer(gained, sr, dict(buffer.metadata)))
        loud = measure_loudness(rendered, oversample_tp=4)
        tp4 = measure_true_peak_db(rendered, oversample_factor=4)
        tp8 = measure_true_peak_db(rendered, oversample_factor=8)
        worst_tp = max(tp4, tp8)
        lufs = loud.integrated_lufs
        lufs_err = 0.0 if target_lufs is None else float(target_lufs - lufs)
        tp_over = float(worst_tp - ceiling)
        ok_lufs = abs(lufs_err) <= tol_lu
        ok_tp = tp_over <= tp_margin_db
        within = ok_lufs and ok_tp

        # Loudness-match targets are a ceiling on loudness only if... no: both directions.
        result.iterations.append(
            ClosedLoopIteration(
                iteration=it,
                action=last_action,
                gain_db=float(gain_db),
                limiter_ceiling_dbtp=float(lim_ceiling),
                integrated_lufs=float(lufs),
                true_peak_4x_dbtp=float(tp4),
                true_peak_8x_dbtp=float(tp8),
                loudness_range_lu=float(loud.loudness_range_lu),
                mono_sum_lufs=float(_mono_sum_lufs(rendered)),
                lufs_error_lu=float(lufs_err),
                true_peak_over_db=float(tp_over),
                within_tolerance=bool(within),
            )
        )
        score = abs(lufs_err) + max(0.0, tp_over - tp_margin_db) * 10.0
        if ok_tp and (best is None or score < best[0]):
            best = (score, rendered)

        # Stall detection: if the previous move was a gain increase but the
        # loudness barely rose, the limiter is absorbing the gain and the
        # target is louder than achievable under this ceiling.
        if (
            not within
            and lufs_err > tol_lu
            and ok_tp
            and len(result.iterations) >= 2
            and last_action == "gain"
        ):
            prev = result.iterations[-2]
            d_gain = gain_db - prev.gain_db
            d_lufs = lufs - prev.integrated_lufs
            if d_gain > 1.0 and d_lufs < 0.1 * d_gain:
                result.audio = best[1] if best is not None else rendered
                result.reason = (
                    f"stopped at iteration {it}: target {target_lufs:.1f} LUFS is louder than "
                    f"achievable under the {ceiling:.1f} dBTP ceiling with limiting alone "
                    f"(reached {lufs:.2f} LUFS; +{d_gain:.1f} dB drive gained only {d_lufs:+.2f} LU)"
                )
                return result
        if within:
            result.audio = rendered
            result.converged = True
            result.reason = f"converged at iteration {it}"
            return result

        # Route the largest error.
        if not ok_tp and (ok_lufs or tp_over >= abs(lufs_err)):
            last_action = "limiter"
            lim_ceiling -= tp_over + 0.02
        else:
            last_action = "gain"
            # If too loud and already limited, lowering gain is still correct.
            gain_db = float(np.clip(gain_db + lufs_err, -max_gain_db, max_gain_db))
            if lufs_err < 0.0:
                # Turning down: limiter ceiling can stay.
                pass

    result.audio = best[1] if best is not None else rendered
    final = result.iterations[-1]
    reasons = []
    if abs(final.lufs_error_lu) > tol_lu:
        reasons.append(
            f"LUFS error {final.lufs_error_lu:+.2f} LU exceeds tolerance {tol_lu} LU"
        )
    if final.true_peak_over_db > tp_margin_db:
        reasons.append(
            f"true peak {final.true_peak_over_db:+.2f} dB over ceiling {ceiling} dBTP"
        )
    result.reason = f"stopped after {max_iter} iterations: " + (
        "; ".join(reasons) if reasons else "best candidate returned"
    )
    if best is not None:
        bl = measure_loudness(result.audio)
        btp = max(
            measure_true_peak_db(result.audio, 4), measure_true_peak_db(result.audio, 8)
        )
        if (target_lufs is None or abs(target_lufs - bl.integrated_lufs) <= tol_lu) and (
            btp - ceiling <= tp_margin_db
        ):
            result.converged = True
            result.reason = "converged (best iteration)"
    return result
