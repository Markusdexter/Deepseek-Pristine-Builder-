"""Audio file I/O, polyphase resampling, channel conversion, and TPDF dithering."""

from __future__ import annotations

from dataclasses import dataclass
from math import gcd
from pathlib import Path
from typing import Literal

import numpy as np
import soundfile as sf
from numpy.typing import NDArray
from scipy.signal import resample_poly

from .dither import DitherShape, apply_dither
from .types import AudioBuffer, AudioIOError, DSPConfigError

BitDepth = Literal[16, 24, 32]
DitherMode = Literal["none", "tpdf", "tpdf_shaped", "lipshitz_5th", "wannamaker_9th", "shibata_high"]


@dataclass(frozen=True)
class AudioFileInfo:
    """Metadata returned by probing an audio file on disk."""

    path: str
    sample_rate: int
    channels: int
    frames: int
    duration: float
    format: str
    subtype: str


def probe_audio(path: str | Path) -> AudioFileInfo:
    """Inspect audio file metadata without decoding all samples."""
    file_path = Path(path)
    if not file_path.exists():
        raise AudioIOError(f"Audio file not found: {file_path}")
    try:
        info = sf.info(str(file_path))
    except Exception as exc:
        raise AudioIOError(f"Failed to probe audio file '{file_path}': {exc}") from exc
    return AudioFileInfo(
        path=str(file_path),
        sample_rate=int(info.samplerate),
        channels=int(info.channels),
        frames=int(info.frames),
        duration=float(info.duration),
        format=str(info.format),
        subtype=str(info.subtype),
    )


def resample_audio(buffer: AudioBuffer, target_sample_rate: int) -> AudioBuffer:
    """High-quality polyphase resampling to target_sample_rate Hz."""
    if target_sample_rate <= 0:
        raise DSPConfigError(f"target_sample_rate must be positive, got {target_sample_rate}")
    if target_sample_rate == buffer.sample_rate or buffer.num_samples == 0:
        return buffer.copy()

    divisor = gcd(target_sample_rate, buffer.sample_rate)
    up = target_sample_rate // divisor
    down = buffer.sample_rate // divisor

    if up > 2000 or down > 2000:
        scale = 2000 / max(up, down)
        up = max(1, int(round(up * scale)))
        down = max(1, int(round(down * scale)))

    resampled_channels = [
        resample_poly(buffer.samples[ch], up=up, down=down).astype(np.float64, copy=False)
        for ch in range(buffer.num_channels)
    ]
    out = np.vstack(resampled_channels)
    meta = dict(buffer.metadata)
    meta["resampled_from"] = buffer.sample_rate
    return AudioBuffer(samples=out, sample_rate=target_sample_rate, metadata=meta)


def apply_tpdf_dither(
    samples: NDArray[np.float64],
    bit_depth: int = 16,
    noise_shaping: bool = False,
    seed: int | None = None,
) -> NDArray[np.float64]:
    """Apply Triangular Probability Density Function (TPDF) dither for bit-depth reduction.

    TPDF dither adds the sum of two independent uniform random variables in
    [-0.5 LSB, +0.5 LSB] (total peak-to-peak 2 LSB), eliminating quantization
    harmonic distortion. When noise_shaping is enabled, a first-order
    error-feedback filter pushes quantization noise toward Nyquist where human
    hearing is less sensitive.
    """
    if bit_depth not in (16, 24):
        raise DSPConfigError(f"TPDF dither is supported for 16 or 24 bits, got {bit_depth}")

    rng = np.random.default_rng(seed)
    scale = float(2 ** (bit_depth - 1))
    lsb = 1.0 / scale

    arr = np.asarray(samples, dtype=np.float64)
    u1 = rng.uniform(-0.5, 0.5, size=arr.shape)
    u2 = rng.uniform(-0.5, 0.5, size=arr.shape)
    tpdf_noise = (u1 + u2) * lsb

    if not noise_shaping:
        dithered = arr + tpdf_noise
        quantized = np.round(dithered * scale) / scale
        return np.clip(quantized, -1.0, 1.0 - lsb)

    # First-order high-pass noise shaping (error feedback)
    out = np.empty_like(arr)
    max_val = 1.0 - lsb
    for ch in range(arr.shape[0]):
        x = arr[ch]
        n = tpdf_noise[ch]
        y = out[ch]
        err = 0.0
        for i in range(x.shape[0]):
            v = x[i] - 0.5 * err + n[i]
            q = round(v * scale) / scale
            if q > max_val:
                q = max_val
            elif q < -1.0:
                q = -1.0
            err = q - (x[i] - 0.5 * err)
            y[i] = q
    return out


