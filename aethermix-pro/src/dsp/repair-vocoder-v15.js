/**
 * AetherMix Pro v1.5 — Spectral Repair (BP-1: De-Click, De-Clip, STFT Identity)
 * and Phase Vocoder Time-Stretch (Algo #63).
 *
 * Pure ES module, zero DOM, runs identically in Node and Web Audio / OfflineAudioContext.
 *
 * Citations:
 *   - Godsill, S. J., & Rayner, P. J. W. (1998). "Digital Audio Restoration: A Statistical
 *     Model-Based Approach", Springer.
 *   - Flanagan, J. L., & Golden, R. M. (1966). "Phase Vocoder", Bell System Tech. J. 45(9).
 *   - Laroche, J., & Dolson, M. (1999). "Improved Phase Vocoder Time-Scale Modification of Audio",
 *     IEEE Trans. Speech & Audio Processing 7(3), 323–332.
 */

import { stftForward, stftInverse } from "./spectral-delivery-v14.js";

const TWO_PI = 2 * Math.PI;

/** Wrap phase angle to (-pi, pi]. */
export function princarg(phase) {
  let p = phase % TWO_PI;
  if (p > Math.PI) p -= TWO_PI;
  else if (p <= -Math.PI) p += TWO_PI;
  return p;
}

/**
 * BP-1 — Verify Hann 75% COLA STFT/ISTFT identity (< -120 dBFS reconstruction error).
 */
export function verifyStftIdentity(signal, fftSize = 1024, hopSize = 256) {
  const frames = stftForward(signal, fftSize, hopSize);
  const recon = stftInverse(frames, signal.length, fftSize, hopSize);
  let maxErr = 0;
  let mse = 0;
  const margin = fftSize;
  const start = Math.min(margin, Math.floor(signal.length / 4));
  const end = Math.max(start + 1, signal.length - margin);
  for (let i = start; i < end; i++) {
    const e = Math.abs(recon[i] - signal[i]);
    if (e > maxErr) maxErr = e;
    mse += e * e;
  }
  const rmsErr = Math.sqrt(mse / Math.max(1, end - start));
  const maxErrorDb = 20 * Math.log10(maxErr + 1e-18);
  const rmsErrorDb = 20 * Math.log10(rmsErr + 1e-18);
  return { maxError: maxErr, maxErrorDb, rmsErrorDb, output: recon };
}

/**
 * Cubic Hermite interpolation across an interior gap [a+1 .. b-1] given clean anchors
 * at a-1, a and b, b+1. Preserves C1 continuity (value and slope) at both boundaries.
 */
function cubicHermiteFill(buf, a, b) {
  const span = b - a;
  if (span <= 1) return;
  const y0 = buf[a];
  const y1 = buf[b];
  const m0 = a > 0 ? (buf[a] - buf[a - 1]) * span : (y1 - y0);
  const m1 = b + 1 < buf.length ? (buf[b + 1] - buf[b]) * span : (y1 - y0);

  for (let i = a + 1; i < b; i++) {
    const t = (i - a) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    buf[i] = h00 * y0 + h10 * m0 + h01 * y1 + h11 * m1;
  }
}

/** Median of a small Float64Array slice (non-mutating via scratch). */
function quickMedian(arr, len) {
  const copy = new Float64Array(len);
  for (let i = 0; i < len; i++) copy[i] = arr[i];
  copy.sort();
  return len % 2 === 1 ? copy[len >> 1] : 0.5 * (copy[(len >> 1) - 1] + copy[len >> 1]);
}

/**
 * BP-1 — Spectral / Innovation-Residual De-Click (Godsill & Rayner, 1998).
 * Detects sharp impulsive clicks via 2nd-order finite-difference innovation residual against a
 * local MAD (Median Absolute Deviation) robust scale estimator, then reconstructs each click
 * burst with C1-continuous cubic Hermite interpolation without smearing musical transients.
 */
