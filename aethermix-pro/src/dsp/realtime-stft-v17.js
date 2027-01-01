/**
 * AetherMix Pro v1.7 Milestone 2 (V17-2) — Real-Time Ring-Buffered STFT Spectral Processor
 * AudioWorklet Kernel (`specproc`) supporting:
 *   - Mode "resonance": Dynamic Resonance Suppression (#93)
 *   - Mode "duck": Real-Time Spectral Ducking (#91)
 *
 * Citations:
 *   - Allen & Rabiner (1977), "A Unified Approach to Short-Time Fourier Analysis and Synthesis",
 *     Proc. IEEE 65(11), pp. 1558-1564 (75% periodic Hann WOLA/COLA identity)
 *   - Smith (2011), "Spectral Audio Signal Processing", CCRMA Stanford
 *
 * Real-time-safe: pre-allocated circular buffers and radix-2 FFT scratch arrays;
 * zero heap allocations inside process(). Reports exact latencySamples = fftSize to PDC (#89).
 */

const TWO_PI = 2 * Math.PI;
const RING_SIZE = 2048;
const RING_MASK = RING_SIZE - 1;
const MAX_FFT = 1024;

export const SPECPROC_DEFAULTS = Object.freeze({
  mode: "resonance", // "resonance" (#93) | "duck" (#91)
  fftSize: 512,      // 512 | 1024
  thresholdDb: -24,  // dBFS threshold (-60..0); lower = more suppression in both modes
  ratio: 4.0,
  maxCutDb: 12.0,
  minFreqHz: 150,
  maxFreqHz: 12000,
  smoothing: 0.5,
  mix: 1.0,
});

/** In-place iterative radix-2 Cooley-Tukey FFT (zero allocations). */
function fftInPlace(re, im, n, inverse) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >>> 1;
    for (; j & bit; bit >>>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >>> 1;
    const ang = (sign * TWO_PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cRe = 1.0, cIm = 0.0;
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
    const inv = 1.0 / n;
    for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
  }
}

export class RealtimeSpectralProcessorKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...SPECPROC_DEFAULTS };
    this.bypass = false;
    this._fftSize = 512;
    this._hopSize = 128;
    this.latencySamples = 512;
    this.meter = { grDb: 0, latencySamples: 512 };

    // Pre-allocated circular input & WOLA output ring buffers
    this._inL = new Float64Array(RING_SIZE);
    this._inR = new Float64Array(RING_SIZE);
    this._scInL = new Float64Array(RING_SIZE);
    this._scInR = new Float64Array(RING_SIZE);
    this._hasExtSc = false;
    this._olaL = new Float64Array(RING_SIZE);
    this._olaR = new Float64Array(RING_SIZE);
    this._pos = 0;
    this._hopCount = 0;

    // Pre-allocated FFT & spectral envelope scratch arrays
    this._win = new Float64Array(MAX_FFT);
    this._reL = new Float64Array(MAX_FFT);
    this._imL = new Float64Array(MAX_FFT);
    this._reR = new Float64Array(MAX_FFT);
    this._imR = new Float64Array(MAX_FFT);
    this._scRe = new Float64Array(MAX_FFT);
    this._scIm = new Float64Array(MAX_FFT);
    this._magDb = new Float64Array((MAX_FFT >>> 1) + 1);
    this._prevGain = new Float64Array((MAX_FFT >>> 1) + 1).fill(1.0);
    this._lastGrDb = 0;

    this._configureWindow();
  }

  _configureWindow() {
    const N = this._fftSize;
    this._hopSize = N >>> 2; // 75% overlap -> exact Hann^2 COLA sum = 1.5
    this.latencySamples = N;
    this.meter.latencySamples = N;
    for (let i = 0; i < N; i++) {
      this._win[i] = 0.5 * (1.0 - Math.cos((TWO_PI * i) / N));
    }
    this._prevGain.fill(1.0);
  }

  getParams() {
    return { ...this.params };
  }

  setParams(next = {}) {
    if (!next) return;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (next.mode === "resonance" || next.mode === "duck") this.params.mode = next.mode;
    if (next.fftSize !== undefined) {
      const f = Number(next.fftSize) >= 768 ? 1024 : 512;
      if (f !== this._fftSize) {
        this._fftSize = f;
        this.params.fftSize = f;
        this._configureWindow();
        this.reset();
      }
    }
    if (next.thresholdDb !== undefined && Number.isFinite(Number(next.thresholdDb))) {
      this.params.thresholdDb = clamp(Number(next.thresholdDb), -60, 0);
    }
    if (next.ratio !== undefined && Number.isFinite(Number(next.ratio))) {
      this.params.ratio = clamp(Number(next.ratio), 1.0, 20.0);
    }
    if (next.maxCutDb !== undefined && Number.isFinite(Number(next.maxCutDb))) {
      this.params.maxCutDb = clamp(Number(next.maxCutDb), 0, 36);
    }
    if (next.minFreqHz !== undefined && Number.isFinite(Number(next.minFreqHz))) {
      this.params.minFreqHz = clamp(Number(next.minFreqHz), 20, 16000);
    }
    if (next.maxFreqHz !== undefined && Number.isFinite(Number(next.maxFreqHz))) {
      this.params.maxFreqHz = clamp(Number(next.maxFreqHz), 100, 20000);
    }
    if (next.smoothing !== undefined && Number.isFinite(Number(next.smoothing))) {
      this.params.smoothing = clamp(Number(next.smoothing), 0, 0.95);
    }
    if (next.mix !== undefined && Number.isFinite(Number(next.mix))) {
      this.params.mix = clamp(Number(next.mix), 0, 1);
    }
  }

  setBypass(b) {
    this.bypass = Boolean(b);
  }

  snapBypass() {}

  reset() {
    this._inL.fill(0);
    this._inR.fill(0);
    this._scInL.fill(0);
    this._scInR.fill(0);
    this._hasExtSc = false;
    this._olaL.fill(0);
    this._olaR.fill(0);
    this._prevGain.fill(1.0);
    this._pos = 0;
    this._hopCount = 0;
    this._lastGrDb = 0;
    this.meter.grDb = 0;
  }

  _processFrame(tEnd) {
    const N = this._fftSize;
    const half = (N >>> 1) + 1;
    const win = this._win;
    const reL = this._reL, imL = this._imL;
    const reR = this._reR, imR = this._imR;
    const inL = this._inL, inR = this._inR;
    const startIdx = tEnd + 1 - N;

    for (let m = 0; m < N; m++) {
      const idx = (startIdx + m) & RING_MASK;
      const w = win[m];
      reL[m] = inL[idx] * w;
      imL[m] = 0;
      reR[m] = inR[idx] * w;
      imR[m] = 0;
    }

    fftInPlace(reL, imL, N, false);
    fftInPlace(reR, imR, N, false);

    const p = this.params;
    const maxCutDb = p.maxCutDb;
    const prevGain = this._prevGain;
    let peakGrDb = 0;

    if (maxCutDb > 1e-6 && p.mix > 1e-6) {
      const binHz = this.sampleRate / N;
      const minBin = Math.max(1, Math.floor(p.minFreqHz / binHz));
      const maxBin = Math.min(half - 1, Math.ceil(p.maxFreqHz / binHz));
      const normScale = 2.0 / (N * 0.5); // Hann coherent gain = 0.5
      const magDb = this._magDb;

      if (this._hasExtSc && p.mode === "duck") {
        const scRe = this._scRe, scIm = this._scIm, scInL = this._scInL, scInR = this._scInR;
        for (let m = 0; m < N; m++) {
          const idx = (startIdx + m) & RING_MASK;
          scRe[m] = 0.5 * (scInL[idx] + scInR[idx]) * win[m];
          scIm[m] = 0;
        }
        fftInPlace(scRe, scIm, N, false);
        for (let k = 0; k < half; k++) {
          const mag = Math.hypot(scRe[k], scIm[k]) * normScale;
          magDb[k] = 20 * Math.log10(Math.max(1e-9, mag));
        }
      } else {
        for (let k = 0; k < half; k++) {
          const mL = Math.hypot(reL[k], imL[k]);
          const mR = Math.hypot(reR[k], imR[k]);
          const mag = 0.5 * (mL + mR) * normScale;
          magDb[k] = 20 * Math.log10(Math.max(1e-9, mag));
        }
      }

      const ratioSlope = 1.0 - 1.0 / Math.max(1.0, p.ratio);
      const sm = p.smoothing;
      const isRes = p.mode === "resonance";

      for (let k = 0; k < half; k++) {
        let targetGain = 1.0;
        if (k >= minBin && k <= maxBin) {
          let excessDb = 0;
          if (isRes) {
            // Local spectral floor average across flanking bins [k-6..k-2, k+2..k+6]
            let sum = 0, cnt = 0;
            for (let d = 2; d <= 6; d++) {
              if (k - d >= 1) { sum += magDb[k - d]; cnt++; }
              if (k + d < half) { sum += magDb[k + d]; cnt++; }
            }
            const floorDb = cnt > 0 ? sum / cnt : magDb[k];
            const prominence = magDb[k] - floorDb;
            const promThresh = Math.max(2.0, 12.0 + p.thresholdDb * 0.25);
            excessDb = prominence - promThresh;
          } else {
            // Real-time spectral ducking above thresholdDb
            excessDb = magDb[k] - p.thresholdDb;
          }

          if (excessDb > 0) {
            const cutDb = Math.min(maxCutDb, excessDb * ratioSlope);
            if (cutDb > peakGrDb) peakGrDb = cutDb;
            targetGain = Math.pow(10, -cutDb / 20);
          }
        }

        const g = sm * prevGain[k] + (1.0 - sm) * targetGain;
        prevGain[k] = g;
        const mixedG = 1.0 - p.mix + p.mix * g;

        reL[k] *= mixedG; imL[k] *= mixedG;
        reR[k] *= mixedG; imR[k] *= mixedG;
        if (k > 0 && k < half - 1) {
          const mir = N - k;
          reL[mir] *= mixedG; imL[mir] *= mixedG;
          reR[mir] *= mixedG; imR[mir] *= mixedG;
        }
      }
    }

    this._lastGrDb = peakGrDb;
    this.meter.grDb = peakGrDb;

    fftInPlace(reL, imL, N, true);
    fftInPlace(reR, imR, N, true);

    // 75% periodic Hann WOLA exact normalization: sum(w^2) = 1.5
    const invCola = 1.0 / 1.5;
    const olaL = this._olaL;
    const olaR = this._olaR;
    const base = tEnd + 1;
    for (let m = 0; m < N; m++) {
      const idx = (base + m) & RING_MASK;
      const s = win[m] * invCola;
      olaL[idx] += reL[m] * s;
      olaR[idx] += reR[m] * s;
    }
  }

  process(channelsOrInL, nOrInR, outLOrSc, outR, nArg) {
    let inL, inR, oL, oR, count, scL = null, scR = null;
    if (Array.isArray(channelsOrInL)) {
      inL = channelsOrInL[0];
      inR = channelsOrInL[1] || channelsOrInL[0];
      oL = inL;
      oR = inR;
      count = Number.isFinite(nOrInR) ? Math.min(nOrInR, inL.length) : inL.length;
      if (Array.isArray(outLOrSc) && outLOrSc[0]) { scL = outLOrSc[0]; scR = outLOrSc[1] || outLOrSc[0]; }
    } else {
      inL = channelsOrInL;
      inR = nOrInR || channelsOrInL;
      oL = outLOrSc || inL;
      oR = outR || inR;
      count = Number.isFinite(nArg) ? Math.min(nArg, inL.length) : inL.length;
    }

    const N = this._fftSize;
    const hop = this._hopSize;
    const ringInL = this._inL;
    const ringInR = this._inR;
    const scInL = this._scInL;
    const scInR = this._scInR;
    this._hasExtSc = Boolean(scL);
    const olaL = this._olaL;
    const olaR = this._olaR;
    let pos = this._pos;
    let hopCount = this._hopCount;

    for (let i = 0; i < count; i++) {
      const xL = Number.isFinite(inL[i]) ? inL[i] : 0;
      const xR = Number.isFinite(inR[i]) ? inR[i] : 0;
      const curIdx = pos & RING_MASK;

      ringInL[curIdx] = xL;
      ringInR[curIdx] = xR;
      if (scL) {
        scInL[curIdx] = Number.isFinite(scL[i]) ? scL[i] : 0;
        scInR[curIdx] = Number.isFinite(scR[i]) ? scR[i] : 0;
      }
      hopCount++;

      if (hopCount >= hop) {
        hopCount = 0;
        this._processFrame(pos);
      }

      const yL = olaL[curIdx];
      const yR = olaR[curIdx];
      olaL[curIdx] = 0;
      olaR[curIdx] = 0;

      if (this.bypass) {
        const dIdx = (pos - N) & RING_MASK;
        oL[i] = ringInL[dIdx];
        oR[i] = ringInR[dIdx];
      } else {
        oL[i] = Number.isFinite(yL) ? yL : 0;
        oR[i] = Number.isFinite(yR) ? yR : 0;
      }
      pos++;
    }

    this._pos = pos;
    this._hopCount = hopCount;
  }

  getMeter() {
    return { grDb: this._lastGrDb, latencySamples: this.latencySamples };
  }
}
