/**
 * AetherMix Pro v2.0 Milestone 4 (V20-4) — Comb & Harmonic Notch Filterbank
 *   Per spectrath-axioms-verification.md:
 *     - Median-MAD narrowband harmonic spur detector (for neural codec / upsampling peaks & hum)
 *     - Cascaded RBJ harmonic notch filterbank ('harmnotch') targeting k * f0 (k = 1..16)
 */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function fftRadix2(re, im) {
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
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nRe;
      }
    }
  }
}

function medianOf(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

/**
 * Median-MAD detector for periodic narrowband spectral spurs (neural codec artifacts, hum).
 */
export function detectHarmonicSpurs(samples, sampleRate = 48000, opts = {}) {
  const src = samples && typeof samples.getChannelData === "function" ? samples.getChannelData(0) : samples;
  const N = Math.max(512, 1 << Math.round(Math.log2(opts.fftSize ?? 4096)));
  const madThreshold = Number(opts.madThreshold ?? 6.0);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const len = Math.min(N, src.length);
  for (let i = 0; i < len; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
    re[i] = (Number.isFinite(src[i]) ? src[i] : 0) * w;
  }
  fftRadix2(re, im);

  const half = N >> 1;
  const magDb = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) {
    magDb[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / (N * 0.25) + 1e-12);
  }

  const winHalf = 16;
  const peaks = [];
  const binHz = sampleRate / N;
  for (let k = winHalf + 1; k < half - winHalf; k++) {
    if (magDb[k] < magDb[k - 1] || magDb[k] < magDb[k + 1]) continue;
    const neighborhood = [];
    for (let j = k - winHalf; j <= k + winHalf; j++) {
      if (Math.abs(j - k) >= 2) neighborhood.push(magDb[j]);
    }
    const med = medianOf(neighborhood);
    const mad = Math.max(0.25, medianOf(neighborhood.map((v) => Math.abs(v - med))));
    const zScore = (magDb[k] - med) / (1.4826 * mad);
    if (zScore >= madThreshold && magDb[k] > -75) {
      peaks.push({
        bin: k,
        freqHz: Number((k * binHz).toFixed(2)),
        levelDb: Number(magDb[k].toFixed(2)),
        prominenceDb: Number((magDb[k] - med).toFixed(2)),
        zScore: Number(zScore.toFixed(2)),
      });
    }
  }
  peaks.sort((a, b) => b.prominenceDb - a.prominenceDb);
  return { peaks: peaks.slice(0, 24), binHz };
}

class NotchSection {
  constructor() {
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.z1L = 0; this.z2L = 0; this.z1R = 0; this.z2R = 0;
    this.active = false;
  }
  configure(fc, q, sr) {
    if (fc >= sr * 0.48 || fc <= 10) { this.active = false; return; }
    this.active = true;
    const w0 = (2 * Math.PI * fc) / sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(1, q));
    const a0 = 1 + alpha;
    this.b0 = 1 / a0;
    this.b1 = (-2 * cos) / a0;
    this.b2 = 1 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  reset() { this.z1L = 0; this.z2L = 0; this.z1R = 0; this.z2R = 0; }
  processL(x) {
    if (x === 0 && Math.abs(this.z1L) < 1e-10 && Math.abs(this.z2L) < 1e-10) {
      this.z1L = 0; this.z2L = 0; return 0;
    }
    const y = this.b0 * x + this.z1L;
    this.z1L = this.b1 * x - this.a1 * y + this.z2L;
    this.z2L = this.b2 * x - this.a2 * y;
    return y;
  }
  processR(x) {
    if (x === 0 && Math.abs(this.z1R) < 1e-10 && Math.abs(this.z2R) < 1e-10) {
      this.z1R = 0; this.z2R = 0; return 0;
    }
    const y = this.b0 * x + this.z1R;
    this.z1R = this.b1 * x - this.a1 * y + this.z2R;
    this.z2R = this.b2 * x - this.a2 * y;
    return y;
  }
}

export const HARMNOTCH_DEFAULTS = Object.freeze({
  fundamentalHz: 500,
  harmonics: 4,
  q: 12,
  depth: 1.0,
  bypass: false,
});