export function deClick(signal, sampleRate = 48000, opts = {}) {
  const threshold = Number.isFinite(opts.threshold) ? opts.threshold : 6.0;
  const maxBurstSamples = Math.max(1, Math.round(opts.maxBurstSamples ?? Math.max(8, sampleRate * 0.0005)));
  const halfWin = Math.max(16, Math.round((opts.windowSize ?? 64) / 2));

  const n = signal.length;
  const output = new Float32Array(signal);
  if (n < 8) return { output, clicksDetected: 0, samplesRepaired: 0 };

  // 2nd-order prediction residual: r[i] = x[i] - 0.5*(x[i-1] + x[i+1])
  const res = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    res[i] = Math.abs(signal[i] - 0.5 * (signal[i - 1] + signal[i + 1]));
  }

  // Flag impulsive outliers using local MAD scale
  const flagged = new Uint8Array(n);
  const scratch = new Float64Array(2 * halfWin + 1);
  for (let i = 2; i < n - 2; i++) {
    const lo = Math.max(1, i - halfWin);
    const hi = Math.min(n - 2, i + halfWin);
    const len = hi - lo + 1;
    for (let k = 0; k < len; k++) scratch[k] = res[lo + k];
    const med = quickMedian(scratch, len);
    const scale = Math.max(1e-6, med * 1.4826);
    if (res[i] > threshold * scale && res[i] > 1e-4) {
      flagged[i] = 1;
    }
  }

  // Group contiguous flagged samples into bursts and interpolate each burst <= maxBurstSamples
  let clicksDetected = 0;
  let samplesRepaired = 0;
  let i = 2;
  while (i < n - 2) {
    if (!flagged[i]) { i++; continue; }
    let start = i;
    let end = i;
    // Merge bursts separated by <= 2 samples (adjacent ringing of a 2nd-diff impulse)
    while (end + 1 < n - 2 && (flagged[end + 1] || (end + 2 < n - 2 && flagged[end + 2]))) {
      end++;
    }
    const burstLen = end - start + 1;
    if (burstLen <= maxBurstSamples) {
      const a = Math.max(1, start - 1);
      const b = Math.min(n - 2, end + 1);
      cubicHermiteFill(output, a, b);
      clicksDetected++;
      samplesRepaired += (b - a - 1);
    }
    i = end + 2;
  }

  return { output, clicksDetected, samplesRepaired };
}

/**
 * BP-1 — C1-Continuous Cubic Hermite De-Clipper.
 * Detects flat-topped clipped runs where |x[n]| >= threshold for at least minRun samples,
 * then reconstructs the clipped peak crest using C1 cubic Hermite spline matching boundary
 * amplitudes and slopes immediately outside the clipped region.
 */
export function deClip(signal, opts = {}) {
  const threshold = Number.isFinite(opts.threshold) ? opts.threshold : 0.985;
  const minRun = Math.max(2, Math.round(opts.minRun ?? 2));
  const maxRun = Math.max(minRun, Math.round(opts.maxRun ?? 256));

  const n = signal.length;
  const output = new Float32Array(signal);
  if (n < 8) return { output, clipsDetected: 0, samplesRepaired: 0 };

  let clipsDetected = 0;
  let samplesRepaired = 0;
  let i = 2;

  while (i < n - 2) {
    const sign = signal[i] >= threshold ? 1 : signal[i] <= -threshold ? -1 : 0;
    if (sign === 0) { i++; continue; }

    const start = i;
    let end = i;
    while (end + 1 < n - 2 && sign * signal[end + 1] >= threshold) {
      end++;
    }
    const runLen = end - start + 1;
    if (runLen >= minRun && runLen <= maxRun) {
      const a = Math.max(1, start - 1);
      const b = Math.min(n - 2, end + 1);
      cubicHermiteFill(output, a, b);
      clipsDetected++;
      samplesRepaired += (b - a - 1);
    }
    i = end + 1;
  }

  return { output, clipsDetected, samplesRepaired };
}

