"""Minimum-phase matching EQ (B13).

match_eq(source, reference, max_gain_db=6.0, smoothing_oct=1/3, phase="minimum")
builds an FIR that moves the source's long-term spectrum toward the reference:

1. Loudness-match both signals to a common loudness (within +/-0.1 LUFS) so the
   curve reflects tonal balance, not level.
2. Estimate power spectra (Welch), form the log-magnitude ratio
   0.5 * (P_ref_dB - P_src_dB), smooth it over a fractional-octave window
   (default 1/3 octave) on a log-frequency grid, and cap it at +/-max_gain_db.
3. Design a minimum-phase FIR by real-cepstrum liftering (default) or a
   linear-phase FIR (phase="linear").
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

import numpy as np
from numpy.typing import NDArray
from scipy.signal import oaconvolve, welch

from .metering import measure_loudness
from .reference import _design_matching_fir, design_minimum_phase_fir
from .types import AudioBuffer, DSPConfigError, db_to_linear


@dataclass
class MatchEQ:
    """Designed matching EQ."""

    fir: NDArray[np.float64]
    freqs_hz: NDArray[np.float64]
    gain_db: NDArray[np.float64]
    sample_rate: int
    phase: str
    max_gain_db: float
    smoothing_oct: float
    source_gain_db: float = 0.0
    reference_gain_db: float = 0.0
    latency_samples: int = 0
    notes: list[str] = field(default_factory=list)

    def response_db(self, freqs_hz: NDArray[np.float64]) -> NDArray[np.float64]:
        """Magnitude response of the FIR in dB at the given frequencies."""
        f = np.asarray(freqs_hz, dtype=np.float64)
        n_fft = 1
        while n_fft < self.fir.shape[0] * 4:
            n_fft *= 2
        spec = np.fft.rfft(self.fir, n=n_fft)
        ff = np.fft.rfftfreq(n_fft, d=1.0 / self.sample_rate)
        mag = 20.0 * np.log10(np.maximum(np.abs(spec), 1e-12))
        return np.interp(f, ff, mag)

    def process(self, buffer: AudioBuffer) -> AudioBuffer:
        """Apply the matching FIR to every channel (linear-phase latency compensated)."""
        if buffer.sample_rate != self.sample_rate:
            raise DSPConfigError(
                f"MatchEQ designed for {self.sample_rate} Hz, got {buffer.sample_rate} Hz"
            )
        if buffer.num_samples == 0:
            return buffer.copy()
        out = np.empty_like(buffer.samples)
        n = buffer.num_samples
        for ch in range(buffer.num_channels):
            y = oaconvolve(buffer.samples[ch], self.fir, mode="full")
            start = self.latency_samples
            seg = y[start : start + n]
            if seg.shape[0] < n:
                seg = np.pad(seg, (0, n - seg.shape[0]))
            out[ch] = seg
        return AudioBuffer(out, buffer.sample_rate, dict(buffer.metadata))


def _welch_psd(buffer: AudioBuffer, n_fft: int) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    mono = np.mean(buffer.samples, axis=0)
    nperseg = min(n_fft, max(256, mono.shape[0]))
    f, p = welch(mono, fs=buffer.sample_rate, nperseg=nperseg, noverlap=nperseg // 2)
    return f, p


def fractional_octave_smooth(
    freqs_hz: NDArray[np.float64],
    values_db: NDArray[np.float64],
    fraction: float = 1.0 / 3.0,
    points_per_octave: int = 48,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Smooth a spectrum over a fractional-octave window on a log-frequency grid."""
    f = np.asarray(freqs_hz, dtype=np.float64)
    v = np.asarray(values_db, dtype=np.float64)
    valid = f > 0.0
    f = f[valid]
    v = v[valid]
    if f.size < 2:
        return f, v
    n_pts = int(np.ceil(np.log2(f[-1] / f[0]) * points_per_octave)) + 1
    grid = f[0] * 2.0 ** (np.arange(n_pts) / points_per_octave)
    grid = grid[grid <= f[-1]]
    log_f = np.log2(f)
    vg = np.interp(np.log2(grid), log_f, v)
    half = fraction / 2.0
    out = np.empty_like(vg)
    lg = np.log2(grid)
    for i in range(grid.shape[0]):
        m = np.abs(lg - lg[i]) <= half + 1e-12
        out[i] = float(np.mean(vg[m]))
    return grid, out


