"""Seeded deterministic test signal pack and SHA-256 manifest utilities (B5).

Generates reproducible studio test stems for contract verification, regression
testing, and end-to-end mastering benchmarks:
- sine, log_sweep, impulse, white_noise, pink_noise
- percussive_loop, harmonic_resonances, evolving_texture
- clipped_sine, sine_plus_clicks, hum_50_60hz, dc_offset_signal
- polarity_flipped_stereo, decorrelated_stereo
- ebu_3341_synthetic_stereo_23lufs, ebu_3341_synthetic_gated_23lufs
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from .io import save_audio
from .types import AudioBuffer, DSPConfigError, db_to_linear


def _time_axis(duration_s: float, sample_rate: int) -> NDArray[np.float64]:
    if duration_s <= 0.0:
        raise DSPConfigError(f"duration_s must be > 0, got {duration_s}")
    if sample_rate <= 0:
        raise DSPConfigError(f"sample_rate must be > 0, got {sample_rate}")
    n = max(1, round(duration_s * sample_rate))
    return np.arange(n, dtype=np.float64) / float(sample_rate)


def _to_channels(mono: NDArray[np.float64], channels: int) -> NDArray[np.float64]:
    if channels == 1:
        return mono[np.newaxis, :].astype(np.float64)
    return np.tile(mono[np.newaxis, :], (channels, 1)).astype(np.float64)


def gen_sine(
    freq_hz: float = 997.0,
    duration_s: float = 2.0,
    sample_rate: int = 48000,
    peak_dbfs: float = -6.0,
    channels: int = 2,
    phase_rad: float = 0.0,
) -> AudioBuffer:
    """Generate a pure sine wave at the given frequency and peak level."""
    t = _time_axis(duration_s, sample_rate)
    amp = db_to_linear(peak_dbfs)
    x = amp * np.sin(2.0 * np.pi * freq_hz * t + phase_rad)
    return AudioBuffer(_to_channels(x, channels), sample_rate, {"signal": "sine", "freq_hz": freq_hz})


def gen_log_sweep(
    f_start_hz: float = 20.0,
    f_end_hz: float = 20000.0,
    duration_s: float = 3.0,
    sample_rate: int = 48000,
    peak_dbfs: float = -6.0,
    channels: int = 2,
) -> AudioBuffer:
    """Generate an exponential (logarithmic) sine sweep from f_start_hz to f_end_hz."""
    t = _time_axis(duration_s, sample_rate)
    f1 = max(1.0, float(f_start_hz))
    f2 = min(float(f_end_hz), 0.49 * sample_rate)
    k = np.log(f2 / f1) / duration_s
    phase = 2.0 * np.pi * f1 * (np.exp(k * t) - 1.0) / k
    amp = db_to_linear(peak_dbfs)
    x = amp * np.sin(phase)
    return AudioBuffer(_to_channels(x, channels), sample_rate, {"signal": "log_sweep"})


def gen_impulse(
    duration_s: float = 0.5,
    sample_rate: int = 48000,
    offset_samples: int = 0,
    amplitude: float = 1.0,
    channels: int = 2,
) -> AudioBuffer:
    """Generate a unit impulse at offset_samples."""
    n = max(1, round(duration_s * sample_rate))
    x = np.zeros(n, dtype=np.float64)
    idx = min(max(0, offset_samples), n - 1)
    x[idx] = float(amplitude)
    return AudioBuffer(_to_channels(x, channels), sample_rate, {"signal": "impulse", "offset": idx})


def gen_white_noise(
    duration_s: float = 2.0,
    sample_rate: int = 48000,
    rms_dbfs: float = -18.0,
    channels: int = 2,
    seed: int = 42,
) -> AudioBuffer:
    """Generate seeded Gaussian white noise normalized to rms_dbfs."""
    rng = np.random.default_rng(seed)
    n = max(1, round(duration_s * sample_rate))
    raw = rng.standard_normal((channels, n))
    rms = float(np.sqrt(np.mean(raw * raw))) + 1e-12
    target_rms = db_to_linear(rms_dbfs)
    samples = np.clip(raw * (target_rms / rms), -0.999, 0.999)
    return AudioBuffer(samples, sample_rate, {"signal": "white_noise", "seed": seed})


def gen_pink_noise(
    duration_s: float = 3.0,
    sample_rate: int = 48000,
    rms_dbfs: float = -18.0,
    channels: int = 2,
    seed: int = 42,
) -> AudioBuffer:
    """Generate seeded 1/f (-3 dB/octave) pink noise via exact FFT spectral shaping."""
    rng = np.random.default_rng(seed)
    n = max(1, round(duration_s * sample_rate))
    freqs = np.fft.rfftfreq(n, d=1.0 / sample_rate)
    scale = np.ones_like(freqs)
    nz = freqs > 0.0
    scale[nz] = 1.0 / np.sqrt(freqs[nz])
    scale[0] = 0.0

    out = np.empty((channels, n), dtype=np.float64)
    for ch in range(channels):
        w = rng.standard_normal(n)
        spec = np.fft.rfft(w) * scale
        out[ch] = np.fft.irfft(spec, n=n)

    rms = float(np.sqrt(np.mean(out * out))) + 1e-12
    target_rms = db_to_linear(rms_dbfs)
    out = np.clip(out * (target_rms / rms), -0.999, 0.999)
    return AudioBuffer(out, sample_rate, {"signal": "pink_noise", "seed": seed})


def gen_percussive_loop(
    duration_s: float = 4.0,
    sample_rate: int = 48000,
    bpm: float = 120.0,
    seed: int = 42,
) -> AudioBuffer:
    """Generate a deterministic stereo drum/percussive loop (kick + snare + hats)."""
    rng = np.random.default_rng(seed)
    t = _time_axis(duration_s, sample_rate)
    n = t.shape[0]
    beat_s = 60.0 / bpm
    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)

    beat_idx = 0
    while beat_idx * beat_s < duration_s:
        start = round(beat_idx * beat_s * sample_rate)
        k_len = min(round(0.22 * sample_rate), n - start)
        if k_len > 0:
            tk = np.arange(k_len, dtype=np.float64) / sample_rate
            f_inst = 48.0 + 110.0 * np.exp(-tk / 0.025)
            phase = 2.0 * np.pi * np.cumsum(f_inst) / sample_rate
            kick = 0.55 * np.sin(phase) * np.exp(-tk / 0.07)
            left[start : start + k_len] += kick
            right[start : start + k_len] += kick

        if beat_idx % 2 == 1:
            s_len = min(round(0.18 * sample_rate), n - start)
            if s_len > 0:
                ts = np.arange(s_len, dtype=np.float64) / sample_rate
                body = 0.25 * np.sin(2.0 * np.pi * 190.0 * ts) * np.exp(-ts / 0.04)
                noise_l = 0.22 * rng.standard_normal(s_len) * np.exp(-ts / 0.06)
                noise_r = 0.22 * rng.standard_normal(s_len) * np.exp(-ts / 0.06)
                left[start : start + s_len] += body + noise_l
                right[start : start + s_len] += body + noise_r
        beat_idx += 1

    eighth = beat_s * 0.5
    e_idx = 0
    while e_idx * eighth < duration_s:
        start = round(e_idx * eighth * sample_rate)
        h_len = min(round(0.05 * sample_rate), n - start)
        if h_len > 0:
            th = np.arange(h_len, dtype=np.float64) / sample_rate
            raw = rng.standard_normal(h_len)
            hp = np.diff(raw, prepend=0.0)
            hat = 0.12 * hp * np.exp(-th / 0.015)
            left[start : start + h_len] += 0.7 * hat
            right[start : start + h_len] += 1.0 * hat
        e_idx += 1

    samples = np.vstack([left, right])
    peak = float(np.max(np.abs(samples))) + 1e-12
    samples = samples * (0.7 / peak)
    return AudioBuffer(samples, sample_rate, {"signal": "percussive_loop", "bpm": bpm, "seed": seed})


def gen_harmonic_resonances(
    duration_s: float = 3.0,
    sample_rate: int = 48000,
    fundamental_hz: float = 110.0,
    resonance_hz: float = 2850.0,
    seed: int = 42,
) -> AudioBuffer:
    """Generate a rich harmonic pad with an injected narrowband resonance."""
    t = _time_axis(duration_s, sample_rate)
    base = np.zeros_like(t)
    for k in range(1, 14):
        base += (0.25 / k) * np.sin(2.0 * np.pi * (fundamental_hz * k) * t)
    res = 0.18 * np.sin(2.0 * np.pi * resonance_hz * t)
    left = base + res
    right = base * 0.96 + res * 1.04
    samples = np.vstack([left, right])
    peak = float(np.max(np.abs(samples))) + 1e-12
    samples *= 0.5 / peak
    return AudioBuffer(
        samples, sample_rate, {"signal": "harmonic_resonances", "resonance_hz": resonance_hz, "seed": seed}
    )


def gen_evolving_texture(
    duration_s: float = 3.0,
    sample_rate: int = 48000,
    seed: int = 42,
) -> AudioBuffer:
    """Generate an evolving stereo noise + harmonic texture with slow amplitude envelope."""
    pink = gen_pink_noise(duration_s, sample_rate, rms_dbfs=-20.0, channels=2, seed=seed)
    t = _time_axis(duration_s, sample_rate)
    env = 0.4 + 0.6 * (0.5 - 0.5 * np.cos(2.0 * np.pi * t / duration_s))
    pad = 0.15 * np.sin(2.0 * np.pi * 220.0 * t) + 0.08 * np.sin(2.0 * np.pi * 330.0 * t)
    samples = pink.samples * env[np.newaxis, :] + pad[np.newaxis, :] * env[np.newaxis, :]
    return AudioBuffer(samples, sample_rate, {"signal": "evolving_texture", "seed": seed})


def gen_clipped_sine(
    freq_hz: float = 440.0,
    duration_s: float = 1.0,
    sample_rate: int = 48000,
    clip_threshold: float = 0.5,
    drive_amplitude: float = 0.9,
    channels: int = 2,
) -> AudioBuffer:
    """Generate a hard-clipped sine wave for de-clipper verification."""
    t = _time_axis(duration_s, sample_rate)
    raw = drive_amplitude * np.sin(2.0 * np.pi * freq_hz * t)
    clipped = np.clip(raw, -clip_threshold, clip_threshold)
    return AudioBuffer(
        _to_channels(clipped, channels),
        sample_rate,
        {"signal": "clipped_sine", "clip_threshold": clip_threshold, "drive_amplitude": drive_amplitude},
    )


def gen_sine_plus_clicks(
    freq_hz: float = 440.0,
    duration_s: float = 1.0,
    sample_rate: int = 48000,
    num_clicks: int = 6,
    click_amplitude: float = 0.95,
    seed: int = 42,
) -> AudioBuffer:
    """Generate a clean sine wave corrupted by impulsive clicks."""
    rng = np.random.default_rng(seed)
    buf = gen_sine(freq_hz=freq_hz, duration_s=duration_s, sample_rate=sample_rate, peak_dbfs=-14.0, channels=2)
    samples = buf.samples.copy()
    n = samples.shape[1]
    margin = max(200, round(0.05 * sample_rate))
    positions = rng.integers(margin, max(margin + 1, n - margin), size=num_clicks)
    for pos in positions:
        sign = 1.0 if rng.random() >= 0.5 else -1.0
        samples[:, int(pos)] = sign * click_amplitude
    return AudioBuffer(samples, sample_rate, {"signal": "sine_plus_clicks", "seed": seed})


def gen_hum_signal(
    duration_s: float = 2.0,
    sample_rate: int = 48000,
    hum_hz: float = 50.0,
    signal_hz: float = 1000.0,
) -> AudioBuffer:
    """Generate a 1 kHz test tone contaminated with 50/60 Hz mains hum and harmonics."""
    t = _time_axis(duration_s, sample_rate)
    clean = 0.25 * np.sin(2.0 * np.pi * signal_hz * t)
    hum = (
        0.18 * np.sin(2.0 * np.pi * hum_hz * t)
        + 0.09 * np.sin(2.0 * np.pi * (2.0 * hum_hz) * t)
        + 0.05 * np.sin(2.0 * np.pi * (3.0 * hum_hz) * t)
    )
    return AudioBuffer(_to_channels(clean + hum, 2), sample_rate, {"signal": "hum", "hum_hz": hum_hz})


def gen_dc_offset_signal(
    duration_s: float = 3.0,
    sample_rate: int = 48000,
    dc_offset: float = 0.25,
    tone_hz: float = 1000.0,
) -> AudioBuffer:
    """Generate a 1 kHz sine with an explicit DC offset."""
    t = _time_axis(duration_s, sample_rate)
    x = 0.25 * np.sin(2.0 * np.pi * tone_hz * t) + dc_offset
    return AudioBuffer(_to_channels(x, 2), sample_rate, {"signal": "dc_offset", "dc_offset": dc_offset})


def gen_polarity_flipped_stereo(
    duration_s: float = 2.0,
    sample_rate: int = 48000,
    seed: int = 42,
) -> AudioBuffer:
    """Generate a stereo signal whose right channel is polarity-inverted relative to left."""
    mono = gen_pink_noise(duration_s, sample_rate, rms_dbfs=-16.0, channels=1, seed=seed).samples[0]
    samples = np.vstack([mono, -mono])
    return AudioBuffer(samples, sample_rate, {"signal": "polarity_flipped_stereo", "seed": seed})


def gen_decorrelated_stereo(
    duration_s: float = 2.0,
    sample_rate: int = 48000,
    seed: int = 42,
) -> AudioBuffer:
    """Generate two independent, near-zero-correlation stereo channels."""
    left = gen_pink_noise(duration_s, sample_rate, rms_dbfs=-18.0, channels=1, seed=seed).samples[0]
    right = gen_pink_noise(duration_s, sample_rate, rms_dbfs=-18.0, channels=1, seed=seed + 999).samples[0]
    return AudioBuffer(np.vstack([left, right]), sample_rate, {"signal": "decorrelated_stereo", "seed": seed})


def gen_ebu3341_synthetic_stereo_23lufs(
    duration_s: float = 5.0,
    sample_rate: int = 48000,
) -> AudioBuffer:
    """Generate a synthetic EBU Tech 3341 equivalent: stereo 997 Hz sine at -23.0 LUFS.

    BS.1770 K-weighting gain at 997 Hz is ~+0.691 dB, which cancels the -0.691
    offset. A stereo sine of peak amplitude A has mean-square per channel A^2 / 2,
    so total weighted energy is A^2 * 10^(0.691/10). Hence
    LUFS = -0.691 + 0.691 + 20*log10(A) = 20*log10(A): a stereo 997 Hz sine
    reads its peak level in LUFS, so A = 10^(-23.0 / 20).
    """
    t = _time_axis(duration_s, sample_rate)
    amp = 10.0 ** (-23.0 / 20.0)
    x = amp * np.sin(2.0 * np.pi * 997.0 * t)
    return AudioBuffer(
        np.vstack([x, x]),
        sample_rate,
        {"signal": "ebu3341_synthetic_23lufs", "note": "Synthetic EBU 3341 equivalent (official WAV not bundled)"},
    )


def gen_ebu3341_synthetic_gated_23lufs(
    sample_rate: int = 48000,
    tone_duration_s: float = 20.0,
) -> AudioBuffer:
    """Generate a synthetic EBU 3341 gating sequence: -23 LUFS tone flanked by silence.

    The 400 ms gating blocks that straddle the silence/tone edges are partly
    silent yet survive the relative gate, which biases the reading low by an
    amount inversely proportional to tone length (~0.4 LU for a 3 s tone,
    ~0.06 LU for 20 s). A 20 s tone keeps the result within -23.0 +/- 0.1 LUFS.
    """
    tone = gen_ebu3341_synthetic_stereo_23lufs(duration_s=tone_duration_s, sample_rate=sample_rate).samples
    silence = np.zeros((2, round(2.0 * sample_rate)), dtype=np.float64)
    samples = np.concatenate([silence, tone, silence], axis=1)
    return AudioBuffer(
        samples,
        sample_rate,
        {"signal": "ebu3341_synthetic_gated_23lufs", "note": "Synthetic EBU 3341 gated equivalent"},
    )


@dataclass(frozen=True)
class SignalManifestEntry:
    """Metadata and SHA-256 integrity hash for one test signal."""

    name: str
    filename: str
    sample_rate: int
    channels: int
    num_samples: int
    duration_s: float
    sha256: str
    params: dict[str, Any]


def buffer_sha256(buffer: AudioBuffer) -> str:
    """Return a deterministic SHA-256 hex digest of an AudioBuffer's float64 samples."""
    arr = np.ascontiguousarray(buffer.samples, dtype=np.float64)
    return hashlib.sha256(arr.tobytes()).hexdigest()