/**
 * Iterative radix-2 Cooley-Tukey FFT (in-place) for phase vocoder frames.
 * inverse = false -> forward DFT; inverse = true -> inverse DFT (scaled by 1/N).
 */
function radix2Fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (sign * TWO_PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cRe = 1, cIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * cRe - im[i + j + half] * cIm;
        const vIm = re[i + j + half] * cIm + im[i + j + half] * cRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextRe = cRe * wRe - cIm * wIm;
        cIm = cRe * wIm + cIm * wRe;
        cRe = nextRe;
      }
    }
  }
  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
  }
}

/**
 * Algo #63 — Phase Vocoder Time-Stretch (Flanagan & Golden 1966; Laroche & Dolson 1999).
 * Changes duration by `stretchFactor` (> 1 slower, < 1 faster) while preserving pitch.
 * Supports identity phase locking around spectral magnitude peaks (phaseLock = true).
 */
export function phaseVocoderTimeStretch(signal, stretchFactor = 1.0, opts = {}) {
  const stretch = Math.max(0.25, Math.min(4.0, Number(stretchFactor) || 1.0));
  const fftSize = opts.fftSize ?? 1024;
  const hopA = opts.hopSize ?? (fftSize >> 2);
  const hopS = Math.max(1, Math.round(hopA * stretch));
  const phaseLock = opts.phaseLock !== false;
  const halfBins = (fftSize >> 1) + 1;

  const n = signal.length;
  if (n < fftSize) return new Float32Array(signal);

  // Periodic Hann window
  const win = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((TWO_PI * i) / fftSize));
  }

  const numFrames = Math.floor((n - fftSize) / hopA) + 1;
  const outLen = Math.max(fftSize, (numFrames - 1) * hopS + fftSize);
  const out = new Float64Array(outLen);
  const winNorm = new Float64Array(outLen);

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const mag = new Float64Array(halfBins);
  const phaseA = new Float64Array(halfBins);
  const prevPhaseA = new Float64Array(halfBins);
  const synthPhase = new Float64Array(halfBins);
  const lockedPhase = new Float64Array(halfBins);

  const omegaBin = new Float64Array(halfBins);
  for (let k = 0; k < halfBins; k++) omegaBin[k] = (TWO_PI * k) / fftSize;

  for (let f = 0; f < numFrames; f++) {
    const aPos = f * hopA;
    for (let i = 0; i < fftSize; i++) {
      re[i] = signal[aPos + i] * win[i];
      im[i] = 0;
    }
    radix2Fft(re, im, false);

    for (let k = 0; k < halfBins; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      phaseA[k] = Math.atan2(im[k], re[k]);
    }

    if (f === 0) {
      for (let k = 0; k < halfBins; k++) {
        synthPhase[k] = phaseA[k];
        prevPhaseA[k] = phaseA[k];
      }
    } else {
      for (let k = 0; k < halfBins; k++) {
        const expected = omegaBin[k] * hopA;
        const delta = princarg(phaseA[k] - prevPhaseA[k] - expected);
        const trueFreq = omegaBin[k] + delta / hopA;
        synthPhase[k] = princarg(synthPhase[k] + trueFreq * hopS);
        prevPhaseA[k] = phaseA[k];
      }
    }

    // Laroche & Dolson (1999) identity phase-locking around local magnitude peaks
    if (phaseLock && f > 0) {
      const peaks = [];
      for (let k = 1; k < halfBins - 1; k++) {
        if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) peaks.push(k);
      }
      if (peaks.length > 0) {
        let pIdx = 0;
        for (let k = 0; k < halfBins; k++) {
          while (pIdx + 1 < peaks.length && Math.abs(peaks[pIdx + 1] - k) < Math.abs(peaks[pIdx] - k)) {
            pIdx++;
          }
          const pk = peaks[pIdx];
          lockedPhase[k] = princarg(synthPhase[pk] + (phaseA[k] - phaseA[pk]));
        }
      } else {
        lockedPhase.set(synthPhase);
      }
    } else {
      lockedPhase.set(synthPhase);
    }

    // Reconstruct Hermitian-symmetric spectrum & IFFT
    re[0] = mag[0] * Math.cos(lockedPhase[0]);
    im[0] = 0;
    const nyq = fftSize >> 1;
    re[nyq] = mag[nyq] * Math.cos(lockedPhase[nyq]);
    im[nyq] = 0;
    for (let k = 1; k < nyq; k++) {
      const rVal = mag[k] * Math.cos(lockedPhase[k]);
      const iVal = mag[k] * Math.sin(lockedPhase[k]);
      re[k] = rVal;
      im[k] = iVal;
      re[fftSize - k] = rVal;
      im[fftSize - k] = -iVal;
    }
    radix2Fft(re, im, true);

    // Weighted Overlap-Add (WOLA)
    const sPos = f * hopS;
    for (let i = 0; i < fftSize; i++) {
      const w = win[i];
      out[sPos + i] += re[i] * w;
      winNorm[sPos + i] += w * w;
    }
  }

  const result = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    result[i] = winNorm[i] > 1e-8 ? out[i] / winNorm[i] : out[i];
  }
  return result;
}

