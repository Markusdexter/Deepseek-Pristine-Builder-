/**
 * AetherMix Pro v1.7 Milestone 1 (V17-1) — Live AudioWorklet Linear-Phase Kaiser FIR EQ (#20)
 * Integrated with Automatic PDC (#89).
 *
 * Citations:
 *   - Oppenheim & Schafer (2009), "Discrete-Time Signal Processing", 3rd ed., §7.5 (Kaiser Window FIR)
 *   - Rabiner & Gold (1975), "Theory and Application of Digital Signal Processing" (Type-I Linear Phase)
 *
 * Real-time-safe: pre-allocated circular delay buffers and coefficient buffers;
 * zero heap allocations inside process().
 */

export const LINPHASEEQ_DEFAULTS = Object.freeze({
  taps: 127,
  lowGainDb: 0,
  lowFreqHz: 150,
  midGainDb: 0,
  midFreqHz: 1000,
  midQ: 1.2,
  highGainDb: 0,
  highFreqHz: 6000,
  mix: 1.0,
});

/** Zero-order modified Bessel function of the first kind I0(x). */
function besselI0(x) {
  let sum = 1.0;
  let term = 1.0;
  const halfX = 0.5 * x;
  for (let k = 1; k <= 25; k++) {
    term *= (halfX / k) * (halfX / k);
    sum += term;
    if (term < 1e-14 * sum) break;
  }
  return sum;
}

/** Smooth target linear magnitude response for 3-band linear-phase EQ at frequency fHz. */
function targetEqMag(fHz, p) {
  const f = Math.max(1e-3, fHz);
  let db = 0;

  // Low shelf (2nd-order smooth transition around lowFreqHz)
  if (Math.abs(p.lowGainDb) > 1e-6) {
    const r = f / Math.max(20, p.lowFreqHz);
    const w = 1 / (1 + Math.pow(r, 4));
    db += p.lowGainDb * w;
  }

  // Mid parametric bell (Gaussian-log / Lorentzian resonance around midFreqHz)
  if (Math.abs(p.midGainDb) > 1e-6) {
    const fc = Math.max(40, p.midFreqHz);
    const q = Math.max(0.25, Math.min(12, p.midQ));
    const x = q * (f / fc - fc / f);
    const w = 1 / (1 + x * x);
    db += p.midGainDb * w;
  }

  // High shelf (2nd-order smooth transition around highFreqHz)
  if (Math.abs(p.highGainDb) > 1e-6) {
    const r = f / Math.max(500, p.highFreqHz);
    const r4 = Math.pow(r, 4);
    const w = r4 / (1 + r4);
    db += p.highGainDb * w;
  }

  return Math.pow(10, db / 20);
}

/**
 * Design a strictly symmetric Type-I linear-phase FIR EQ impulse response
 * using frequency-sampling + Kaiser window (beta = 6.0).
 *
 * @param {Partial<typeof LINPHASEEQ_DEFAULTS>} params
 * @param {number} [sampleRate=48000]
 * @returns {Float64Array}
 */
export function designLinearPhaseEqKernel(params = {}, sampleRate = 48000) {
  const p = { ...LINPHASEEQ_DEFAULTS, ...params };
  const rawTaps = Number(p.taps) || 127;
  // Force odd Type-I tap count in [31, 255]
  const N = Math.max(31, Math.min(255, (rawTaps | 1)));
  const c = (N - 1) >>> 1;
  const h = new Float64Array(N);

  // Exact unity impulse when all bands are 0 dB -> < -120 dB flat null with PDC
  if (Math.abs(p.lowGainDb) < 1e-6 && Math.abs(p.midGainDb) < 1e-6 && Math.abs(p.highGainDb) < 1e-6) {
    h[c] = 1.0;
    return h;
  }

  // Oversampled frequency-sampling IDFT (M = 512 bins covering 0..Nyquist)
  const M = 512;
  const nyq = sampleRate * 0.5;
  const H = new Float64Array(M + 1);
  for (let k = 0; k <= M; k++) {
    H[k] = targetEqMag((k / M) * nyq, p);
  }

  const beta = 4.5;
  const invI0Beta = 1.0 / besselI0(beta);
  const win = new Float64Array(c + 1);
  for (let d = 0; d <= c; d++) {
    const u = d / c;
    win[d] = besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) * invI0Beta;
  }

  // Helper: Type-I symmetric cosine IDFT + Kaiser window
  const idftFromSpec = (spec, outHalf) => {
    for (let d = 0; d <= c; d++) {
      let sum = spec[0] + spec[M] * (d & 1 ? -1 : 1);
      const step = (Math.PI * d) / M;
      for (let k = 1; k < M; k++) sum += 2.0 * spec[k] * Math.cos(step * k);
      outHalf[d] = (sum / (2 * M)) * win[d];
    }
  };

  // Pass 1: initial Kaiser-windowed FIR
  const half = new Float64Array(c + 1);
  idftFromSpec(H, half);

  // Pass 2: 1-step residual error correction in frequency domain (keeps exact Type-I symmetry!)
  const errSpec = new Float64Array(M + 1);
  for (let k = 0; k <= M; k++) {
    const omega = (Math.PI * k) / M;
    let resp = half[0];
    for (let d = 1; d <= c; d++) resp += 2.0 * half[d] * Math.cos(omega * d);
    errSpec[k] = H[k] - resp;
  }
  const corrHalf = new Float64Array(c + 1);
  idftFromSpec(errSpec, corrHalf);

  for (let d = 0; d <= c; d++) {
    const val = half[d] + corrHalf[d];
    h[c + d] = val;
    h[c - d] = val;
  }

  return h;
}

