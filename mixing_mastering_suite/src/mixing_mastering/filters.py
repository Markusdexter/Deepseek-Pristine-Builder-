"""Biquad filter design (RBJ Audio EQ Cookbook), SOS utilities, and Linkwitz-Riley crossovers."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from enum import Enum

import numpy as np
from numpy.typing import NDArray
from scipy.signal import butter, sosfilt, sosfiltfilt, sosfreqz

from .types import DSPConfigError


class FilterType(str, Enum):
    """Supported second-order biquad filter topologies."""

    LOWPASS = "lowpass"
    HIGHPASS = "highpass"
    BANDPASS = "bandpass"
    NOTCH = "notch"
    ALLPASS = "allpass"
    PEAK = "peak"
    LOWSHELF = "lowshelf"
    HIGHSHELF = "highshelf"


def design_biquad(
    filter_type: FilterType | str,
    freq_hz: float,
    sample_rate: int,
    q: float = 0.7071067811865476,
    gain_db: float = 0.0,
) -> NDArray[np.float64]:
    """Design a single second-order section (SOS) using RBJ Audio EQ Cookbook formulas.

    Returns an ndarray of shape (1, 6) formatted as
    [[b0, b1, b2, 1.0, a1, a2]] suitable for scipy.signal.sosfilt.
    """
    ftype = FilterType(filter_type) if isinstance(filter_type, str) else filter_type
    if sample_rate <= 0:
        raise DSPConfigError(f"sample_rate must be positive, got {sample_rate}")
    nyquist = 0.5 * sample_rate
    if not (0.0 < freq_hz < nyquist):
        raise DSPConfigError(
            f"freq_hz must be in (0, {nyquist:.1f}), got {freq_hz}"
        )
    if q <= 0.0:
        raise DSPConfigError(f"Q factor must be positive, got {q}")

    w0 = 2.0 * np.pi * freq_hz / sample_rate
    cos_w0 = float(np.cos(w0))
    sin_w0 = float(np.sin(w0))
    alpha = sin_w0 / (2.0 * q)
    a_amp = float(10.0 ** (gain_db / 40.0))

    if ftype == FilterType.LOWPASS:
        b0 = (1.0 - cos_w0) * 0.5
        b1 = 1.0 - cos_w0
        b2 = (1.0 - cos_w0) * 0.5
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha

    elif ftype == FilterType.HIGHPASS:
        b0 = (1.0 + cos_w0) * 0.5
        b1 = -(1.0 + cos_w0)
        b2 = (1.0 + cos_w0) * 0.5
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha

    elif ftype == FilterType.BANDPASS:
        b0 = alpha
        b1 = 0.0
        b2 = -alpha
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha

    elif ftype == FilterType.NOTCH:
        b0 = 1.0
        b1 = -2.0 * cos_w0
        b2 = 1.0
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha

    elif ftype == FilterType.ALLPASS:
        b0 = 1.0 - alpha
        b1 = -2.0 * cos_w0
        b2 = 1.0 + alpha
        a0 = 1.0 + alpha
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha

    elif ftype == FilterType.PEAK:
        b0 = 1.0 + alpha * a_amp
        b1 = -2.0 * cos_w0
        b2 = 1.0 - alpha * a_amp
        a0 = 1.0 + alpha / a_amp
        a1 = -2.0 * cos_w0
        a2 = 1.0 - alpha / a_amp

    elif ftype == FilterType.LOWSHELF:
        two_sqrt_a_alpha = 2.0 * np.sqrt(a_amp) * alpha
        b0 = a_amp * ((a_amp + 1.0) - (a_amp - 1.0) * cos_w0 + two_sqrt_a_alpha)
        b1 = 2.0 * a_amp * ((a_amp - 1.0) - (a_amp + 1.0) * cos_w0)
        b2 = a_amp * ((a_amp + 1.0) - (a_amp - 1.0) * cos_w0 - two_sqrt_a_alpha)
        a0 = (a_amp + 1.0) + (a_amp - 1.0) * cos_w0 + two_sqrt_a_alpha
        a1 = -2.0 * ((a_amp - 1.0) + (a_amp + 1.0) * cos_w0)
        a2 = (a_amp + 1.0) + (a_amp - 1.0) * cos_w0 - two_sqrt_a_alpha

    elif ftype == FilterType.HIGHSHELF:
        two_sqrt_a_alpha = 2.0 * np.sqrt(a_amp) * alpha
        b0 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * cos_w0 + two_sqrt_a_alpha)
        b1 = -2.0 * a_amp * ((a_amp - 1.0) + (a_amp + 1.0) * cos_w0)
        b2 = a_amp * ((a_amp + 1.0) + (a_amp - 1.0) * cos_w0 - two_sqrt_a_alpha)
        a0 = (a_amp + 1.0) - (a_amp - 1.0) * cos_w0 + two_sqrt_a_alpha
        a1 = 2.0 * ((a_amp - 1.0) - (a_amp + 1.0) * cos_w0)
        a2 = (a_amp + 1.0) - (a_amp - 1.0) * cos_w0 - two_sqrt_a_alpha

    else:
        raise DSPConfigError(f"Unsupported filter type: {ftype}")

    return np.array([[b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]], dtype=np.float64)


def cascade_sos(sections: Sequence[NDArray[np.float64]]) -> NDArray[np.float64]:
    """Concatenate multiple SOS arrays into a single cascaded SOS matrix."""
    valid = [np.atleast_2d(np.asarray(s, dtype=np.float64)) for s in sections if s.size > 0]
    if not valid:
        return np.array([[1.0, 0.0, 0.0, 1.0, 0.0, 0.0]], dtype=np.float64)
    return np.vstack(valid)


def apply_sos(samples: NDArray[np.float64], sos: NDArray[np.float64]) -> NDArray[np.float64]:
    """Apply a cascaded SOS filter along the last axis (time)."""
    if samples.shape[-1] == 0:
        return samples.copy()
    return np.asarray(sosfilt(sos, samples, axis=-1), dtype=np.float64)


def apply_sos_zero_phase(samples: NDArray[np.float64], sos: NDArray[np.float64]) -> NDArray[np.float64]:
    """Apply a cascaded SOS filter forward-backward for zero phase distortion."""
    if samples.shape[-1] < 16:
        return apply_sos(samples, sos)
    return np.asarray(sosfiltfilt(sos, samples, axis=-1), dtype=np.float64)


def frequency_response(
    sos: NDArray[np.float64],
    sample_rate: int,
    freqs_hz: NDArray[np.float64] | None = None,
    num_points: int = 1024,
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    """Compute magnitude (dB) and phase (radians) response of an SOS cascade.

    Returns (freqs_hz, magnitude_db, phase_rad).
    """
    if freqs_hz is None:
        freqs_hz = np.geomspace(20.0, min(20000.0, 0.495 * sample_rate), num_points)
    w, h = sosfreqz(sos, worN=freqs_hz, fs=sample_rate)
    mag_db = 20.0 * np.log10(np.maximum(np.abs(h), 1e-12))
    phase_rad = np.unwrap(np.angle(h))
    return np.asarray(w, dtype=np.float64), np.asarray(mag_db, dtype=np.float64), np.asarray(phase_rad, dtype=np.float64)


def _design_lr4_pair(
    crossover_hz: float,
    sample_rate: int,
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.float64]]:
    """Design a 4th-order Linkwitz-Riley (24 dB/oct) LP/HP pair and matching 2nd-order allpass.

    Two cascaded 2nd-order Butterworth filters form an LR4 filter (-6 dB at
    crossover, in-phase across all frequencies). The sum LP_LR4(z) + HP_LR4(z)
    has unity magnitude everywhere and equals a 2nd-order Butterworth allpass
    filter AP2(z). Applying AP2(z) to parallel branches keeps multi-band
    crossovers phase-coherent so all bands sum flat to 0 dB.
    """
    nyquist = 0.5 * sample_rate
    if not (0.0 < crossover_hz < nyquist):
        raise DSPConfigError(
            f"Crossover frequency {crossover_hz} Hz must be in (0, {nyquist:.1f}) Hz"
        )
    bw_lp = butter(2, crossover_hz / nyquist, btype="low", output="sos")
    bw_hp = butter(2, crossover_hz / nyquist, btype="high", output="sos")
    lr4_lp = np.vstack([bw_lp, bw_lp])
    lr4_hp = np.vstack([bw_hp, bw_hp])

    # 2nd-order allpass matching LP_LR4 + HP_LR4 phase:
    # For a 2nd-order Butterworth denominator [1, a1, a2], the allpass is [a2, a1, 1] / [1, a1, a2].
    a1 = float(bw_lp[0, 4])
    a2 = float(bw_lp[0, 5])
    ap2 = np.array([[a2, a1, 1.0, 1.0, a1, a2]], dtype=np.float64)
    return lr4_lp, lr4_hp, ap2


@dataclass
class LinkwitzRileyCrossover:
    """Phase-coherent 4th-order Linkwitz-Riley (LR4, 24 dB/oct) multi-band crossover.

    Supports any number of bands N >= 2 defined by N - 1 sorted crossover
    frequencies. Parallel allpass phase alignment ensures that summing all
    output bands reconstructs a flat magnitude response (all-pass, 0.0 dB ripple).
    """

    crossover_freqs: tuple[float, ...]
    sample_rate: int
    adapt_to_nyquist: bool = True

    def __post_init__(self) -> None:
        freqs = tuple(float(f) for f in self.crossover_freqs)
        if self.adapt_to_nyquist and self.sample_rate > 0:
            # Default crossover sets (e.g. 8 kHz) exceed Nyquist at low sample
            # rates such as 8 kHz. Map any crossover at/above 0.45*fs smoothly
            # into (f, 0.45*fs) so the split stays valid and ordered instead of
            # raising. Set adapt_to_nyquist=False to get a strict error instead.
            limit = 0.45 * self.sample_rate
            freqs = tuple(
                f if (f <= 0.0 or f < limit) else limit + (0.045 * self.sample_rate) * (1.0 - np.exp(-(f - limit) / limit)) * 0.9
                for f in freqs
            )
        if len(freqs) < 1:
            raise DSPConfigError("LinkwitzRileyCrossover requires at least one crossover frequency")
        if any(freqs[i] >= freqs[i + 1] for i in range(len(freqs) - 1)):
            raise DSPConfigError(f"Crossover frequencies must be strictly increasing, got {freqs}")
        self.crossover_freqs = freqs
        self._pairs = [_design_lr4_pair(f, self.sample_rate) for f in self.crossover_freqs]

    @property
    def num_bands(self) -> int:
        """Number of output frequency bands."""
        return len(self.crossover_freqs) + 1

    def split(self, samples: NDArray[np.float64]) -> list[NDArray[np.float64]]:
        """Split an audio array (channels, samples) into phase-aligned frequency bands.

        Returns a list of num_bands arrays ordered from lowest to highest frequency.
        """
        arr = np.asarray(samples, dtype=np.float64)
        n_splits = len(self._pairs)
        bands: list[NDArray[np.float64]] = []
        remainder = arr

        for idx in range(n_splits):
            lp_sos, hp_sos, ap_sos = self._pairs[idx]
            low_band = apply_sos(remainder, lp_sos)
            remainder = apply_sos(remainder, hp_sos)
            if idx > 0:
                bands = [apply_sos(b, ap_sos) for b in bands]
            bands.append(low_band)

        bands.append(remainder)
        return bands

    @staticmethod
    def sum_bands(bands: Sequence[NDArray[np.float64]]) -> NDArray[np.float64]:
        """Recombine split bands into a single full-range signal."""
        if not bands:
            raise DSPConfigError("Cannot sum an empty list of bands")
        out = np.zeros_like(bands[0], dtype=np.float64)
        for band in bands:
            out += band
        return out

    def allpass_sum(self, samples: NDArray[np.float64]) -> NDArray[np.float64]:
        """Return the phase-coherent LR4 reconstruction, an all-pass of the input."""
        return self.sum_bands(self.split(samples))