/**
 * BP-1 — STFT Spectral De-Noise (Boll 1979; Ephraim & Malah 1984).
 *
 * Estimates the stationary noise power spectrum from the quietest frames (lowest-energy 15%
 * of STFT frames, excluding edge padding), then applies oversubtracted Wiener/spectral-floor
 * attenuation with temporal gain smoothing across 75% Hann COLA frames to avoid musical noise.
 *
 * @param {Float32Array} signal
 * @param {number} [sampleRate=48000]
 * @param {{ fftSize?: number, hopSize?: number, reductionDb?: number, sensitivity?: number, smoothing?: number }} [opts]
 * @returns {{ output: Float32Array, estimatedReductionDb: number, noiseFloorDb: number }}
 */
export function deNoise(signal, sampleRate = 48000, opts = {}) {
  const reductionDb = Math.max(0, Math.min(36, Number(opts.reductionDb ?? 12)));
  if (reductionDb <= 0 || signal.length < 256) {
    return { output: new Float32Array(signal), estimatedReductionDb: 0, noiseFloorDb: -120 };
  }

  const fftSize = [512, 1024, 2048, 4096].includes(opts.fftSize) ? opts.fftSize : 1024;
  const hopSize = opts.hopSize ?? (fftSize >>> 2);
  const sensitivity = Math.max(0.5, Math.min(4.0, Number(opts.sensitivity ?? 1.5)));
  const smoothing = Math.max(0, Math.min(0.92, Number(opts.smoothing ?? 0.6)));
  const floorGain = Math.pow(10, -reductionDb / 20);

  const stft = stftForward(signal, { fftSize, hopSize });
  const frames = stft.frames;
  const nFrames = frames.length;
  const nBins = (fftSize >>> 1) + 1;

  // Compute frame total power (skip first/last padded edge frames when enough frames exist)
  const margin = nFrames > 12 ? 2 : 0;
  const frameEnergies = [];
  for (let f = margin; f < nFrames - margin; f++) {
    const fr = frames[f];
    let e = 0;
    for (let k = 1; k < nBins; k++) e += fr.re[k] * fr.re[k] + fr.im[k] * fr.im[k];
    frameEnergies.push({ f, e });
  }
  frameEnergies.sort((a, b) => a.e - b.e);
  const quietCount = Math.max(1, Math.floor(frameEnergies.length * 0.15));

  // Average power spectrum across quietest frames = stationary noise profile
  const noisePsd = new Float64Array(nBins);
  for (let q = 0; q < quietCount; q++) {
    const fr = frames[frameEnergies[q].f];
    for (let k = 0; k < nBins; k++) {
      noisePsd[k] += fr.re[k] * fr.re[k] + fr.im[k] * fr.im[k];
    }
  }
  let noiseSum = 0;
  for (let k = 0; k < nBins; k++) {
    noisePsd[k] = (noisePsd[k] / quietCount) * sensitivity;
    noiseSum += noisePsd[k];
  }
  const noiseFloorDb = 10 * Math.log10(Math.max(1e-18, noiseSum / (nBins * fftSize * fftSize)));

  // Apply smoothed Ephraim-Malah / Wiener gain mask with spectral floor
  const prevGain = new Float64Array(nBins).fill(1.0);
  let quietPowerIn = 0;
  let quietPowerOut = 0;
  const quietSet = new Set(frameEnergies.slice(0, quietCount).map((x) => x.f));

  for (let f = 0; f < nFrames; f++) {
    const fr = frames[f];
    const isQuiet = quietSet.has(f);
    for (let k = 0; k < nBins; k++) {
      const pwr = fr.re[k] * fr.re[k] + fr.im[k] * fr.im[k];
      const nPwr = noisePsd[k];
      // Oversubtracted Wiener amplitude gain: H(k) = max(floor, (P - alpha*N) / P)
      const cleanEst = Math.max(0, pwr - 2.0 * nPwr);
      const rawGain = pwr > 1e-24 ? (cleanEst / pwr) : floorGain;
      const clampedGain = Math.max(floorGain, Math.min(1.0, rawGain));
      const g = smoothing * prevGain[k] + (1 - smoothing) * clampedGain;
      prevGain[k] = g;

      if (isQuiet) {
        quietPowerIn += pwr;
        quietPowerOut += pwr * g * g;
      }

      fr.re[k] *= g;
      fr.im[k] *= g;
      if (k > 0 && k < nBins - 1) {
        const mirror = fftSize - k;
        fr.re[mirror] *= g;
        fr.im[mirror] *= g;
      }
    }
  }

  const output = stftInverse(stft);
  const estimatedReductionDb = quietPowerIn > 1e-24
    ? 10 * Math.log10(quietPowerIn / Math.max(1e-24, quietPowerOut))
    : 0;

  return { output, estimatedReductionDb, noiseFloorDb };
}