const RING_SIZE = 512;
const RING_MASK = RING_SIZE - 1;

/**
 * Real-time AudioWorklet kernel for Linear-Phase Kaiser FIR EQ (#20).
 * Reports exact constant group delay `latencySamples = (taps - 1) >>> 1` for Automatic PDC (#89).
 */
export class LinearPhaseFirEqKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...LINPHASEEQ_DEFAULTS };
    this._bufL = new Float64Array(RING_SIZE);
    this._bufR = new Float64Array(RING_SIZE);
    this._wr = 0;
    this._coeffs = new Float64Array(255);
    this._taps = 127;
    this.latencySamples = 63;
    this.bypass = false;
    this.meter = { grDb: 0, latencySamples: 63 };
    this._peakOut = 0;
    this._rebuildKernel();
  }

  _rebuildKernel() {
    const h = designLinearPhaseEqKernel(this.params, this.sampleRate);
    this._taps = h.length;
    this.latencySamples = (this._taps - 1) >>> 1;
    this.meter.latencySamples = this.latencySamples;
    this._coeffs.fill(0);
    this._coeffs.set(h);
  }

  getParams() {
    return { ...this.params };
  }

  setParams(next = {}) {
    if (!next) return;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    let dirty = false;
    for (const k of Object.keys(LINPHASEEQ_DEFAULTS)) {
      if (next[k] === undefined) continue;
      let v = Number(next[k]);
      if (!Number.isFinite(v)) continue;
      if (k === "taps") v = v <= 79 ? 63 : (v <= 191 ? 127 : 255);
      else if (k === "lowGainDb" || k === "midGainDb" || k === "highGainDb") v = clamp(v, -18, 18);
      else if (k === "lowFreqHz") v = clamp(v, 20, 1000);
      else if (k === "midFreqHz") v = clamp(v, 100, 12000);
      else if (k === "midQ") v = clamp(v, 0.25, 12);
      else if (k === "highFreqHz") v = clamp(v, 1000, 18000);
      else if (k === "mix") v = clamp(v, 0, 1);
      if (this.params[k] !== v) {
        this.params[k] = v;
        if (k !== "mix") dirty = true;
      }
    }
    if (dirty) this._rebuildKernel();
  }

  setBypass(b) {
    this.bypass = Boolean(b);
  }

  snapBypass() {}

  reset() {
    this._bufL.fill(0);
    this._bufR.fill(0);
    this._wr = 0;
    this._peakOut = 0;
  }

  process(channelsOrInL, nOrInR, outL, outR, nArg) {
    let inL, inR, oL, oR, count;
    if (Array.isArray(channelsOrInL)) {
      inL = channelsOrInL[0];
      inR = channelsOrInL[1] || channelsOrInL[0];
      oL = inL;
      oR = inR;
      count = Number.isFinite(nOrInR) ? Math.min(nOrInR, inL.length) : inL.length;
    } else {
      inL = channelsOrInL;
      inR = nOrInR || channelsOrInL;
      oL = outL || inL;
      oR = outR || inR;
      count = Number.isFinite(nArg) ? Math.min(nArg, inL.length) : inL.length;
    }
    const bufL = this._bufL;
    const bufR = this._bufR;
    const h = this._coeffs;
    const taps = this._taps;
    const center = this.latencySamples;
    const wet = this.params.mix;
    const dry = 1.0 - wet;
    let wr = this._wr;
    let pk = 0;

    for (let i = 0; i < count; i++) {
      const xL = Number.isFinite(inL[i]) ? inL[i] : 0;
      const xR = Number.isFinite(inR[i]) ? inR[i] : 0;
      bufL[wr] = xL;
      bufR[wr] = xR;

      if (this.bypass) {
        const dIdx = (wr - center) & RING_MASK;
        oL[i] = bufL[dIdx];
        oR[i] = bufR[dIdx];
        wr = (wr + 1) & RING_MASK;
        continue;
      }

      let accL = 0;
      let accR = 0;
      for (let k = 0; k < taps; k++) {
        const idx = (wr - k) & RING_MASK;
        const c = h[k];
        accL += bufL[idx] * c;
        accR += bufR[idx] * c;
      }

      if (dry > 1e-6) {
        const dIdx = (wr - center) & RING_MASK;
        accL = accL * wet + bufL[dIdx] * dry;
        accR = accR * wet + bufR[dIdx] * dry;
      }

      oL[i] = Number.isFinite(accL) ? accL : 0;
      oR[i] = Number.isFinite(accR) ? accR : 0;
      const a = Math.max(Math.abs(oL[i]), Math.abs(oR[i]));
      if (a > pk) pk = a;
      wr = (wr + 1) & RING_MASK;
    }

    this._wr = wr;
    this._peakOut = pk;
  }

  getMeter() {
    return { grDb: 0, latencySamples: this.latencySamples, taps: this._taps, peakOut: this._peakOut };
  }
}
