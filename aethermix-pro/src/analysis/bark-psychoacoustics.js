/**
 * AetherMix Pro v2.0 Milestone 1 (V20-1) — 24-Band Bark Psychoacoustic Engine & Sub-80 Hz Parallel Bus
 *   - Zwicker 24 critical Bark bands (20 Hz – 15.5 kHz)
 *   - Schroeder psychoacoustic spreading function S(dz) for inter-band masking prediction
 *   - Bricasti-style Sub-80 Hz parallel engine (Sub80ParallelKernel, 'sub80bus') with LR4 crossover & mono sub
 */

export const BARK_BAND_EDGES_HZ = Object.freeze([
  20, 100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480,
  1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500,
]);

/** Zwicker / Traunmüller frequency-to-Bark mapping z(f). */
export function hzToBark(f) {
  const hz = Math.max(0, Number(f) || 0);
  return 13 * Math.atan(0.00076 * hz) + 3.5 * Math.atan(Math.pow(hz / 7500, 2));
}

/**
 * Schroeder psychoacoustic spreading function S(dz) in dB.
 * dz = z_maskee - z_masker (positive dz = upward frequency masking).
 * Normalized so peak at dz ≈ 0 is ~0 dB.
 */
export function schroederSpreadingDb(dz) {
  const x = dz + 0.474;
  return 15.81 + 7.5 * x - 17.5 * Math.sqrt(1 + x * x);
}

import { fftRadix2 } from "../analysis.js";

// Precomputed 24x24 linear-power Schroeder spreading matrix (eliminates 576 Math.pow/sqrt calls per spectrum)
const SCHROEDER_SPREAD_MATRIX = (() => {
  const m = new Float64Array(24 * 24);
  for (let i = 0; i < 24; i++) {
    for (let j = 0; j < 24; j++) {
      m[i * 24 + j] = Math.pow(10, schroederSpreadingDb(i - j) / 10);
    }
  }
  return m;
})();

const _BARK_SCRATCH = new Map();
function getBarkScratch(N) {
  let s = _BARK_SCRATCH.get(N);
  if (s) return s;
  const half = N >> 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
  // Precomputed twiddles for N/2 -> N Real-FFT unpack: exp(-i * 2*pi*k / N)
  const rCos = new Float64Array(half);
  const rSin = new Float64Array(half);
  const angStep = (-2 * Math.PI) / N;
  for (let k = 0; k < half; k++) {
    rCos[k] = Math.cos(angStep * k);
    rSin[k] = Math.sin(angStep * k);
  }
  s = {
    half,
    win,
    re: new Float64Array(half),
    im: new Float64Array(half),
    rCos,
    rSin,
    power: new Float64Array(half + 1)
  };
  _BARK_SCRATCH.set(N, s);
  return s;
}