/**
 * BP-1 — Stereo Track Repair Chain (De-Clip -> De-Click -> STFT De-Noise)
 * following the Signal Priority Hierarchy (universal_ai_daw_blueprint.md §3).
 */
export function repairTrackChannels(channels, sampleRate = 48000, opts = {}) {
  const doClip = opts.deClip !== false;
  const doClick = opts.deClick !== false;
  const doNoise = opts.deNoise === true;

  let clipsDetected = 0;
  let clicksDetected = 0;
  let noiseRedSum = 0;
  const outChannels = [];

  for (let c = 0; c < channels.length; c++) {
    let cur = new Float32Array(channels[c]);
    if (doClip) {
      const r = deClip(cur, { threshold: opts.deClipThreshold ?? 0.985 });
      cur = r.output;
      clipsDetected += r.clipsDetected;
    }
    if (doClick) {
      const r = deClick(cur, sampleRate, { threshold: opts.deClickThreshold ?? 6.0 });
      cur = r.output;
      clicksDetected += r.clicksDetected;
    }
    if (doNoise && (opts.deNoiseReductionDb ?? 12) > 0) {
      const r = deNoise(cur, sampleRate, {
        reductionDb: opts.deNoiseReductionDb ?? 12,
        sensitivity: opts.deNoiseSensitivity ?? 1.5,
        fftSize: opts.fftSize ?? 1024,
      });
      cur = r.output;
      noiseRedSum += r.estimatedReductionDb;
    }
    outChannels.push(cur);
  }

  return {
    channels: outChannels,
    clipsDetected,
    clicksDetected,
    noiseReductionDb: channels.length > 0 ? noiseRedSum / channels.length : 0,
  };
}

