"""STFT / WOLA framework for spectral repair (B8).

- Periodic Hann window (fftbins=True), N = 2048 or 4096 by default, hop = N/4
  (75 % overlap).
- Analysis window and synthesis window are both the Hann window (WOLA); the
  output is normalised by the accumulated sum of analysis*synthesis windows
  (sum of w^2 for identical windows), which gives exact reconstruction in the
  interior for any hop that satisfies the COLA/NOLA condition.
- Frames are centred with N/2 zero-padding at the start so that every output
  sample, including the edges, is covered by the same normalisation.
- Parseval check helper for the unitary FFT convention.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from .types import AudioBuffer, DSPConfigError


def periodic_hann(n: int) -> NDArray[np.float64]:
    """Periodic (DFT-even) Hann window of length n: 0.5 - 0.5*cos(2*pi*k/n)."""
    if n <= 0:
        raise DSPConfigError(f"window length must be positive, got {n}")
    k = np.arange(n, dtype=np.float64)
    return 0.5 - 0.5 * np.cos(2.0 * np.pi * k / float(n))


def wola_sum(
    window: NDArray[np.float64],
    hop: int,
    synthesis: NDArray[np.float64] | None = None,
    n_frames: int = 16,
) -> NDArray[np.float64]:
    """Accumulate analysis*synthesis windows spaced by hop over n_frames frames."""
    w = np.asarray(window, dtype=np.float64)
    s = w if synthesis is None else np.asarray(synthesis, dtype=np.float64)
    n = w.shape[0]
    acc = np.zeros(n + (n_frames - 1) * hop, dtype=np.float64)
    for k in range(n_frames):
        acc[k * hop : k * hop + n] += w * s
    return acc


def cola_deviation(
    n_fft: int = 2048,
    hop: int | None = None,
    window: NDArray[np.float64] | None = None,
) -> float:
    """Relative deviation of the WOLA normalisation sum from a constant (interior).

    For periodic Hann with hop = N/4 the sum of squared windows is constant, so
    the returned value is < 1e-6.
    """
    h = n_fft // 4 if hop is None else int(hop)
    if h <= 0 or h > n_fft:
        raise DSPConfigError(f"Invalid hop {h} for n_fft {n_fft}")
    w = periodic_hann(n_fft) if window is None else np.asarray(window, dtype=np.float64)
    acc = wola_sum(w, h)
    interior = acc[n_fft : acc.shape[0] - n_fft]
    mean_val = float(np.mean(interior))
    if mean_val <= 0.0:
        return 1.0
    return float(np.max(np.abs(interior - mean_val)) / mean_val)


def parseval_error(x: NDArray[np.float64]) -> float:
    """Relative Parseval error |sum|x|^2 - sum|X|^2/N| / sum|x|^2 for the DFT."""
    arr = np.asarray(x, dtype=np.float64)
    n = arr.shape[-1]
    spec = np.fft.fft(arr, axis=-1)
    time_energy = float(np.sum(arr * arr))
    freq_energy = float(np.sum(np.abs(spec) ** 2) / n)
    if time_energy <= 0.0:
        return 0.0 if freq_energy <= 0.0 else 1.0
    return abs(time_energy - freq_energy) / time_energy


@dataclass
class STFTConfig:
    """STFT parameters."""

    n_fft: int = 2048
    hop: int | None = None

    def __post_init__(self) -> None:
        if self.n_fft < 16 or (self.n_fft & (self.n_fft - 1)) != 0:
            raise DSPConfigError(f"n_fft must be a power of two >= 16, got {self.n_fft}")
        if self.hop is None:
            self.hop = self.n_fft // 4
        if self.hop <= 0 or self.hop > self.n_fft // 2:
            raise DSPConfigError(f"hop must be in (0, n_fft/2], got {self.hop}")


class STFTFramework:
    """Weighted overlap-add STFT with exact interior reconstruction."""

    def __init__(self, n_fft: int = 2048, hop: int | None = None) -> None:
        self.config = STFTConfig(n_fft=n_fft, hop=hop)
        self.window = periodic_hann(self.config.n_fft)

    @property
    def n_fft(self) -> int:
        return self.config.n_fft

    @property
    def hop(self) -> int:
        return int(self.config.hop or self.config.n_fft // 4)

    def stft(self, x: NDArray[np.float64]) -> NDArray[np.complex128]:
        """Forward STFT of a 1-D signal. Returns complex array (frames, n_fft//2+1)."""
        sig = np.asarray(x, dtype=np.float64)
        n = self.n_fft
        hop = self.hop
        pad = n // 2
        padded = np.concatenate([np.zeros(pad), sig, np.zeros(pad + n)])
        n_frames = 1 + int(np.ceil(sig.shape[0] / hop)) + 1
        frames = np.empty((n_frames, n // 2 + 1), dtype=np.complex128)
        for k in range(n_frames):
            start = k * hop
            seg = padded[start : start + n]
            if seg.shape[0] < n:
                seg = np.pad(seg, (0, n - seg.shape[0]))
            frames[k] = np.fft.rfft(seg * self.window)
        return frames

    def istft(self, spec: NDArray[np.complex128], length: int) -> NDArray[np.float64]:
        """Inverse WOLA, normalised by sum of squared windows, cropped to length."""
        n = self.n_fft
        hop = self.hop
        pad = n // 2
        n_frames = spec.shape[0]
        total = hop * (n_frames - 1) + n
        acc = np.zeros(total, dtype=np.float64)
        norm = np.zeros(total, dtype=np.float64)
        w2 = self.window * self.window
        for k in range(n_frames):
            frame = np.fft.irfft(spec[k], n=n) * self.window
            start = k * hop
            acc[start : start + n] += frame
            norm[start : start + n] += w2
        out = np.zeros_like(acc)
        valid = norm > 1e-12
        out[valid] = acc[valid] / norm[valid]
        return out[pad : pad + length]

    def process(
        self,
        buffer: AudioBuffer,
        fn: Callable[[NDArray[np.complex128]], NDArray[np.complex128]] | None = None,
    ) -> AudioBuffer:
        """Analyse each channel, optionally modify spectra with fn, resynthesise."""
        if buffer.num_samples == 0:
            return buffer.copy()
        out = np.empty_like(buffer.samples)
        for ch in range(buffer.num_channels):
            spec = self.stft(buffer.samples[ch])
            if fn is not None:
                spec = fn(spec)
            out[ch] = self.istft(spec, buffer.num_samples)
        return AudioBuffer(out, buffer.sample_rate, dict(buffer.metadata))


def reconstruction_error_db(
    buffer: AudioBuffer,
    n_fft: int = 2048,
    hop: int | None = None,
) -> float:
    """Identity STFT->ISTFT residual relative to signal RMS, in dB, interior only."""
    fw = STFTFramework(n_fft, hop)
    rec = fw.process(buffer)
    n = buffer.num_samples
    edge = n_fft
    if n > 2 * edge:
        a = buffer.samples[:, edge : n - edge]
        b = rec.samples[:, edge : n - edge]
    else:
        a = buffer.samples
        b = rec.samples
    ref = float(np.sqrt(np.mean(a * a)))
    err = float(np.sqrt(np.mean((a - b) ** 2)))
    if err <= 0.0:
        return -300.0
    if ref <= 0.0:
        return 0.0
    return float(20.0 * np.log10(err / ref))