export class HarmonicNotchKernel {
  static id = "harmnotch";
  static name = "Harmonic Notch Filterbank";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this.bypass = false;
    this.p = { ...HARMNOTCH_DEFAULTS };
    this._sections = Array.from({ length: 16 }, () => new NotchSection());
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.fundamentalHz)) this.p.fundamentalHz = clamp(patch.fundamentalHz, 20, 8000);
    if (Number.isFinite(patch.harmonics)) this.p.harmonics = Math.round(clamp(patch.harmonics, 1, 16));
    if (Number.isFinite(patch.q)) this.p.q = clamp(patch.q, 2, 80);
    if (Number.isFinite(patch.depth)) this.p.depth = clamp(patch.depth, 0, 1);
    this.p.bypass = this.bypass;
    for (let k = 0; k < 16; k++) {
      if (k < this.p.harmonics) {
        this._sections[k].configure(this.p.fundamentalHz * (k + 1), this.p.q, this.sampleRate);
      } else {
        this._sections[k].active = false;
      }
    }
  }

  setBypass(b) { this.bypass = Boolean(b); this.p.bypass = this.bypass; }
  snapBypass() {}
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { for (const s of this._sections) s.reset(); }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    const isStereo = channels.length >= 2;
    const L = channels[0];
    const R = isStereo ? channels[1] : null;
    const depth = this.p.depth;
    const active = this._sections.filter((s) => s.active);

    for (let i = 0; i < n; i++) {
      const dryL = Number.isFinite(L[i]) ? clamp(L[i], -4.0, 4.0) : 0;
      let yL = dryL;
      for (let s = 0; s < active.length; s++) yL = active[s].processL(yL);
      L[i] = clamp(dryL * (1 - depth) + yL * depth, -4.0, 4.0);

      if (isStereo) {
        const dryR = Number.isFinite(R[i]) ? clamp(R[i], -4.0, 4.0) : 0;
        let yR = dryR;
        for (let s = 0; s < active.length; s++) yR = active[s].processR(yR);
        R[i] = clamp(dryR * (1 - depth) + yR * depth, -4.0, 4.0);
      }
    }
  }
}

/**
 * Scan an AudioBuffer (or Float32Array) for narrowband harmonic codec/hum spurs
 * and return ready-to-apply parameters for HarmonicNotchKernel (`harmnotch`).
 */
export function scanTrackForHarmonicNotch(bufferOrSamples, opts = {}) {
  const sr = opts.sampleRate || bufferOrSamples?.sampleRate || 48000;
  const samples = bufferOrSamples instanceof Float32Array
    ? bufferOrSamples
    : (typeof bufferOrSamples?.getChannelData === "function" ? bufferOrSamples.getChannelData(0) : new Float32Array(0));
  const minHz = opts.minHz ?? 80;
  const maxHz = opts.maxHz ?? 14000;
  const res = detectHarmonicSpurs(samples, sr, {
    fftSize: opts.fftSize || 4096,
    madThreshold: opts.madThreshold ?? 6.0,
  });
  const spurs = (res.peaks || []).filter((p) => p.freqHz >= minHz && p.freqHz <= maxHz);
  if (!spurs.length) {
    return { detected: false, fundamentalHz: 500, harmonics: 4, q: 12, spurs: [] };
  }
  const sorted = spurs.slice().sort((a, b) => a.freqHz - b.freqHz);
  const f0 = Math.max(30, Math.min(8000, sorted[0].freqHz));
  let maxH = 1;
  for (const s of sorted) {
    const ratio = s.freqHz / f0;
    const nearest = Math.round(ratio);
    if (nearest >= 1 && nearest <= 16 && Math.abs(ratio - nearest) < 0.08) {
      if (nearest > maxH) maxH = nearest;
    }
  }
  return {
    detected: true,
    fundamentalHz: Number(f0.toFixed(1)),
    harmonics: Math.max(1, Math.min(16, maxH)),
    q: Number(opts.q ?? 14),
    spurs: sorted,
  };
}