/**
 * DOM-free controller for non-destructive Track Repair (BP-1: De-Clip, De-Click, De-Noise).
 */
export class TrackRepairController {
  constructor(engine) {
    this.engine = engine;
    /** @type {Map<string, AudioBuffer>} */
    this._originals = new Map();
    this.lastResult = null;
  }

  hasOriginal(trackId) {
    return this._originals.has(trackId);
  }

  apply(trackId, opts = {}) {
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr || !tr.buffer) return { ok: false, error: "Track not found or empty." };
    if (!this._originals.has(tr.id)) this._originals.set(tr.id, tr.buffer);

    const src = this._originals.get(tr.id);
    const nCh = src.numberOfChannels;
    const len = src.length;
    const sr = src.sampleRate;
    const chans = [];
    for (let c = 0; c < nCh; c++) chans.push(src.getChannelData(c));

    const res = repairTrackChannels(chans, sr, opts);
    const nextBuf = this.engine.ctx.createBuffer(nCh, len, sr);
    for (let c = 0; c < nCh; c++) nextBuf.getChannelData(c).set(res.channels[c]);
    tr.buffer = nextBuf;
    if (typeof this.engine._notify === "function") this.engine._notify();

    this.lastResult = { ok: true, trackId, ...res };
    return this.lastResult;
  }

  revert(trackId) {
    if (!this._originals.has(trackId)) return false;
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr) {
      this._originals.delete(trackId);
      return false;
    }
    tr.buffer = this._originals.get(trackId);
    this._originals.delete(trackId);
    if (typeof this.engine._notify === "function") this.engine._notify();
    return true;
  }
}

/**
 * 4-point Catmull-Rom / cubic Hermite resampling of a 1D signal at an exact
 * sample-step rate `step` (output[i] = src[i * step]), producing `targetLength` samples.
 */
function resampleCubicHermiteStep(src, step, targetLength) {
  const N = src.length;
  const out = new Float32Array(targetLength);
  if (N === 0 || targetLength === 0) return out;
  if (Math.abs(step - 1) < 1e-9 && N >= targetLength) {
    out.set(src.subarray(0, targetLength));
    return out;
  }
  const maxIdx = N - 1;
  for (let i = 0; i < targetLength; i++) {
    const pos = i * step;
    if (pos >= maxIdx) {
      out[i] = 0;
      continue;
    }
    const idx = Math.floor(pos);
    const t = pos - idx;
    const y0 = src[Math.max(0, idx - 1)];
    const y1 = src[idx];
    const y2 = src[Math.min(maxIdx, idx + 1)];
    const y3 = src[Math.min(maxIdx, idx + 2)];
    const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    const a2 = -0.5 * y0 + 0.5 * y2;
    const a3 = y1;
    out[i] = ((a0 * t + a1) * t + a2) * t + a3;
  }
  return out;
}

/**
 * #63 — Phase-Vocoder Pitch Shift preserving clip duration (Laroche & Dolson 1999).
 * Stretches time by pitchFactor = 2^(semitones/12) via phase-locked phase vocoder,
 * then resamples at exact step = pitchFactor back to original length.
 *
 * @param {Float32Array} signal
 * @param {number} semitones (-24 .. +24)
 * @param {{ fftSize?: number, phaseLock?: boolean }} [opts]
 * @returns {Float32Array}
 */
