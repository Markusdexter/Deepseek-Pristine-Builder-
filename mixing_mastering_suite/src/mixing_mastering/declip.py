"""Consistent iterative STFT de-clipping (B9).

API:
- detect_clipping(buffer, threshold=None) -> ClipReport
- declip(buffer, iterations=20) -> AudioBuffer

Algorithm (sparsity-based declipping, cf. the Zaviska survey):
1. Detect clipped samples: flat-topped runs (consecutive samples within a small
   tolerance of each other) whose level is at or near the signal peak, at both
   positive and negative polarity. An explicit threshold can be supplied.
2. Iterate: STFT -> hard threshold with a geometrically decreasing threshold
   (sparsity in the DFT domain) -> ISTFT.
3. After every iteration enforce consistency: reliable (unclipped) samples are
   restored exactly to their observed values; clipped samples are pushed beyond
   the clipping threshold with their original sign.

Clean audio (no detected clipping) is returned unchanged.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from .stft import STFTFramework
from .types import AudioBuffer, DSPConfigError


@dataclass
class ClipReport:
    """Detected clipping summary."""

    clipped: bool
    threshold_pos: float
    threshold_neg: float
    clipped_samples: int
    clipped_fraction: float
    clipped_runs: int
    per_channel_samples: list[int] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _flat_runs_mask(
    x: NDArray[np.float64],
    level: float,
    positive: bool,
    min_run: int,
    flat_tol: float,
) -> tuple[NDArray[np.bool_], int]:
    """Mask of samples in flat runs at/above level (positive) or at/below -level."""
    n = x.shape[0]
    mask = np.zeros(n, dtype=bool)
    if n == 0 or level <= 0.0:
        return mask, 0
    cand = x >= level if positive else x <= -level
    runs = 0
    i = 0
    while i < n:
        if not cand[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and cand[j + 1]:
            j += 1
        seg = x[i : j + 1]
        if (j - i + 1) >= min_run and float(np.max(seg) - np.min(seg)) <= flat_tol * level:
            mask[i : j + 1] = True
            runs += 1
        i = j + 1
    return mask, runs


def _channel_masks(
    x: NDArray[np.float64],
    threshold: float | None,
    min_run: int,
) -> tuple[NDArray[np.bool_], NDArray[np.bool_], float, float, int]:
    peak_pos = float(np.max(x)) if x.size else 0.0
    peak_neg = float(-np.min(x)) if x.size else 0.0
    if threshold is not None:
        lvl_pos = float(threshold)
        lvl_neg = float(threshold)
        # With an explicit threshold, any sample at/above it counts as clipped.
        pos = x >= lvl_pos * (1.0 - 1e-6)
        neg = x <= -lvl_neg * (1.0 - 1e-6)
        runs = int(np.sum(pos[1:] & ~pos[:-1]) + (1 if pos.size and pos[0] else 0))
        runs += int(np.sum(neg[1:] & ~neg[:-1]) + (1 if neg.size and neg[0] else 0))
        return pos, neg, lvl_pos, lvl_neg, runs
    # Auto: clipping level is the observed peak, accepted only if flat-topped.
    lvl_pos = peak_pos * (1.0 - 1e-3)
    lvl_neg = peak_neg * (1.0 - 1e-3)
    pos, r1 = _flat_runs_mask(x, lvl_pos, True, min_run, flat_tol=2e-3)
    neg, r2 = _flat_runs_mask(x, lvl_neg, False, min_run, flat_tol=2e-3)
    tp = float(np.max(x[pos])) if np.any(pos) else 0.0
    tn = float(-np.min(x[neg])) if np.any(neg) else 0.0
    return pos, neg, tp, tn, r1 + r2


def detect_clipping(
    buffer: AudioBuffer,
    threshold: float | None = None,
    min_run: int = 3,
) -> ClipReport:
    """Detect clipping. Without a threshold, only flat-topped runs at the peak count."""
    if threshold is not None and threshold <= 0.0:
        raise DSPConfigError(f"threshold must be > 0, got {threshold}")
    total = 0
    runs = 0
    per_ch: list[int] = []
    tps: list[float] = []
    tns: list[float] = []
    for ch in range(buffer.num_channels):
        pos, neg, tp, tn, r = _channel_masks(buffer.samples[ch], threshold, min_run)
        c = int(np.sum(pos | neg))
        per_ch.append(c)
        total += c
        runs += r
        if tp > 0:
            tps.append(tp)
        if tn > 0:
            tns.append(tn)
    size = buffer.samples.size
    return ClipReport(
        clipped=total > 0,
        threshold_pos=min(tps) if tps else 0.0,
        threshold_neg=min(tns) if tns else 0.0,
        clipped_samples=total,
        clipped_fraction=float(total / size) if size else 0.0,
        clipped_runs=runs,
        per_channel_samples=per_ch,
    )


def _hard_threshold(spec: NDArray[np.complex128], lam: float) -> NDArray[np.complex128]:
    """Keep only STFT coefficients whose magnitude is at least lam (sparsity)."""
    return np.where(np.abs(spec) >= lam, spec, 0.0)


def _declip_channel(
    x: NDArray[np.float64],
    pos: NDArray[np.bool_],
    neg: NDArray[np.bool_],
    c_pos: float,
    c_neg: float,
    iterations: int,
    n_fft: int,
) -> NDArray[np.float64]:
    fw = STFTFramework(n_fft)
    reliable = ~(pos | neg)
    y = x.copy()
    # Initialise clipped samples at the threshold.
    y[pos] = c_pos
    y[neg] = -c_neg
    specs = fw.stft(y)
    peak_mag = float(np.max(np.abs(specs))) if specs.size else 0.0
    lam_start = 0.3 * peak_mag
    lam_end = 1e-3 * peak_mag
    for k in range(iterations):
        frac = k / max(1, iterations - 1)
        lam = lam_start * (lam_end / lam_start) ** frac if lam_start > 0 else 0.0
        spec = fw.stft(y)
        spec = _hard_threshold(spec, lam)
        y = fw.istft(spec, x.shape[0])
        y[reliable] = x[reliable]
        y[pos] = np.maximum(y[pos], c_pos)
        y[neg] = np.minimum(y[neg], -c_neg)
    # Final consistency pass without thresholding.
    y[reliable] = x[reliable]
    y[pos] = np.maximum(y[pos], c_pos)
    y[neg] = np.minimum(y[neg], -c_neg)
    return y


def declip(
    buffer: AudioBuffer,
    iterations: int = 60,
    threshold: float | None = None,
    n_fft: int = 2048,
) -> AudioBuffer:
    """Restore clipped peaks by consistent iterative STFT reconstruction."""
    if iterations < 1:
        raise DSPConfigError(f"iterations must be >= 1, got {iterations}")
    if buffer.num_samples == 0:
        return buffer.copy()
    out = buffer.samples.copy()
    any_clipped = False
    for ch in range(buffer.num_channels):
        x = buffer.samples[ch]
        pos, neg, c_pos, c_neg, _ = _channel_masks(x, threshold, 3)
        if not np.any(pos | neg):
            continue
        any_clipped = True
        if c_pos <= 0.0:
            c_pos = float(np.max(x[pos])) if np.any(pos) else 0.0
        if c_neg <= 0.0:
            c_neg = float(-np.min(x[neg])) if np.any(neg) else 0.0
        out[ch] = _declip_channel(x, pos, neg, c_pos, c_neg, iterations, n_fft)
    if not any_clipped:
        return buffer.copy()
    meta = dict(buffer.metadata)
    meta["declipped"] = True
    return AudioBuffer(out, buffer.sample_rate, meta)


def sdr_db(reference: NDArray[np.float64], estimate: NDArray[np.float64]) -> float:
    """Signal-to-distortion ratio in dB of estimate against reference."""
    ref = np.asarray(reference, dtype=np.float64)
    est = np.asarray(estimate, dtype=np.float64)
    err = float(np.sum((ref - est) ** 2))
    sig = float(np.sum(ref ** 2))
    if err <= 0.0:
        return 300.0
    return float(10.0 * np.log10(sig / err))
