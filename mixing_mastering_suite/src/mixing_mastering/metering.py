"""ITU-R BS.1770-4 / EBU R128 loudness metering, true-peak detection, and spectrum analysis."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from functools import lru_cache
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.signal import firwin, resample_poly, sosfilt, welch

from .types import EPSILON, MIN_DB, AudioBuffer, DSPConfigError, linear_to_db


def design_k_weighting_sos(sample_rate: int) -> NDArray[np.float64]:
    """Design ITU-R BS.1770-4 K-weighting SOS cascade for any sample rate.

    Stage 1: Pre-filter high-shelf (+4.0 dB above ~1682 Hz, modeling acoustic head effect).
    Stage 2: Revised Low-frequency B-weighting (RLB) high-pass (~38.1 Hz).

    At 48000 Hz, uses the exact reference coefficients specified in ITU-R BS.1770-4.
    For other sample rates, uses the exact bilinear-transform analog prototype.
    """
    if sample_rate <= 0:
        raise DSPConfigError(f"sample_rate must be positive, got {sample_rate}")

    if sample_rate == 48000:
        stage1 = np.array(
            [1.53512485958697, -2.69169618940638, 1.19839281085285, 1.0, -1.69065929318241, 0.73248077421585],
            dtype=np.float64,
        )
        stage2 = np.array(
            [1.0, -2.0, 1.0, 1.0, -1.99004745483398, 0.99007225036621],
            dtype=np.float64,
        )
        return np.vstack([stage1, stage2])

    fs = float(sample_rate)
    # Stage 1: High-shelf pre-filter
    f0_1 = 1681.974450955533
    g_1 = 3.999843853973347
    q_1 = 0.7071752369554196
    k1 = float(np.tan(np.pi * f0_1 / fs))
    vh = float(10.0 ** (g_1 / 20.0))
    vb = float(vh ** 0.4996667741545416)
    a0_1 = 1.0 + k1 / q_1 + k1 * k1
    b0_1 = (vh + vb * k1 / q_1 + k1 * k1) / a0_1
    b1_1 = 2.0 * (k1 * k1 - vh) / a0_1
    b2_1 = (vh - vb * k1 / q_1 + k1 * k1) / a0_1
    a1_1 = 2.0 * (k1 * k1 - 1.0) / a0_1
    a2_1 = (1.0 - k1 / q_1 + k1 * k1) / a0_1

    # Stage 2: RLB high-pass filter
    f0_2 = 38.13547087602444
    q_2 = 0.5003270373238773
    k2 = float(np.tan(np.pi * f0_2 / fs))
    a0_2 = 1.0 + k2 / q_2 + k2 * k2
    a1_2 = 2.0 * (k2 * k2 - 1.0) / a0_2
    a2_2 = (1.0 - k2 / q_2 + k2 * k2) / a0_2

    stage1 = np.array([b0_1, b1_1, b2_1, 1.0, a1_1, a2_1], dtype=np.float64)
    stage2 = np.array([1.0, -2.0, 1.0, 1.0, a1_2, a2_2], dtype=np.float64)
    return np.vstack([stage1, stage2])


def _channel_weights(num_channels: int) -> NDArray[np.float64]:
    """ITU-R BS.1770-4 channel weighting factors G_i."""
    if num_channels <= 3:
        return np.ones(num_channels, dtype=np.float64)
    if num_channels == 4:
        return np.array([1.0, 1.0, 1.41, 1.41], dtype=np.float64)
    # 5.1 layout: L, R, C, LFE (excluded = 0.0), Ls, Rs
    weights = np.ones(num_channels, dtype=np.float64)
    if num_channels >= 4:
        weights[3] = 0.0  # LFE excluded in BS.1770
    if num_channels >= 5:
        weights[4] = 1.41
    if num_channels >= 6:
        weights[5] = 1.41
    return weights


def _block_loudness_series(
    k_weighted: NDArray[np.float64],
    sample_rate: int,
    window_s: float,
    hop_s: float = 0.1,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Compute sliding-window BS.1770 block energies and LUFS values.

    Returns (weighted_energy_per_block, lufs_per_block).
    """
    n_channels, n_samples = k_weighted.shape
    win = max(1, round(window_s * sample_rate))
    hop = max(1, round(hop_s * sample_rate))
    weights = _channel_weights(n_channels)

    sq = k_weighted ** 2
    if n_samples < win:
        # Fallback for signals shorter than window_s: compute single whole-signal block
        mean_sq = np.mean(sq, axis=1)
        energy = float(np.sum(weights * mean_sq))
        lufs = -0.691 + 10.0 * np.log10(max(energy, 1e-24))
        return np.array([energy], dtype=np.float64), np.array([lufs], dtype=np.float64)

    # Fast cumulative sum for O(N) sliding window mean-square
    csum = np.cumsum(np.pad(sq, ((0, 0), (1, 0)), mode="constant"), axis=1)
    starts = np.arange(0, n_samples - win + 1, hop, dtype=np.int64)
    ends = starts + win
    block_mean_sq = (csum[:, ends] - csum[:, starts]) / float(win)
    weighted_energy = np.sum(weights[:, np.newaxis] * block_mean_sq, axis=0)
    lufs = -0.691 + 10.0 * np.log10(np.maximum(weighted_energy, 1e-24))
    return weighted_energy, lufs


