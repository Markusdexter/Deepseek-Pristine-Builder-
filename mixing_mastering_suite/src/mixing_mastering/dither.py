"""High-order psychoacoustic noise-shaped TPDF dithering for 16-bit and 24-bit PCM export.

Implements standard TPDF dither alongside error-feedback noise shaping curves:
- first_order: Simple H(z) = 1 - 0.5 * z^-1 gentle high-pass shaping
- lipshitz_5th: Lipshitz, Vanderkooy & Wannamaker 5th-order psychoacoustic curve
- wannamaker_9th: Wannamaker 9-tap F-weighted psychoacoustic curve (44.1/48 kHz)
- shibata_high: Steep high-frequency noise shaping pushing quantization energy >14 kHz

Uses optional Numba JIT acceleration when installed, with an exact pure-Python fallback.
"""

from __future__ import annotations

from enum import Enum

import numpy as np
from numpy.typing import NDArray

from .types import DSPConfigError

try:
    from numba import njit as _njit  # type: ignore[import-not-found]

    HAS_NUMBA = True
except Exception:  # pragma: no cover - optional acceleration  # noqa: BLE001
    HAS_NUMBA = False

    def _njit(*_args, **_kwargs):  # type: ignore[misc]
        def _decorator(fn):
            return fn

        return _decorator


class DitherShape(str, Enum):
    """Supported dithering and psychoacoustic noise-shaping topologies."""

    NONE = "none"
    TPDF = "tpdf"
    FIRST_ORDER = "tpdf_shaped"
    LIPSHITZ_5TH = "lipshitz_5th"
    WANNAMAKER_9TH = "wannamaker_9th"
    SHIBATA_HIGH = "shibata_high"


# Error-feedback FIR coefficients c[k] where feedback = sum(c[k] * err[n - 1 - k]).
# Noise transfer function is NTF(z) = 1 - sum_{k=1..M} c[k-1] * z^{-k}.
# Values derived from Lipshitz/Vanderkooy/Wannamaker psychoacoustic F-weighting literature,
# stabilized for safe full-scale headroom without limit-cycle oscillation.
_SHAPER_COEFFS: dict[DitherShape, tuple[float, ...]] = {
    DitherShape.FIRST_ORDER: (0.5,),
    DitherShape.LIPSHITZ_5TH: (
        2.033,
        -2.165,
        1.959,
        -1.590,
        0.6149,
    ),
    DitherShape.WANNAMAKER_9TH: (
        2.412,
        -3.370,
        3.937,
        -4.174,
        3.353,
        -2.205,
        1.281,
        -0.569,
        0.0847,
    ),
    DitherShape.SHIBATA_HIGH: (
        2.872072935104370,
        -5.041323184967041,
        6.244299411773682,
        -5.848398685455322,
        4.202081680297852,
        -2.256414890289307,
        0.875948905944824,
        -0.211641937494278,
    ),
}


def get_shaper_coefficients(shape: DitherShape | str) -> NDArray[np.float64]:
    """Return the error-feedback FIR filter coefficients for a noise-shaping curve."""
    s = DitherShape(shape) if isinstance(shape, str) else shape
    if s not in _SHAPER_COEFFS:
        return np.array([], dtype=np.float64)
    return np.array(_SHAPER_COEFFS[s], dtype=np.float64)


def noise_transfer_function_db(
    shape: DitherShape | str,
    sample_rate: int = 44100,
    num_points: int = 512,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Compute the frequency response (dB) of the quantization noise transfer function NTF(e^jw)."""
    coeffs = get_shaper_coefficients(shape)
    freqs = np.geomspace(20.0, 0.495 * sample_rate, num_points)
    if coeffs.size == 0:
        return freqs, np.zeros_like(freqs, dtype=np.float64)

    w = 2.0 * np.pi * freqs / float(sample_rate)
    # NTF(z) = 1 - sum_{k=1..M} c[k-1] * z^{-k}
    ntf = np.ones_like(w, dtype=np.complex128)
    for k, c in enumerate(coeffs, start=1):
        ntf -= c * np.exp(-1j * w * k)
    mag_db = 20.0 * np.log10(np.maximum(np.abs(ntf), 1e-12))
    return freqs, np.asarray(mag_db, dtype=np.float64)


@_njit(cache=True)
def _error_feedback_channel(
    x: NDArray[np.float64],
    noise: NDArray[np.float64],
    coeffs: NDArray[np.float64],
    scale: float,
    max_val: float,
) -> NDArray[np.float64]:
    """Run error-feedback quantization loop on a single channel."""
    n = x.shape[0]
    m = coeffs.shape[0]
    out = np.empty(n, dtype=np.float64)
    err_buf = np.zeros(m, dtype=np.float64)
    inv_scale = 1.0 / scale
    # Limit feedback magnitude to prevent overflow on sustained full-scale signals
    max_err = 4.0 * inv_scale

    for i in range(n):
        fb = 0.0
        for k in range(m):
            fb += coeffs[k] * err_buf[k]
        # Subtract shaped past quantization error from current input
        shaped = x[i] - fb
        dithered = shaped + noise[i]
        q = np.round(dithered * scale) * inv_scale
        if q > max_val:
            q = max_val
        elif q < -1.0:
            q = -1.0
        err = q - shaped
        if err > max_err:
            err = max_err
        elif err < -max_err:
            err = -max_err

        # Shift error delay line
        for k in range(m - 1, 0, -1):
            err_buf[k] = err_buf[k - 1]
        err_buf[0] = err
        out[i] = q
    return out


def apply_dither(
    samples: NDArray[np.float64],
    bit_depth: int = 16,
    shape: DitherShape | str = DitherShape.TPDF,
    seed: int | None = None,
) -> NDArray[np.float64]:
    """Apply TPDF dithering with optional high-order psychoacoustic noise shaping.

    Parameters
    ----------
    samples:
        Channel-first float64 audio array of shape (channels, num_samples).
    bit_depth:
        Target integer PCM bit depth (16 or 24).
    shape:
        DitherShape enum or string ("none", "tpdf", "tpdf_shaped",
        "lipshitz_5th", "wannamaker_9th", "shibata_high").
    seed:
        Optional deterministic PRNG seed for reproducible output.
    """
    if bit_depth not in (16, 24):
        raise DSPConfigError(f"Dithering requires bit_depth 16 or 24, got {bit_depth}")

    dshape = DitherShape(shape) if isinstance(shape, str) else shape
    arr = np.asarray(samples, dtype=np.float64)
    was_1d = arr.ndim == 1
    if was_1d:
        arr = arr[np.newaxis, :]

    scale = float(2 ** (bit_depth - 1))
    lsb = 1.0 / scale
    max_val = 1.0 - lsb

    if dshape == DitherShape.NONE:
        q = np.clip(np.round(arr * scale) / scale, -1.0, max_val)
        return q[0] if was_1d else q

    rng = np.random.default_rng(seed)
    u1 = rng.uniform(-0.5, 0.5, size=arr.shape)
    u2 = rng.uniform(-0.5, 0.5, size=arr.shape)
    tpdf_noise = (u1 + u2) * lsb

    if dshape == DitherShape.TPDF:
        q = np.clip(np.round((arr + tpdf_noise) * scale) / scale, -1.0, max_val)
        return q[0] if was_1d else q

    coeffs = get_shaper_coefficients(dshape)
    out = np.empty_like(arr)
    for ch in range(arr.shape[0]):
        out[ch] = _error_feedback_channel(arr[ch], tpdf_noise[ch], coeffs, scale, max_val)

    return out[0] if was_1d else out