def build_standard_test_pack(
    sample_rate: int = 48000,
    seed: int = 42,
) -> dict[str, AudioBuffer]:
    """Generate the full standard test signal pack in memory."""
    return {
        "sine_997hz": gen_sine(997.0, 2.0, sample_rate, -6.0, 2),
        "log_sweep": gen_log_sweep(20.0, 20000.0, 3.0, sample_rate, -6.0, 2),
        "impulse": gen_impulse(0.5, sample_rate, 64, 1.0, 2),
        "white_noise": gen_white_noise(2.0, sample_rate, -18.0, 2, seed),
        "pink_noise": gen_pink_noise(3.0, sample_rate, -18.0, 2, seed),
        "percussive_loop": gen_percussive_loop(4.0, sample_rate, 120.0, seed),
        "harmonic_resonances": gen_harmonic_resonances(3.0, sample_rate, 110.0, 2850.0, seed),
        "evolving_texture": gen_evolving_texture(3.0, sample_rate, seed),
        "clipped_sine": gen_clipped_sine(440.0, 1.0, sample_rate, 0.5, 0.9, 2),
        "sine_plus_clicks": gen_sine_plus_clicks(440.0, 1.0, sample_rate, 6, 0.95, seed),
        "hum_50hz": gen_hum_signal(2.0, sample_rate, 50.0, 1000.0),
        "dc_offset": gen_dc_offset_signal(3.0, sample_rate, 0.25, 1000.0),
        "polarity_flipped": gen_polarity_flipped_stereo(2.0, sample_rate, seed),
        "decorrelated_stereo": gen_decorrelated_stereo(2.0, sample_rate, seed),
        "ebu3341_23lufs": gen_ebu3341_synthetic_stereo_23lufs(5.0, sample_rate),
    }


def write_test_pack(
    output_dir: str | Path,
    sample_rate: int = 48000,
    seed: int = 42,
) -> Path:
    """Write the standard test signal pack as 32-bit float WAVs plus manifest.json."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    pack = build_standard_test_pack(sample_rate=sample_rate, seed=seed)
    entries: list[dict[str, Any]] = []
    for name, buf in pack.items():
        fname = f"{name}.wav"
        wav_path = out / fname
        save_audio(buf, wav_path, bit_depth=32, dither="none")
        file_hash = hashlib.sha256(wav_path.read_bytes()).hexdigest()
        entry = SignalManifestEntry(
            name=name,
            filename=fname,
            sample_rate=buf.sample_rate,
            channels=buf.num_channels,
            num_samples=buf.num_samples,
            duration_s=buf.duration,
            sha256=file_hash,
            params=dict(buf.metadata),
        )
        entries.append(asdict(entry))

    manifest = {
        "schema_version": "1.0",
        "sample_rate": sample_rate,
        "seed": seed,
        "signals": entries,
    }
    manifest_path = out / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest_path