// Legacy local helper removed in favor of cached fftRadix2 in ../analysis.js
function _unusedOldFft(re, im) {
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

/**
 * Compute 24-band Bark power spectrum, Schroeder-spread excitation pattern, and masking thresholds.
 */
export function computeBarkSpectrum(samples, sampleRate = 48000, fftSize = 4096) {
  const src = samples && typeof samples.getChannelData === "function" ? samples.getChannelData(0) : samples;
  const N = Math.max(256, 1 << Math.round(Math.log2(fftSize)));
  const hop = N >> 1;
  const { half, win, re, im, rCos, rSin, power } = getBarkScratch(N);
  power.fill(0);
  const scale = 1 / (N * N * 0.25);

  let frames = 0;
  for (let start = 0; start < src.length; start += hop) {
    re.fill(0); im.fill(0);
    const copyLen = Math.min(N, src.length - start);
    // Pack even samples into re[j], odd samples into im[j] for N/2-point Real-FFT
    const pairs = copyLen >> 1;
    for (let j = 0; j < pairs; j++) {
      const idx = j << 1;
      const s0 = src[start + idx];
      const s1 = src[start + idx + 1];
      re[j] = (Number.isFinite(s0) ? s0 : 0) * win[idx];
      im[j] = (Number.isFinite(s1) ? s1 : 0) * win[idx + 1];
    }
    if (copyLen & 1) {
      const sLast = src[start + copyLen - 1];
      re[pairs] = (Number.isFinite(sLast) ? sLast : 0) * win[copyLen - 1];
    }

    fftRadix2(re, im);

    // Unpack DC (k=0) and Nyquist (k=N/2)
    const dc = re[0] + im[0];
    const nyq = re[0] - im[0];
    power[0] += dc * dc * scale;
    power[half] += nyq * nyq * scale;

    // Unpack bins k = 1 .. N/4 and mirror bins half - k simultaneously
    const quarter = half >> 1;
    for (let k = 1; k <= quarter; k++) {
      const mk = half - k;
      const rk = re[k], ik = im[k];
      const rmk = re[mk], imk = im[mk];

      const er = 0.5 * (rk + rmk);
      const ei = 0.5 * (ik - imk);
      const or = 0.5 * (ik + imk);
      const oi = 0.5 * (rmk - rk);

      const wr = rCos[k], wi = rSin[k];
      const tr = wr * or - wi * oi;
      const ti = wr * oi + wi * or;

      const xkr = er + tr, xki = ei + ti;
      power[k] += (xkr * xkr + xki * xki) * scale;

      if (k !== mk) {
        const xmkr = er - tr, xmki = ti - ei;
        power[mk] += (xmkr * xmkr + xmki * xmki) * scale;
      }
    }
    frames++;
    if (start + N >= src.length) break;
  }
  if (frames > 0) for (let k = 0; k < power.length; k++) power[k] /= frames;

  const bandPower = new Float64Array(24);
  const binHz = sampleRate / N;
  for (let b = 0; b < 24; b++) {
    const lo = Math.max(1, Math.floor(BARK_BAND_EDGES_HZ[b] / binHz));
    const hi = Math.min(N >> 1, Math.ceil(BARK_BAND_EDGES_HZ[b + 1] / binHz));
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += power[k];
    bandPower[b] = Math.max(1e-12, sum);
  }

  // Convolve band powers with precomputed 24x24 Schroeder spreading matrix
  const spreadPower = new Float64Array(24);
  for (let i = 0; i < 24; i++) {
    let acc = 0;
    const row = i * 24;
    for (let j = 0; j < 24; j++) acc += bandPower[j] * SCHROEDER_SPREAD_MATRIX[row + j];
    spreadPower[i] = Math.max(1e-12, acc);
  }

  const bandEnergiesDb = Array.from(bandPower, (p) => 10 * Math.log10(p));
  const spreadEnergiesDb = Array.from(spreadPower, (p) => 10 * Math.log10(p));
  // Tone-masking-noise offset (~14.5 + z dB, simplified psychoacoustic threshold)
  const maskingThresholdsDb = spreadEnergiesDb.map((db, b) => db - (14.5 - 0.1 * b));

  let weightedZ = 0, totalP = 0;
  for (let b = 0; b < 24; b++) { weightedZ += (b + 0.5) * bandPower[b]; totalP += bandPower[b]; }
  const spectralCentroidBark = totalP > 0 ? (weightedZ / totalP) : 0;

  // Mud index: 200-510 Hz (bands 2..4) vs 1.5-4.4 kHz (bands 11..17)
  const mudAvg = (bandEnergiesDb[2] + bandEnergiesDb[3] + bandEnergiesDb[4]) / 3;
  const presAvg = (bandEnergiesDb[11] + bandEnergiesDb[12] + bandEnergiesDb[13] + bandEnergiesDb[14] + bandEnergiesDb[15]) / 5;

  return {
    bandEnergiesDb,
    spreadEnergiesDb,
    maskingThresholdsDb,
    spectralCentroidBark,
    mudIndexDb: mudAvg - presAvg,
  };
}

/**
 * Compute psychoacoustic masking of targetBuf by maskerBuf across all 24 Bark bands.
 */
export function computeBarkMaskingReport(targetBuf, maskerBuf, sampleRate = 48000) {
  const tSpec = computeBarkSpectrum(targetBuf, sampleRate);
  const mSpec = computeBarkSpectrum(maskerBuf, sampleRate);
  const maskedBands = [];
  let totalMaskingDb = 0;
  for (let b = 0; b < 24; b++) {
    // Masking excess when masker spread energy exceeds target energy minus 6 dB
    const excessDb = mSpec.spreadEnergiesDb[b] - tSpec.bandEnergiesDb[b];
    if (excessDb > -6 && tSpec.bandEnergiesDb[b] > -65) {
      const severity = Math.max(0, excessDb + 6);
      totalMaskingDb += severity;
      maskedBands.push({
        band: b,
        lowHz: BARK_BAND_EDGES_HZ[b],
        highHz: BARK_BAND_EDGES_HZ[b + 1],
        centerHz: Math.round(Math.sqrt(BARK_BAND_EDGES_HZ[b] * BARK_BAND_EDGES_HZ[b + 1])),
        maskingExcessDb: Number(severity.toFixed(2)),
        suggestedCutDb: Number((-Math.min(4.5, severity * 0.35)).toFixed(2)),
      });
    }
  }
  return {
    targetSpectrum: tSpec,
    maskerSpectrum: mSpec,
    maskedBands,
    totalMaskingDb: Number(totalMaskingDb.toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// Bricasti-Style Sub-80 Hz Parallel Engine ('sub80bus')
// ---------------------------------------------------------------------------
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

class Biquad2 {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
  setButterworth(type, fc, sr) {
    const w0 = 2 * Math.PI * clamp(fc, 20, sr * 0.45) / sr;
    const cos = Math.cos(w0), sin = Math.sin(w0);
    const alpha = sin / Math.SQRT2;
    const a0 = 1 + alpha;
    if (type === "lp") {
      this.b0 = ((1 - cos) / 2) / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = ((1 + cos) / 2) / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  reset() { this.z1 = 0; this.z2 = 0; }
  process(x) {
    const y = this.b0 * x + this.z1;
    const z1 = this.b1 * x - this.a1 * y + this.z2;
    const z2 = this.b2 * x - this.a2 * y;
    this.z1 = Math.abs(z1) < 1e-20 ? 0 : z1;
    this.z2 = Math.abs(z2) < 1e-20 ? 0 : z2;
    return y;
  }
}

export const SUB80BUS_DEFAULTS = Object.freeze({
  cutoffHz: 80,
  subGainDb: 0.0,
  subPunch: 0.3,
  monoSub: true,
  mix: 1.0,
  bypass: false,
});

export class Sub80ParallelKernel {
  static id = "sub80bus";
  static name = "Sub-80 Hz Parallel Engine";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this.bypass = false;
    this.p = { ...SUB80BUS_DEFAULTS };
    // LR4 (2 cascaded Butterworth 2nd-order) per channel for LP and HP
    this._lp1 = [new Biquad2(), new Biquad2()];
    this._lp2 = [new Biquad2(), new Biquad2()];
    this._hp1 = [new Biquad2(), new Biquad2()];
    this._hp2 = [new Biquad2(), new Biquad2()];
    this._env = 0;
    this._att = Math.exp(-1 / (0.008 * sampleRate));
    this._rel = Math.exp(-1 / (0.090 * sampleRate));
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.cutoffHz)) this.p.cutoffHz = clamp(patch.cutoffHz, 40, 160);
    if (Number.isFinite(patch.subGainDb)) this.p.subGainDb = clamp(patch.subGainDb, -12, 12);
    if (Number.isFinite(patch.subPunch)) this.p.subPunch = clamp(patch.subPunch, 0, 1);
    if (typeof patch.monoSub === "boolean") this.p.monoSub = patch.monoSub;
    if (Number.isFinite(patch.mix)) this.p.mix = clamp(patch.mix, 0, 1);
    this.p.bypass = this.bypass;
    for (let c = 0; c < 2; c++) {
      this._lp1[c].setButterworth("lp", this.p.cutoffHz, this.sampleRate);
      this._lp2[c].setButterworth("lp", this.p.cutoffHz, this.sampleRate);
      this._hp1[c].setButterworth("hp", this.p.cutoffHz, this.sampleRate);
      this._hp2[c].setButterworth("hp", this.p.cutoffHz, this.sampleRate);
    }
  }

  setBypass(b) { this.bypass = Boolean(b); this.p.bypass = this.bypass; }
  snapBypass() {}
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() {
    for (let c = 0; c < 2; c++) {
      this._lp1[c].reset(); this._lp2[c].reset();
      this._hp1[c].reset(); this._hp2[c].reset();
    }
    this._env = 0;
    this.meter.grDb = 0;
  }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    const isStereo = channels.length >= 2;
    const L = channels[0];
    const R = isStereo ? channels[1] : null;
    const subGain = Math.pow(10, this.p.subGainDb / 20);
    const punch = this.p.subPunch;
    const monoSub = this.p.monoSub;
    const mix = this.p.mix;
    const att = this._att, rel = this._rel;
    let env = this._env;
    let maxGr = 0;

    for (let i = 0; i < n; i++) {
      const inL = Number.isFinite(L[i]) ? clamp(L[i], -4.0, 4.0) : 0;
      const inR = isStereo ? (Number.isFinite(R[i]) ? clamp(R[i], -4.0, 4.0) : 0) : inL;

      let lowL = this._lp2[0].process(this._lp1[0].process(inL));
      let lowR = isStereo ? this._lp2[1].process(this._lp1[1].process(inR)) : lowL;
      const hiL = this._hp2[0].process(this._hp1[0].process(inL));
      const hiR = isStereo ? this._hp2[1].process(this._hp1[1].process(inR)) : hiL;

      if (monoSub && isStereo) {
        const m = 0.5 * (lowL + lowR);
        lowL = m; lowR = m;
      }

      // Parallel sub punch: gentle peak compression + soft tanh harmonic density
      const det = Math.max(Math.abs(lowL), Math.abs(lowR));
      env = det > env ? (att * env + (1 - att) * det) : (rel * env + (1 - rel) * det);
      const thresh = 0.25;
      let compG = 1.0;
      if (punch > 0 && env > thresh) {
        const overDb = 20 * Math.log10(env / thresh);
        const grDb = overDb * (0.5 * punch);
        compG = Math.pow(10, -grDb / 20);
        if (grDb > maxGr) maxGr = grDb;
      }
      const drive = 1 + punch * 1.2;
      const procLowL = Math.tanh(lowL * compG * drive) / Math.tanh(drive) * subGain;
      const procLowR = Math.tanh(lowR * compG * drive) / Math.tanh(drive) * subGain;

      const wetL = clamp(hiL + procLowL, -4.0, 4.0);
      const wetR = clamp(hiR + procLowR, -4.0, 4.0);
      L[i] = inL * (1 - mix) + wetL * mix;
      if (isStereo) R[i] = inR * (1 - mix) + wetR * mix;
    }
    this._env = Math.abs(env) < 1e-20 ? 0 : env;
    this.meter.grDb = -maxGr;
  }
}