@lru_cache(maxsize=16)
def design_true_peak_fir(
    oversample_factor: int = 4,
    taps_per_phase: int = 24,
    kaiser_beta: float = 8.6,
) -> NDArray[np.float64]:
    """Design a Kaiser-windowed polyphase interpolation FIR filter for true-peak metering.

    Uses odd length 2 * (taps_per_phase // 2) * oversample_factor + 1 with
    Unity DC gain (firwin normalisation); scipy.signal.resample_poly applies the
    oversample_factor interpolation gain itself, so polyphase interpolation preserves
    unity amplitude in the passband (ITU-R BS.1770-5 Annex 2 compliant at 4x,
    and high-accuracy 8x verification mode).
    """
    if oversample_factor < 2:
        raise DSPConfigError(f"oversample_factor must be >= 2, got {oversample_factor}")
    if taps_per_phase < 8:
        raise DSPConfigError(f"taps_per_phase must be >= 8, got {taps_per_phase}")
    half_phases = max(4, taps_per_phase // 2)
    numtaps = 2 * half_phases * oversample_factor + 1
    cutoff = 1.0 / float(oversample_factor)
    h = firwin(numtaps, cutoff=cutoff, window=("kaiser", float(kaiser_beta)), pass_zero=True)
    # NOTE: do NOT scale by oversample_factor here. scipy.signal.resample_poly
    # multiplies any supplied window by `up` itself to compensate for the zeros
    # inserted during upsampling. Scaling here as well applied a second gain of
    # `up` (x4 = +12.04 dB at 4x, x8 = +18.06 dB at 8x) and made every true-peak
    # reading far too high.
    return np.asarray(h, dtype=np.float64)


def measure_true_peak_db(
    buffer: AudioBuffer,
    oversample_factor: int = 4,
    *,
    taps_per_phase: int = 24,
    kaiser_beta: float = 8.6,
) -> float:
    """Measure inter-sample true peak in dBTP using Kaiser-windowed polyphase FIR interpolation.

    Supports 4x (ITU-R BS.1770 minimum) and 8x (high-precision verification).
    Never clamps the output at 0 dBTP so inter-sample overs are always reported accurately.
    """
    if buffer.num_samples == 0:
        return MIN_DB
    if oversample_factor <= 1:
        return buffer.peak_db()

    fir = design_true_peak_fir(
        oversample_factor=int(oversample_factor),
        taps_per_phase=int(taps_per_phase),
        kaiser_beta=float(kaiser_beta),
    )
    max_tp = 0.0
    for ch in range(buffer.num_channels):
        up = resample_poly(buffer.samples[ch], up=int(oversample_factor), down=1, window=fir)
        ch_peak = float(np.max(np.abs(up)))
        max_tp = max(max_tp, ch_peak)
    sample_lin = float(np.max(np.abs(buffer.samples)))
    max_tp = max(max_tp, sample_lin)
    return float(linear_to_db(max_tp))


@dataclass(frozen=True)
class TruePeakVerification:
    """Detailed 4x/8x true-peak verification readout with declared margin."""

    sample_peak_dbfs: float
    true_peak_4x_dbtp: float
    true_peak_8x_dbtp: float
    inter_sample_overshoot_db: float
    ceiling_dbtp: float
    margin_db: float
    passed: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def verify_true_peak(
    buffer: AudioBuffer,
    ceiling_dbtp: float = -1.0,
    margin_db: float = 0.15,
) -> TruePeakVerification:
    """Verify inter-sample true peak at both 4x and 8x oversampling against a ceiling.

    Never clamps readings at 0 dBTP. Reports the worst-case (max) of 4x and 8x
    against ceiling_dbtp + margin_db.
    """
    sp = buffer.peak_db()
    tp4 = measure_true_peak_db(buffer, oversample_factor=4)
    tp8 = measure_true_peak_db(buffer, oversample_factor=8)
    worst_tp = max(tp4, tp8)
    overshoot = max(0.0, worst_tp - sp)
    passed = worst_tp <= (ceiling_dbtp + margin_db)
    return TruePeakVerification(
        sample_peak_dbfs=sp,
        true_peak_4x_dbtp=tp4,
        true_peak_8x_dbtp=tp8,
        inter_sample_overshoot_db=overshoot,
        ceiling_dbtp=ceiling_dbtp,
        margin_db=margin_db,
        passed=passed,
    )


def compute_spectrum(
    buffer: AudioBuffer,
    nperseg: int = 4096,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Compute Welch power spectral density in dB (relative to full scale).

    Returns (freqs_hz, magnitude_db).
    """
    if buffer.num_samples == 0:
        return np.array([], dtype=np.float64), np.array([], dtype=np.float64)
    mono = np.mean(buffer.samples, axis=0)
    seg = min(nperseg, mono.shape[0])
    freqs, psd = welch(mono, fs=buffer.sample_rate, nperseg=seg, window="hann", scaling="spectrum")
    mag_db = 10.0 * np.log10(np.maximum(psd, 1e-24))
    return np.asarray(freqs, dtype=np.float64), np.asarray(mag_db, dtype=np.float64)


@dataclass
class LoudnessReport:
    """Complete ITU-R BS.1770-4 / EBU R128 loudness and dynamics measurement report."""

    integrated_lufs: float
    momentary_max_lufs: float
    short_term_max_lufs: float
    loudness_range_lu: float
    true_peak_dbtp: float
    sample_peak_dbfs: float
    rms_dbfs: float
    crest_factor_db: float
    plr_db: float
    duration_s: float
    sample_rate: int
    channels: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def summary(self) -> str:
        """Return a formatted multi-line studio meter readout."""
        return (
            f"Integrated Loudness : {self.integrated_lufs:7.2f} LUFS\n"
            f"Momentary Max (400m): {self.momentary_max_lufs:7.2f} LUFS\n"
            f"Short-Term Max (3s) : {self.short_term_max_lufs:7.2f} LUFS\n"
            f"Loudness Range (LRA): {self.loudness_range_lu:7.2f} LU\n"
            f"True Peak (4x OS)   : {self.true_peak_dbtp:7.2f} dBTP\n"
            f"Sample Peak         : {self.sample_peak_dbfs:7.2f} dBFS\n"
            f"RMS Level           : {self.rms_dbfs:7.2f} dBFS\n"
            f"Crest Factor        : {self.crest_factor_db:7.2f} dB\n"
            f"PLR (Peak/Loudness) : {self.plr_db:7.2f} dB\n"
            f"Format              : {self.channels}ch @ {self.sample_rate} Hz ({self.duration_s:.2f} s)"
        )


def measure_loudness(buffer: AudioBuffer, oversample_tp: int = 4) -> LoudnessReport:
    """Compute full ITU-R BS.1770-4 / EBU R128 loudness and peak metrics.

    Implements:
    - K-weighting pre-filter + RLB high-pass
    - 400 ms momentary blocks (75% overlap / 100 ms hop)
    - 3.0 s short-term blocks (100 ms hop)
    - Two-stage gating for Integrated LUFS: absolute gate (-70 LUFS) and
      relative gate (-10 LU below absolute-gated mean)
    - EBU Tech 3342 Loudness Range (LRA): 95th - 10th percentile of
      short-term blocks above -70 LUFS and -20 LU relative gate
    - 4x oversampled True Peak (dBTP), Sample Peak, RMS, Crest Factor, and PLR.
    """
    if buffer.num_samples == 0:
        return LoudnessReport(
            integrated_lufs=MIN_DB,
            momentary_max_lufs=MIN_DB,
            short_term_max_lufs=MIN_DB,
            loudness_range_lu=0.0,
            true_peak_dbtp=MIN_DB,
            sample_peak_dbfs=MIN_DB,
            rms_dbfs=MIN_DB,
            crest_factor_db=0.0,
            plr_db=0.0,
            duration_s=0.0,
            sample_rate=buffer.sample_rate,
            channels=buffer.num_channels,
        )

    sos = design_k_weighting_sos(buffer.sample_rate)
    k_weighted = np.asarray(sosfilt(sos, buffer.samples, axis=-1), dtype=np.float64)

    # Momentary (400 ms, 100 ms hop) for integrated LUFS and momentary max
    m_energy, m_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=0.4, hop_s=0.1)
    momentary_max = float(np.max(m_lufs))

    # Stage 1 absolute gate: > -70.0 LUFS
    abs_mask = m_lufs > -70.0
    if not np.any(abs_mask):
        integrated_lufs = -70.0
    else:
        abs_mean_energy = float(np.mean(m_energy[abs_mask]))
        abs_lufs = -0.691 + 10.0 * np.log10(max(abs_mean_energy, 1e-24))
        # Stage 2 relative gate: > abs_lufs - 10.0 LU
        rel_mask = abs_mask & (m_lufs > (abs_lufs - 10.0))
        if not np.any(rel_mask):
            integrated_lufs = float(abs_lufs)
        else:
            rel_mean_energy = float(np.mean(m_energy[rel_mask]))
            integrated_lufs = float(-0.691 + 10.0 * np.log10(max(rel_mean_energy, 1e-24)))

    # Short-term (3.0 s, 100 ms hop) for short-term max and EBU Tech 3342 LRA
    st_energy, st_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=3.0, hop_s=0.1)
    short_term_max = float(np.max(st_lufs))

    st_abs_mask = st_lufs > -70.0
    if np.sum(st_abs_mask) < 2:
        lra = 0.0
    else:
        st_abs_mean = float(np.mean(st_energy[st_abs_mask]))
        st_abs_lufs = -0.691 + 10.0 * np.log10(max(st_abs_mean, 1e-24))
        st_rel_mask = st_abs_mask & (st_lufs > (st_abs_lufs - 20.0))
        gated_st = st_lufs[st_rel_mask]
        if gated_st.size < 2:
            lra = 0.0
        else:
            p10, p95 = np.percentile(gated_st, [10.0, 95.0])
            lra = float(max(0.0, p95 - p10))

    true_peak = measure_true_peak_db(buffer, oversample_factor=oversample_tp)
    sample_peak = buffer.peak_db()
    rms_db = buffer.rms_db()
    crest_factor = max(0.0, sample_peak - rms_db)
    plr = max(0.0, true_peak - integrated_lufs) if integrated_lufs > -69.5 else 0.0

    return LoudnessReport(
        integrated_lufs=integrated_lufs,
        momentary_max_lufs=momentary_max,
        short_term_max_lufs=short_term_max,
        loudness_range_lu=lra,
        true_peak_dbtp=true_peak,
        sample_peak_dbfs=sample_peak,
        rms_dbfs=rms_db,
        crest_factor_db=crest_factor,
        plr_db=plr,
        duration_s=buffer.duration,
        sample_rate=buffer.sample_rate,
        channels=buffer.num_channels,
    )


def loudness_timeline(
    buffer: AudioBuffer,
    hop_s: float = 0.1,
) -> dict[str, NDArray[np.float64]]:
    """Return time-series arrays of Momentary (400 ms) and Short-Term (3 s) LUFS.

    Keys: momentary_times_s, momentary_lufs, short_term_times_s, short_term_lufs.
    """
    if buffer.num_samples == 0:
        empty = np.array([], dtype=np.float64)
        return {
            "momentary_times_s": empty,
            "momentary_lufs": empty,
            "short_term_times_s": empty,
            "short_term_lufs": empty,
        }
    sos = design_k_weighting_sos(buffer.sample_rate)
    k_weighted = np.asarray(sosfilt(sos, buffer.samples, axis=-1), dtype=np.float64)
    _, m_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=0.4, hop_s=hop_s)
    _, st_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=3.0, hop_s=hop_s)
    m_times = np.arange(m_lufs.shape[0], dtype=np.float64) * hop_s + 0.2
    st_times = np.arange(st_lufs.shape[0], dtype=np.float64) * hop_s + 1.5
    return {
        "momentary_times_s": m_times,
        "momentary_lufs": m_lufs,
        "short_term_times_s": st_times,
        "short_term_lufs": st_lufs,
    }


def goniometer_points(
    buffer: AudioBuffer,
    max_points: int = 8000,
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Compute decimated 45-degree rotated Mid/Side coordinates (x_side, y_mid) for a vectorscope."""
    if buffer.num_samples == 0:
        return np.array([], dtype=np.float64), np.array([], dtype=np.float64)
    if buffer.is_stereo:
        left = buffer.samples[0]
        right = buffer.samples[1]
    else:
        left = buffer.samples[0]
        right = buffer.samples[0]

    step = max(1, buffer.num_samples // max(1, max_points))
    l_dec = left[::step]
    r_dec = right[::step]
    inv_sqrt2 = 1.0 / float(np.sqrt(2.0))
    x_side = (l_dec - r_dec) * inv_sqrt2
    y_mid = (l_dec + r_dec) * inv_sqrt2
    peak = max(float(np.max(np.abs(x_side))), float(np.max(np.abs(y_mid))), EPSILON)
    if peak > 1.0:
        x_side = x_side / peak
        y_mid = y_mid / peak
    return np.asarray(x_side, dtype=np.float64), np.asarray(y_mid, dtype=np.float64)


def compute_cola_error(
    window_name: str = "hann",
    nperseg: int = 1024,
    hop: int | None = None,
) -> float:
    """Verify STFT Constant-Overlap-Add (COLA) unity-gain reconstruction error.

    Returns the maximum relative deviation from a constant sum across interior frames
    (should be < 1e-6 for valid COLA window/hop pairs such as Hann @ 50% or 75% overlap).
    """
    from scipy.signal import get_window

    h = nperseg // 2 if hop is None else hop
    if h <= 0 or h > nperseg:
        raise DSPConfigError(f"Invalid hop {h} for nperseg {nperseg}")
    win = np.asarray(get_window(window_name, nperseg, fftbins=True), dtype=np.float64)
    n_frames = 12
    total_len = nperseg + (n_frames - 1) * h
    acc = np.zeros(total_len, dtype=np.float64)
    for k in range(n_frames):
        start = k * h
        acc[start : start + nperseg] += win
    interior = acc[nperseg : total_len - nperseg]
    mean_val = float(np.mean(interior))
    if mean_val <= EPSILON:
        return 1.0
    return float(np.max(np.abs(interior - mean_val)) / mean_val)


def measure_loudness_chunked(
    buffer: AudioBuffer,
    chunk_samples: int = 16384,
    oversample_tp: int = 4,
) -> LoudnessReport:
    """Measure BS.1770 loudness by streaming K-weighting across fixed-size chunks.

    Verifies chunk-size independence (T19): streaming K-weighting with preserved
    SOS filter state produces the exact same integrated LUFS and LRA as whole-file
    measurement.
    """
    if chunk_samples <= 0:
        raise DSPConfigError(f"chunk_samples must be positive, got {chunk_samples}")
    if buffer.num_samples == 0:
        return measure_loudness(buffer, oversample_tp=oversample_tp)

    sos = design_k_weighting_sos(buffer.sample_rate)
    n_ch, n_samp = buffer.samples.shape
    k_weighted = np.empty((n_ch, n_samp), dtype=np.float64)
    zi = np.zeros((sos.shape[0], n_ch, 2), dtype=np.float64)
    for start in range(0, n_samp, chunk_samples):
        end = min(n_samp, start + chunk_samples)
        chunk = buffer.samples[:, start:end]
        out_chunk, zi = sosfilt(sos, chunk, axis=-1, zi=zi)
        k_weighted[:, start:end] = out_chunk

    m_energy, m_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=0.4, hop_s=0.1)
    momentary_max = float(np.max(m_lufs)) if m_lufs.size else MIN_DB
    abs_mask = m_lufs > -70.0
    if not np.any(abs_mask):
        integrated_lufs = MIN_DB
    else:
        abs_mean_energy = float(np.mean(m_energy[abs_mask]))
        abs_lufs = -0.691 + 10.0 * np.log10(max(abs_mean_energy, 1e-24))
        rel_mask = abs_mask & (m_lufs > (abs_lufs - 10.0))
        if not np.any(rel_mask):
            integrated_lufs = abs_lufs
        else:
            rel_mean_energy = float(np.mean(m_energy[rel_mask]))
            integrated_lufs = float(-0.691 + 10.0 * np.log10(max(rel_mean_energy, 1e-24)))

    st_energy, st_lufs = _block_loudness_series(k_weighted, buffer.sample_rate, window_s=3.0, hop_s=0.1)
    short_term_max = float(np.max(st_lufs)) if st_lufs.size else MIN_DB
    st_abs_mask = st_lufs > -70.0
    if np.sum(st_abs_mask) < 2:
        lra = 0.0
    else:
        st_abs_mean = float(np.mean(st_energy[st_abs_mask]))
        st_abs_lufs = -0.691 + 10.0 * np.log10(max(st_abs_mean, 1e-24))
        st_rel_mask = st_abs_mask & (st_lufs > (st_abs_lufs - 20.0))
        gated_st = st_lufs[st_rel_mask]
        if gated_st.size < 2:
            lra = 0.0
        else:
            p10, p95 = np.percentile(gated_st, [10.0, 95.0])
            lra = float(max(0.0, p95 - p10))

    true_peak = measure_true_peak_db(buffer, oversample_factor=oversample_tp)
    sample_peak = buffer.peak_db()
    rms_db = buffer.rms_db()
    crest_factor = max(0.0, sample_peak - rms_db)
    plr = max(0.0, true_peak - integrated_lufs) if integrated_lufs > -69.5 else 0.0

    return LoudnessReport(
        integrated_lufs=integrated_lufs,
        momentary_max_lufs=momentary_max,
        short_term_max_lufs=short_term_max,
        loudness_range_lu=lra,
        true_peak_dbtp=true_peak,
        sample_peak_dbfs=sample_peak,
        rms_dbfs=rms_db,
        crest_factor_db=crest_factor,
        plr_db=plr,
        duration_s=buffer.duration,
        sample_rate=buffer.sample_rate,
        channels=buffer.num_channels,
    )