def _loudness_normalize(buffer: AudioBuffer, target_lufs: float) -> tuple[AudioBuffer, float]:
    lufs = measure_loudness(buffer).integrated_lufs
    if lufs < -69.0:
        return buffer.copy(), 0.0
    gain = target_lufs - lufs
    return AudioBuffer(buffer.samples * float(db_to_linear(gain)), buffer.sample_rate, dict(buffer.metadata)), gain


def match_eq(
    source: AudioBuffer,
    reference: AudioBuffer,
    max_gain_db: float = 6.0,
    smoothing_oct: float = 1.0 / 3.0,
    phase: Literal["minimum", "linear"] = "minimum",
    num_taps: int = 2049,
    n_fft: int = 8192,
) -> MatchEQ:
    """Design a matching EQ that moves source's tonal balance toward reference."""
    if phase not in ("minimum", "linear"):
        raise DSPConfigError(f"phase must be 'minimum' or 'linear', got {phase!r}")
    if max_gain_db <= 0.0:
        raise DSPConfigError(f"max_gain_db must be > 0, got {max_gain_db}")
    if smoothing_oct <= 0.0:
        raise DSPConfigError(f"smoothing_oct must be > 0, got {smoothing_oct}")
    if source.sample_rate != reference.sample_rate:
        raise DSPConfigError("source and reference must share a sample rate")
    if source.num_samples == 0 or reference.num_samples == 0:
        raise DSPConfigError("source and reference must be non-empty")
    sr = source.sample_rate

    common = -23.0
    src_n, g_src = _loudness_normalize(source, common)
    ref_n, g_ref = _loudness_normalize(reference, common)

    f_s, p_s = _welch_psd(src_n, n_fft)
    f_r, p_r = _welch_psd(ref_n, n_fft)
    p_r_i = np.interp(f_s, f_r, p_r)
    ratio_db = 10.0 * np.log10(np.maximum(p_r_i, 1e-30)) - 10.0 * np.log10(np.maximum(p_s, 1e-30))
    grid, smoothed = fractional_octave_smooth(f_s, ratio_db, smoothing_oct)
    capped = np.clip(smoothed, -max_gain_db, max_gain_db)

    if phase == "minimum":
        fir = design_minimum_phase_fir(grid, capped, sr, num_taps=num_taps | 1)
        latency = 0
    else:
        taps = num_taps | 1
        fir = _design_matching_fir(grid, capped, sr, num_taps=taps)
        latency = taps // 2
    return MatchEQ(
        fir=np.asarray(fir, dtype=np.float64),
        freqs_hz=grid,
        gain_db=capped,
        sample_rate=sr,
        phase=phase,
        max_gain_db=max_gain_db,
        smoothing_oct=smoothing_oct,
        source_gain_db=g_src,
        reference_gain_db=g_ref,
        latency_samples=latency,
    )


def zeros_inside_unit_circle(fir: NDArray[np.float64], tol: float = 1e-3) -> tuple[bool, float]:
    """Return (all zeros on/inside unit circle, maximum zero radius)."""
    h = np.asarray(fir, dtype=np.float64)
    nz = np.nonzero(np.abs(h) > 1e-14 * np.max(np.abs(h)))[0]
    if nz.size == 0:
        return True, 0.0
    h = h[nz[0] : nz[-1] + 1]
    if h.shape[0] < 2:
        return True, 0.0
    roots = np.roots(h)
    max_r = float(np.max(np.abs(roots)))
    return max_r <= 1.0 + tol, max_r
