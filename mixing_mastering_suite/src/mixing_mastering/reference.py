"""Reference track matching: smoothed spectral EQ curve, stereo width, and LUFS loudness matching."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any, Literal

import numpy as np
from numpy.typing import NDArray
from scipy.ndimage import gaussian_filter1d
from scipy.signal import oaconvolve

from .dynamics import LimiterConfig, TruePeakLimiter
from .io import resample_audio
from .metering import LoudnessReport, compute_spectrum, measure_loudness
from .stereo import apply_stereo_width, mid_side_ratio_db
from .types import AudioBuffer, DSPConfigError


@dataclass
class ReferenceMatchConfig:
    """Parameters controlling how strongly a target track is matched to a reference track."""

    eq_strength: float = 0.75
    max_eq_boost_db: float = 6.0
    max_eq_cut_db: float = -6.0
    smoothing_bins: float = 3.0
    fir_taps: int = 2049
    phase_mode: Literal["linear", "minimum"] = "linear"
    match_loudness: bool = True
    match_stereo_width: bool = True
    width_strength: float = 0.6
    ceiling_dbtp: float = -1.0

    def __post_init__(self) -> None:
        if self.phase_mode not in ("linear", "minimum"):
            raise DSPConfigError(f"phase_mode must be 'linear' or 'minimum', got {self.phase_mode}")
        if not (0.0 <= self.eq_strength <= 1.0):
            raise DSPConfigError(f"eq_strength must be in [0, 1], got {self.eq_strength}")
        if self.fir_taps < 65 or self.fir_taps % 2 == 0:
            raise DSPConfigError(f"fir_taps must be an odd integer >= 65, got {self.fir_taps}")
        if self.max_eq_boost_db < 0.0 or self.max_eq_cut_db > 0.0:
            raise DSPConfigError("max_eq_boost_db must be >= 0 and max_eq_cut_db must be <= 0")


@dataclass
class ReferenceMatchResult:
    """Summary of reference matching transformations and before/after measurements."""

    target_before: LoudnessReport
    reference_loudness: LoudnessReport
    target_after: LoudnessReport
    applied_gain_db: float
    applied_width_scale: float
    eq_freqs_hz: list[float]
    eq_delta_db: list[float]

    def to_dict(self) -> dict[str, Any]:
        return {
            "target_before": self.target_before.to_dict(),
            "reference_loudness": self.reference_loudness.to_dict(),
            "target_after": self.target_after.to_dict(),
            "applied_gain_db": round(self.applied_gain_db, 3),
            "applied_width_scale": round(self.applied_width_scale, 3),
            "eq_freqs_hz": [round(f, 1) for f in self.eq_freqs_hz],
            "eq_delta_db": [round(d, 2) for d in self.eq_delta_db],
        }

    def summary(self) -> str:
        return (
            "=== Reference Match Summary ===\n"
            f"Reference : {self.reference_loudness.integrated_lufs:6.2f} LUFS | "
            f"TP {self.reference_loudness.true_peak_dbtp:6.2f} dBTP\n"
            f"Before    : {self.target_before.integrated_lufs:6.2f} LUFS | "
            f"TP {self.target_before.true_peak_dbtp:6.2f} dBTP\n"
            f"After     : {self.target_after.integrated_lufs:6.2f} LUFS | "
            f"TP {self.target_after.true_peak_dbtp:6.2f} dBTP\n"
            f"Loudness Gain Applied : {self.applied_gain_db:+.2f} dB\n"
            f"Stereo Width Scale    : {self.applied_width_scale:.2f}x\n"
            f"Max EQ Correction     : {max(abs(x) for x in self.eq_delta_db) if self.eq_delta_db else 0.0:.2f} dB"
        )


def design_minimum_phase_fir(
    freqs_hz: NDArray[np.float64],
    delta_db: NDArray[np.float64],
    sample_rate: int,
    num_taps: int = 1025,
) -> NDArray[np.float64]:
    """Synthesize a causal minimum-phase FIR matching filter via real cepstrum / Hilbert transform.

    Eliminates pre-ringing on percussive transients while matching the target magnitude curve.
    """
    n_fft = 1
    while n_fft < num_taps * 8:
        n_fft *= 2

    fft_freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)
    interp_db = np.interp(fft_freqs, freqs_hz, delta_db, left=0.0, right=0.0)
    taper = np.ones_like(fft_freqs)
    taper[fft_freqs < 25.0] = np.clip(fft_freqs[fft_freqs < 25.0] / 25.0, 0.0, 1.0)
    nyq_cut = 0.46 * sample_rate
    hi_mask = fft_freqs > nyq_cut
    if np.any(hi_mask):
        taper[hi_mask] = np.clip((0.5 * sample_rate - fft_freqs[hi_mask]) / (0.04 * sample_rate), 0.0, 1.0)

    mag = np.power(10.0, (interp_db * taper) / 20.0)
    # Build two-sided log-magnitude spectrum for real cepstrum
    log_mag_half = np.log(np.maximum(mag, 1e-8))
    log_mag_full = np.concatenate([log_mag_half, log_mag_half[-2:0:-1]])
    cepstrum = np.fft.ifft(log_mag_full).real

    # Fold anti-causal cepstrum onto causal half to obtain minimum-phase complex spectrum
    min_cep = np.zeros_like(cepstrum)
    min_cep[0] = cepstrum[0]
    half_n = n_fft // 2
    min_cep[1:half_n] = 2.0 * cepstrum[1:half_n]
    min_cep[half_n] = cepstrum[half_n]

    min_spec = np.exp(np.fft.fft(min_cep))
    ir_min = np.fft.ifft(min_spec).real[:num_taps]
    # Apply right-half Hann fade-out window on tail to prevent truncation ripple
    fade_len = max(16, num_taps // 8)
    win = np.ones(num_taps, dtype=np.float64)
    win[-fade_len:] = 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, fade_len)))
    return np.asarray(ir_min * win, dtype=np.float64)


def _design_matching_fir(
    freqs_hz: NDArray[np.float64],
    delta_db: NDArray[np.float64],
    sample_rate: int,
    num_taps: int = 2049,
) -> NDArray[np.float64]:
    """Build a linear-phase FIR matching filter from a frequency-domain dB delta curve."""
    n_fft = 1
    while n_fft < num_taps * 4:
        n_fft *= 2

    fft_freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)
    interp_db = np.interp(fft_freqs, freqs_hz, delta_db, left=0.0, right=0.0)
    # Taper near DC and Nyquist to avoid artifacts
    taper = np.ones_like(fft_freqs)
    taper[fft_freqs < 25.0] = np.clip(fft_freqs[fft_freqs < 25.0] / 25.0, 0.0, 1.0)
    nyq_cut = 0.46 * sample_rate
    hi_mask = fft_freqs > nyq_cut
    if np.any(hi_mask):
        taper[hi_mask] = np.clip((0.5 * sample_rate - fft_freqs[hi_mask]) / (0.04 * sample_rate), 0.0, 1.0)

    mag = np.power(10.0, (interp_db * taper) / 20.0)
    ir_full = np.fft.irfft(mag, n=n_fft)
    half = num_taps // 2
    ir_centered = np.concatenate([ir_full[-half:], ir_full[: half + 1]])
    return np.asarray(ir_centered * np.hanning(num_taps), dtype=np.float64)


def match_reference(
    target: AudioBuffer,
    reference: AudioBuffer,
    config: ReferenceMatchConfig | None = None,
) -> tuple[AudioBuffer, ReferenceMatchResult]:
    """Match a target AudioBuffer's tonal balance, stereo width, and loudness to a reference track."""
    cfg = config or ReferenceMatchConfig()
    if target.num_samples == 0 or reference.num_samples == 0:
        raise DSPConfigError("Target and reference buffers must be non-empty")

    ref = reference if reference.sample_rate == target.sample_rate else resample_audio(reference, target.sample_rate)
    sr = target.sample_rate

    target_before = measure_loudness(target)
    ref_loudness = measure_loudness(ref)

    # 1. Compute log-spaced smoothed spectral difference
    f_t, db_t = compute_spectrum(target, nperseg=4096)
    f_r, db_r = compute_spectrum(ref, nperseg=4096)

    log_freqs = np.geomspace(30.0, min(18000.0, 0.45 * sr), 64)
    t_log = np.interp(log_freqs, f_t, db_t)
    r_log = np.interp(log_freqs, f_r, db_r)

    # Remove overall level offset so matching EQ only corrects tonal shape, not broad gain
    t_norm = t_log - float(np.mean(t_log))
    r_norm = r_log - float(np.mean(r_log))
    raw_diff = r_norm - t_norm
    smooth_diff = gaussian_filter1d(raw_diff, sigma=cfg.smoothing_bins, mode="nearest")
    scaled_diff = np.clip(smooth_diff * cfg.eq_strength, cfg.max_eq_cut_db, cfg.max_eq_boost_db)

    current = target.copy()
    if cfg.eq_strength > 1e-6:
        if cfg.phase_mode == "minimum":
            kernel = design_minimum_phase_fir(log_freqs, scaled_diff, sr, num_taps=cfg.fir_taps)
            out_samples = np.empty_like(current.samples)
            for ch in range(current.num_channels):
                # Causal convolution trimmed to input length
                out_samples[ch] = oaconvolve(current.samples[ch], kernel, mode="full")[: current.num_samples]
        else:
            kernel = _design_matching_fir(log_freqs, scaled_diff, sr, num_taps=cfg.fir_taps)
            out_samples = np.empty_like(current.samples)
            for ch in range(current.num_channels):
                out_samples[ch] = oaconvolve(current.samples[ch], kernel, mode="same")
        current = AudioBuffer(samples=out_samples, sample_rate=sr, metadata=dict(current.metadata))

    # 2. Match stereo width (Side/Mid ratio)
    width_scale = 1.0
    if cfg.match_stereo_width and current.is_stereo and ref.is_stereo:
        cur_ms = mid_side_ratio_db(current)
        ref_ms = mid_side_ratio_db(ref)
        if cur_ms > -60.0 and ref_ms > -60.0:
            ms_diff_db = (ref_ms - cur_ms) * cfg.width_strength
            width_scale = float(np.clip(10.0 ** (ms_diff_db / 20.0), 0.5, 1.8))
            current = apply_stereo_width(current, width=width_scale)

    # 3. Match integrated LUFS loudness + apply True-Peak Limiter safety
    applied_gain_db = 0.0
    if cfg.match_loudness and ref_loudness.integrated_lufs > -69.0:
        cur_lufs = measure_loudness(current).integrated_lufs
        if cur_lufs > -69.0:
            applied_gain_db = float(np.clip(ref_loudness.integrated_lufs - cur_lufs, -18.0, 18.0))
            current = current.apply_gain_db(applied_gain_db)

    limiter = TruePeakLimiter(LimiterConfig(ceiling_db=cfg.ceiling_dbtp, lookahead_ms=5.0, release_ms=75.0))
    current = limiter.process(current)
    target_after = measure_loudness(current)

    result = ReferenceMatchResult(
        target_before=target_before,
        reference_loudness=ref_loudness,
        target_after=target_after,
        applied_gain_db=applied_gain_db,
        applied_width_scale=width_scale,
        eq_freqs_hz=log_freqs.tolist(),
        eq_delta_db=scaled_diff.tolist(),
    )
    return current, result
