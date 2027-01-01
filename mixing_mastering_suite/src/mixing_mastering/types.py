"""Core audio data structures and exception hierarchy for the mixing & mastering suite."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

# Numerical floor used for safe dB conversions (~ -240 dBFS)
EPSILON: float = 1e-12
MIN_DB: float = -240.0


class AudioError(Exception):
    """Base exception for all mixing and mastering errors."""


class AudioIOError(AudioError):
    """Raised when reading, writing, or probing an audio file fails."""


class DSPConfigError(AudioError):
    """Raised when a DSP processor receives invalid parameters."""


class PresetError(AudioError):
    """Raised when a preset cannot be found, parsed, or validated."""


def db_to_linear(db: float | NDArray[np.float64]) -> float | NDArray[np.float64]:
    """Convert decibels to linear amplitude gain."""
    if isinstance(db, np.ndarray):
        return np.power(10.0, np.asarray(db, dtype=np.float64) / 20.0)
    return float(10.0 ** (db / 20.0))


def linear_to_db(
    linear: float | NDArray[np.float64],
    floor_db: float = MIN_DB,
) -> float | NDArray[np.float64]:
    """Convert linear amplitude to decibels with a safe floor."""
    min_lin = 10.0 ** (floor_db / 20.0)
    if isinstance(linear, np.ndarray):
        return 20.0 * np.log10(np.maximum(np.abs(linear), min_lin))
    return float(20.0 * np.log10(max(abs(linear), min_lin)))


@dataclass
class AudioBuffer:
    """In-memory multi-channel audio container using 64-bit floating-point samples.

    Samples are always stored in channel-first layout with shape
    (num_channels, num_samples) and dtype np.float64.
    """

    samples: NDArray[np.float64]
    sample_rate: int
    metadata: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.sample_rate <= 0:
            raise DSPConfigError(f"sample_rate must be positive, got {self.sample_rate}")
        arr = np.asarray(self.samples, dtype=np.float64)
        if arr.ndim == 1:
            arr = arr[np.newaxis, :]
        elif arr.ndim != 2:
            raise DSPConfigError(
                f"AudioBuffer expects 1D or 2D array, got shape {arr.shape}"
            )
        if arr.shape[0] == 0:
            raise DSPConfigError("AudioBuffer must have at least one channel")
        if arr.size and not np.all(np.isfinite(arr)):
            bad = int(np.size(arr) - np.count_nonzero(np.isfinite(arr)))
            raise DSPConfigError(
                f"AudioBuffer contains {bad} non-finite sample(s) (NaN or inf); "
                "repair the source before processing"
            )
        self.samples = np.ascontiguousarray(arr, dtype=np.float64)

    @property
    def num_channels(self) -> int:
        """Number of audio channels."""
        return int(self.samples.shape[0])

    @property
    def num_samples(self) -> int:
        """Number of samples per channel."""
        return int(self.samples.shape[1])

    @property
    def duration(self) -> float:
        """Duration in seconds."""
        return float(self.num_samples / self.sample_rate)

    @property
    def is_mono(self) -> bool:
        """True if the buffer has a single channel."""
        return self.num_channels == 1

    @property
    def is_stereo(self) -> bool:
        """True if the buffer has two channels."""
        return self.num_channels == 2

    def copy(self) -> AudioBuffer:
        """Return a deep copy of this AudioBuffer."""
        return AudioBuffer(
            samples=self.samples.copy(),
            sample_rate=self.sample_rate,
            metadata=dict(self.metadata),
        )

    def to_mono(self) -> AudioBuffer:
        """Downmix all channels equally to a 1-channel buffer."""
        if self.is_mono:
            return self.copy()
        mono = np.mean(self.samples, axis=0, keepdims=True)
        return AudioBuffer(samples=mono, sample_rate=self.sample_rate, metadata=dict(self.metadata))

    def to_stereo(self) -> AudioBuffer:
        """Convert mono to dual-mono stereo, or downmix >2 channels to stereo."""
        if self.is_stereo:
            return self.copy()
        if self.is_mono:
            stereo = np.vstack([self.samples[0], self.samples[0]])
            return AudioBuffer(samples=stereo, sample_rate=self.sample_rate, metadata=dict(self.metadata))
        left = self.samples[0].copy()
        right = self.samples[1].copy()
        if self.num_channels >= 3:
            center = self.samples[2] * (1.0 / np.sqrt(2.0))
            left += center
            right += center
        if self.num_channels >= 5:
            left += self.samples[3] * (1.0 / np.sqrt(2.0))
            right += self.samples[4] * (1.0 / np.sqrt(2.0))
        stereo = np.vstack([left, right])
        return AudioBuffer(samples=stereo, sample_rate=self.sample_rate, metadata=dict(self.metadata))

    def peak_linear(self) -> float:
        """Return maximum absolute sample value across all channels."""
        if self.num_samples == 0:
            return 0.0
        return float(np.max(np.abs(self.samples)))

    def peak_db(self) -> float:
        """Return sample peak level in dBFS."""
        return float(linear_to_db(self.peak_linear()))

    def rms_linear(self) -> float:
        """Return overall RMS amplitude across all channels."""
        if self.num_samples == 0:
            return 0.0
        return float(np.sqrt(np.mean(self.samples ** 2)))

    def rms_db(self) -> float:
        """Return overall RMS level in dBFS."""
        return float(linear_to_db(self.rms_linear()))

    def apply_gain_db(self, gain_db: float) -> AudioBuffer:
        """Return a new AudioBuffer scaled by gain_db."""
        gain = float(db_to_linear(gain_db))
        return AudioBuffer(
            samples=self.samples * gain,
            sample_rate=self.sample_rate,
            metadata=dict(self.metadata),
        )

    def remove_dc_offset(self) -> AudioBuffer:
        """Subtract per-channel DC mean from the signal."""
        if self.num_samples == 0:
            return self.copy()
        means = np.mean(self.samples, axis=1, keepdims=True)
        return AudioBuffer(
            samples=self.samples - means,
            sample_rate=self.sample_rate,
            metadata=dict(self.metadata),
        )

    def normalize_peak(self, target_db: float = -1.0) -> AudioBuffer:
        """Normalize sample peak to target_db dBFS."""
        peak = self.peak_linear()
        if peak <= EPSILON:
            return self.copy()
        target_lin = float(db_to_linear(target_db))
        return AudioBuffer(
            samples=self.samples * (target_lin / peak),
            sample_rate=self.sample_rate,
            metadata=dict(self.metadata),
        )

    def slice_seconds(self, start_s: float, end_s: float | None = None) -> AudioBuffer:
        """Return a time-sliced copy from start_s to end_s seconds."""
        start_idx = max(0, round(start_s * self.sample_rate))
        end_idx = self.num_samples if end_s is None else min(self.num_samples, round(end_s * self.sample_rate))
        if end_idx < start_idx:
            raise DSPConfigError(f"Invalid slice range: start_s={start_s}, end_s={end_s}")
        return AudioBuffer(
            samples=self.samples[:, start_idx:end_idx].copy(),
            sample_rate=self.sample_rate,
            metadata=dict(self.metadata),
        )