export function phaseVocoderPitchShift(signal, semitones = 0, opts = {}) {
  const st = Math.max(-24, Math.min(24, Number(semitones) || 0));
  if (Math.abs(st) < 1e-6 || signal.length < 64) return new Float32Array(signal);
  const fftSize = [512, 1024, 2048, 4096].includes(opts.fftSize) ? opts.fftSize : 2048;
  const pitchFactor = Math.pow(2, st / 12);
  // Pad input by fftSize so phase-vocoder output covers signal.length * pitchFactor
  const padded = new Float32Array(signal.length + fftSize);
  padded.set(signal);
  const stretched = phaseVocoderTimeStretch(padded, pitchFactor, {
    fftSize,
    phaseLock: opts.phaseLock !== false,
  });
  return resampleCubicHermiteStep(stretched, pitchFactor, signal.length);
}

/**
 * #63 — Combined stereo clip Time-Stretch & Pitch-Shift processor.
 * Combines stretchRatio and pitchFactor into a single phase-vocoder pass
 * (effective time stretch = stretchRatio * pitchFactor), followed by exact-step
 * cubic Hermite resampling at step = pitchFactor to round(originalLength * stretchRatio).
 */
export function processClipTimePitch(channels, opts = {}) {
  const stretchRatio = Math.max(0.25, Math.min(4.0, Number(opts.stretchRatio ?? 1.0)));
  const pitchSemitones = Math.max(-12, Math.min(12, Number(opts.pitchSemitones ?? 0)));
  const fftSize = [512, 1024, 2048, 4096].includes(opts.fftSize) ? opts.fftSize : 2048;
  const phaseLock = opts.phaseLock !== false;

  const pitchFactor = Math.pow(2, pitchSemitones / 12);
  const combinedStretch = stretchRatio * pitchFactor;
  const origLen = channels[0]?.length || 0;
  const targetLen = Math.max(1, Math.round(origLen * stretchRatio));

  const outChannels = [];
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    if (Math.abs(stretchRatio - 1) < 1e-6 && Math.abs(pitchSemitones) < 1e-6) {
      outChannels.push(new Float32Array(ch));
      continue;
    }
    const padded = new Float32Array(ch.length + fftSize);
    padded.set(ch);
    const stretched = Math.abs(combinedStretch - 1) < 1e-6
      ? padded
      : phaseVocoderTimeStretch(padded, combinedStretch, { fftSize, phaseLock });
    outChannels.push(resampleCubicHermiteStep(stretched, pitchFactor, targetLen));
  }

  return {
    channels: outChannels,
    stretchRatio,
    pitchSemitones,
    originalLength: origLen,
    newLength: outChannels[0]?.length || 0,
  };
}

/**
 * DOM-free controller for non-destructive Clip Time-Stretch & Pitch-Shift (#63).
 */
export class TimePitchController {
  constructor(engine) {
    this.engine = engine;
    /** @type {Map<string, AudioBuffer>} */
    this._originals = new Map();
    this.lastResult = null;
  }

  hasOriginal(trackId) {
    return this._originals.has(trackId);
  }

  apply(trackId, opts = {}) {
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr || !tr.buffer) return { ok: false, error: "Track not found or empty." };
    if (!this._originals.has(tr.id)) this._originals.set(tr.id, tr.buffer);

    const src = this._originals.get(tr.id);
    const nCh = src.numberOfChannels;
    const sr = src.sampleRate;
    const chans = [];
    for (let c = 0; c < nCh; c++) chans.push(src.getChannelData(c));

    const res = processClipTimePitch(chans, opts);
    const nextBuf = this.engine.ctx.createBuffer(nCh, res.newLength, sr);
    for (let c = 0; c < nCh; c++) nextBuf.getChannelData(c).set(res.channels[c]);
    tr.buffer = nextBuf;
    if (typeof this.engine._notify === "function") this.engine._notify();

    this.lastResult = { ok: true, trackId, ...res };
    return this.lastResult;
  }

  revert(trackId) {
    if (!this._originals.has(trackId)) return false;
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr) {
      this._originals.delete(trackId);
      return false;
    }
    tr.buffer = this._originals.get(trackId);
    this._originals.delete(trackId);
    if (typeof this.engine._notify === "function") this.engine._notify();
    return true;
  }
}