def load_audio(
    path: str | Path,
    target_sample_rate: int | None = None,
    mono: bool = False,
    ensure_stereo: bool = False,
) -> AudioBuffer:
    """Load an audio file (WAV, FLAC, OGG, AIFF, etc.) into an AudioBuffer.

    Parameters
    ----------
    path:
        Path to the audio file.
    target_sample_rate:
        If provided and different from the file's sample rate, resample cleanly.
    mono:
        Downmix to single-channel mono if True.
    ensure_stereo:
        Convert to 2-channel stereo if True (ignored if mono is True).
    """
    file_path = Path(path)
    if not file_path.exists():
        raise AudioIOError(f"Audio file not found: {file_path}")

    try:
        data, sr = sf.read(str(file_path), dtype="float64", always_2d=True)
        info = sf.info(str(file_path))
    except Exception as exc:
        raise AudioIOError(f"Failed to read audio file '{file_path}': {exc}") from exc

    # soundfile returns (num_samples, num_channels); transpose to channel-first
    samples = np.ascontiguousarray(data.T, dtype=np.float64)
    buf = AudioBuffer(
        samples=samples,
        sample_rate=int(sr),
        metadata={
            "source_path": str(file_path),
            "source_format": str(info.format),
            "source_subtype": str(info.subtype),
        },
    )

    if target_sample_rate is not None and target_sample_rate != buf.sample_rate:
        buf = resample_audio(buf, target_sample_rate)

    if mono:
        buf = buf.to_mono()
    elif ensure_stereo:
        buf = buf.to_stereo()

    return buf


def _resolve_subtype(file_path: Path, bit_depth: BitDepth, float_output: bool) -> str | None:
    """Choose an appropriate libsndfile subtype for the output extension and bit depth."""
    ext = file_path.suffix.lower()
    if ext in (".ogg", ".opus"):
        return None
    if ext == ".flac":
        if bit_depth == 16:
            return "PCM_16"
        return "PCM_24"
    if float_output or bit_depth == 32:
        return "FLOAT"
    if bit_depth == 24:
        return "PCM_24"
    return "PCM_16"


def save_audio(
    buffer: AudioBuffer,
    path: str | Path,
    bit_depth: BitDepth = 24,
    dither: DitherMode = "tpdf",
    float_output: bool = False,
    clip_to_full_scale: bool = True,
    dither_seed: int | None = None,
) -> Path:
    """Write an AudioBuffer to disk with optional TPDF dithering.

    Parameters
    ----------
    buffer:
        Audio data to export.
    path:
        Destination file path (parent directories are created automatically).
    bit_depth:
        Output bit depth: 16, 24, or 32 (32-bit writes IEEE float).
    dither:
        Dither mode applied when writing 16-bit or 24-bit integer PCM:
        "none", "tpdf", or "tpdf_shaped".
    float_output:
        Force 32-bit IEEE float output (disables integer dithering).
    clip_to_full_scale:
        Clamp samples to [-1.0, 1.0] before encoding to prevent wrap-around.
    dither_seed:
        Optional RNG seed for reproducible dithering in tests.
    """
    file_path = Path(path)
    file_path.parent.mkdir(parents=True, exist_ok=True)

    out_samples = buffer.samples.copy()
    if clip_to_full_scale:
        out_samples = np.clip(out_samples, -1.0, 1.0)

    subtype = _resolve_subtype(file_path, bit_depth=bit_depth, float_output=float_output)

    if subtype in ("PCM_16", "PCM_24") and dither != "none":
        target_bits = 16 if subtype == "PCM_16" else 24
        out_samples = apply_dither(
            out_samples,
            bit_depth=target_bits,
            shape=DitherShape(dither),
            seed=dither_seed,
        )

    try:
        sf.write(
            str(file_path),
            out_samples.T,
            samplerate=buffer.sample_rate,
            subtype=subtype,
        )
    except Exception as exc:
        raise AudioIOError(f"Failed to write audio file '{file_path}': {exc}") from exc

    return file_path
