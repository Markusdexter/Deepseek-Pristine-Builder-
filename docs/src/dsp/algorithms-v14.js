/**
 * AetherMix Pro v1.4 — Core DSP Algorithms Pack (LOCKED IN LAW 1–100 Build Order)
 *
 * Implements the next ordered algorithms from docs/ROADMAP.md:
 *   - Algo #17: Q <-> Octave Bandwidth conversion (2 * asinh(1 / (2Q)) / ln(2))
 *   - Algo #18: TPT / Zero-Delay Feedback State-Variable Filter (Zavalishin VA design)
 *               — unconditionally stable under per-sample cutoff modulation (no zipper noise)
 *   - Algo #20: Linear-Phase Kaiser-Windowed Sinc FIR Filter (exact constant group delay (N-1)/2)
 *   - Algo #23: Peak + RMS Hybrid Combo Detector (peak attack + RMS release)
 *   - Algo #40 & #95: Seeded Paul Kellet Pink Noise Generator, -90 dBFS thermal floor,
 *                     and Part C Pink-Noise Mixing Calibration Gate
 *   - Algo #96: 1 kHz Pivot Tilt EQ Kernel (+high / -low complementary shelves) with bypass null-test
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { Biquad, clamp, dbToGain, flushDenormal, gainToDb } from "./kernels.js";
import { besselI0 } from "../resample.js";
import { LUFSMeter } from "../metering.js";

// ─── Algo #17: Q <-> Octave Bandwidth ────────────────────────────────────────

/**
 * Convert filter Q factor to bandwidth in octaves: BW = 2 * asinh(1 / (2Q)) / ln(2).
 * @param {number} q
 * @returns {number}
 */
export function qToBandwidthOctaves(q) {
  const safeQ = Math.max(1e-6, q);
  return (2 * Math.asinh(1 / (2 * safeQ))) / Math.LN2;
}

/**
 * Convert bandwidth in octaves to filter Q factor: Q = 1 / (2 * sinh(BW * ln(2) / 2)).
 * @param {number} bwOctaves
 * @returns {number}
 */
export function bandwidthOctavesToQ(bwOctaves) {
  const safeBw = Math.max(1e-6, bwOctaves);
  return 1 / (2 * Math.sinh((safeBw * Math.LN2) / 2));
}

// ─── Algo #18: TPT / ZDF State-Variable Filter (Zavalishin) ──────────────────

/**
 * Topology-Preserving Transform (TPT) / Zero-Delay Feedback State-Variable Filter.
 * Guaranteed stable under audio-rate cutoff and resonance modulation without zipper noise.
 * Simultaneously computes 12 dB/oct LP, HP, BP, and Notch outputs.
 */
export class TptSvf {
  /** @param {number} [sampleRate=48000] */
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.ic1eq = 0;
    this.ic2eq = 0;
    this.g = 0;
    this.k = Math.SQRT2;
    this.a1 = 0;
    this.a2 = 0;
    this.a3 = 0;
    this.setParams(1000, Math.SQRT1_2);
  }

  /**
   * Set cutoff frequency (clamped to <= 0.49 * sr per Rule 2.3) and Q factor.
   * @param {number} cutoffHz
   * @param {number} [q=Math.SQRT1_2]
   */
  setParams(cutoffHz, q = Math.SQRT1_2) {
    const fc = clamp(cutoffHz, 5, this.sampleRate * 0.49);
    const Q = Math.max(0.05, q);
    this.g = Math.tan((Math.PI * fc) / this.sampleRate);
    this.k = 1 / Q;
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }

  reset() {
    this.ic1eq = 0;
    this.ic2eq = 0;
  }

  /**
   * Process one sample and return simultaneous { lp, hp, bp, notch } outputs.
   * @param {number} x
   */
  processSample(x) {
    const v3 = x - this.ic2eq;
    const v1 = this.a1 * this.ic1eq + this.a2 * v3;
    const v2 = this.ic2eq + this.a2 * this.ic1eq + this.a3 * v3;
    this.ic1eq = flushDenormal(2 * v1 - this.ic1eq);
    this.ic2eq = flushDenormal(2 * v2 - this.ic2eq);
    const lp = v2;
    const bp = v1;
    const hp = x - this.k * v1 - v2;
    const notch = hp + lp;
    return { lp, hp, bp, notch };
  }
}

// ─── Algo #20: Linear-Phase Kaiser-Windowed Sinc FIR Filter ──────────────────

/**
 * Design a symmetric Type-I linear-phase FIR kernel using a Kaiser window.
 * Exact constant group delay = (taps - 1) / 2 samples.
 *
 * @param {number} sampleRate
 * @param {{ type?: "lowpass"|"highpass"|"bandpass", cutoffHz?: number, lowHz?: number, highHz?: number, taps?: number, beta?: number }} [options]
 * @returns {Float64Array}
 */
export function designLinearPhaseFir(sampleRate, options = {}) {
  const type = options.type || "lowpass";
  let taps = Math.max(9, Math.round(options.taps ?? 129));
  if ((taps & 1) === 0) taps += 1; // Type-I symmetric FIR requires odd length
  const half = (taps - 1) / 2;
  const beta = options.beta ?? 8.0;
  const invI0 = 1 / besselI0(beta);
  const h = new Float64Array(taps);

  const sincLowpass = (fc) => {
    const norm = clamp(fc, 10, sampleRate * 0.49) / sampleRate;
    const out = new Float64Array(taps);
    for (let n = 0; n < taps; n++) {
      const m = n - half;
      const ideal = m === 0 ? 2 * norm : Math.sin(2 * Math.PI * norm * m) / (Math.PI * m);
      const u = (n - half) / half;
      const win = besselI0(beta * Math.sqrt(Math.max(0, 1 - u * u))) * invI0;
      out[n] = ideal * win;
    }
    // Normalize DC gain to 1.0
    let sum = 0;
    for (let n = 0; n < taps; n++) sum += out[n];
    if (Math.abs(sum) > 1e-12) {
      for (let n = 0; n < taps; n++) out[n] /= sum;
    }
    return out;
  };

  if (type === "lowpass") {
    return sincLowpass(options.cutoffHz ?? 2000);
  }
  if (type === "highpass") {
    const lp = sincLowpass(options.cutoffHz ?? 2000);
    for (let n = 0; n < taps; n++) h[n] = -lp[n];
    h[half] += 1.0;
    return h;
  }
  // Bandpass = LP(highHz) - LP(lowHz)
  const lpHi = sincLowpass(options.highHz ?? 4000);
  const lpLo = sincLowpass(options.lowHz ?? 300);
  for (let n = 0; n < taps; n++) h[n] = lpHi[n] - lpLo[n];
  return h;
}

/**
 * Stateful Linear-Phase FIR Filter with explicit latency reporting (Algo #20 & #89).
 */
export class LinearPhaseFir {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = sampleRate;
    this.coeffs = designLinearPhaseFir(sampleRate, options);
    this.taps = this.coeffs.length;
    this.latencySamples = (this.taps - 1) >>> 1;
    this.ring = new Float64Array(this.taps);
    this.pos = 0;
  }

  reset() {
    this.ring.fill(0);
    this.pos = 0;
  }

  processSample(x) {
    const N = this.taps;
    this.ring[this.pos] = x;
    let acc = 0;
    let idx = this.pos;
    for (let k = 0; k < N; k++) {
      acc += this.coeffs[k] * this.ring[idx];
      idx = idx === 0 ? N - 1 : idx - 1;
    }
    this.pos = this.pos + 1 === N ? 0 : this.pos + 1;
    return acc;
  }

  processBuffer(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}

// ─── Algo #23: Peak + RMS Hybrid Combo Detector ──────────────────────────────

/**
 * Runs a fast Peak detector and a smooth RMS detector in parallel and outputs
 * max(peakEnv, rmsEnv): peak catches transients while RMS governs smooth release.
 */
export class PeakRmsComboDetector {
  /**
   * @param {number} [sampleRate=48000]
   * @param {{ peakAttackMs?: number, peakReleaseMs?: number, rmsWindowMs?: number }} [options]
   */
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = sampleRate;
    const pa = Math.max(0.05, options.peakAttackMs ?? 0.5) / 1000;
    const pr = Math.max(1, options.peakReleaseMs ?? 40) / 1000;
    const rw = Math.max(2, options.rmsWindowMs ?? 50) / 1000;
    this.peakAttackCoeff = Math.exp(-1 / (pa * sampleRate));
    this.peakReleaseCoeff = Math.exp(-1 / (pr * sampleRate));
    this.rmsAlpha = 1 - Math.exp(-1 / (rw * sampleRate));
    this.peakEnv = 0;
    this.rmsSq = 0;
  }

  reset() {
    this.peakEnv = 0;
    this.rmsSq = 0;
  }

  processSample(x) {
    const ax = Math.abs(x);
    const pc = ax > this.peakEnv ? this.peakAttackCoeff : this.peakReleaseCoeff;
    this.peakEnv = flushDenormal(pc * this.peakEnv + (1 - pc) * ax);
    this.rmsSq = flushDenormal(this.rmsAlpha * (x * x) + (1 - this.rmsAlpha) * this.rmsSq);
    const rmsEnv = Math.sqrt(Math.max(0, this.rmsSq));
    return this.peakEnv > rmsEnv ? this.peakEnv : rmsEnv;
  }
}

// ─── Algo #40 & #95: Seeded Paul Kellet Pink Noise & Calibration Gate ────────

/**
 * Deterministic Paul Kellet 7-pole pink noise generator (-3 dB/octave, equal energy per octave).
 * Uses explicit LCG PRNG (zero Math.random() per Algo #88).
 */
export class PinkNoiseGenerator {
  /** @param {number} [seed=0x5eed1234] */
  constructor(seed = 0x5eed1234) {
    this.seed = seed >>> 0;
    this.b0 = 0; this.b1 = 0; this.b2 = 0; this.b3 = 0;
    this.b4 = 0; this.b5 = 0; this.b6 = 0;
  }

  _nextWhite() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return (this.seed / 0xffffffff) * 2 - 1;
  }

  nextSample() {
    const w = this._nextWhite();
    this.b0 = 0.99886 * this.b0 + w * 0.0555179;
    this.b1 = 0.99332 * this.b1 + w * 0.0750759;
    this.b2 = 0.96900 * this.b2 + w * 0.1538520;
    this.b3 = 0.86650 * this.b3 + w * 0.3104856;
    this.b4 = 0.55000 * this.b4 + w * 0.5329522;
    this.b5 = -0.7616 * this.b5 - w * 0.0168980;
    const pink = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362;
    this.b6 = w * 0.115926;
    return pink * 0.11; // normalized to ~ -18 dBFS RMS
  }

  /** @param {number} length */
  generate(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.nextSample();
    return out;
  }
}

/**
 * Algo #40: Add optional -90 dBFS deterministic pink thermal noise floor after saturation.
 * @param {Float32Array} buffer Modified in-place
 * @param {number} [levelDb=-90] Target RMS dBFS of thermal noise floor
 * @param {number} [seed=0x7a11a109]
 */
export function addThermalNoiseFloor(buffer, levelDb = -90, seed = 0x7a11a109) {
  const gen = new PinkNoiseGenerator(seed);
  // PinkNoiseGenerator raw RMS is ~0.125 (-18 dBFS), so scale relative to -18 dBFS
  const scale = dbToGain(levelDb + 18);
  for (let i = 0; i < buffer.length; i++) {
    buffer[i] += gen.nextSample() * scale;
  }
  return buffer;
}

/**
 * Algo #95 / LOCKED IN LAW Part C Pink-Noise Mixing Calibration Gate:
 * After balancing tracks against pink noise, checks that mix peak <= -6 dBFS
 * and integrated LUFS >= -20 LUFS (otherwise gain staging needs correction).
 */
export function checkPinkNoiseCalibrationGate(buffer) {
  const sr = buffer.sampleRate || 48000;
  const meter = new LUFSMeter(sr);
  const res = meter.analyzeBuffer(buffer);
  let peak = 0;
  const chCount = buffer.numberOfChannels || 1;
  for (let c = 0; c < chCount; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  const peakDb = gainToDb(peak);
  const integratedLufs = res.integratedLUFS;
  const peakOk = peakDb <= -6.0;
  const lufsOk = integratedLufs >= -20.0;
  return {
    pass: peakOk && lufsOk,
    peakDb,
    integratedLufs,
    note: peakOk && lufsOk
      ? "Gain staging passes pink-noise calibration gate (peak <= -6 dBFS, LUFS >= -20)."
      : `Gain staging out of gate (peak=${peakDb.toFixed(1)} dBFS, LUFS=${integratedLufs.toFixed(1)}); adjust bus trim before mastering.`,
  };
}

// ─── Algo #96: Tilt EQ (1 kHz Pivot Shelf Pair) ──────────────────────────────

export const TILT_EQ_DEFAULTS = Object.freeze({
  bypass: false,
  tiltDb: 0.0,     // -6 to +6 dB (+ = brighter, - = warmer)
  pivotHz: 1000,
});

/**
 * One-knob Tilt EQ: complementary low-shelf (-tiltDb/2) and high-shelf (+tiltDb/2)
 * pivoting smoothly around pivotHz (default 1 kHz). Bypass is sample-identical (#100).
 */
export class TiltEqKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...TILT_EQ_DEFAULTS };
    this.lsL = new Biquad(sampleRate);
    this.lsR = new Biquad(sampleRate);
    this.hsL = new Biquad(sampleRate);
    this.hsR = new Biquad(sampleRate);
    this._updateFilters();
  }

  _updateFilters() {
    const pivot = clamp(this.params.pivotHz ?? 1000, 150, 6000);
    const halfTilt = clamp(this.params.tiltDb ?? 0, -12, 12) * 0.5;
    // Gentle Q = 0.55 creates a smooth linear-in-log-frequency tilt around pivotHz
    this.lsL.set("lowshelf", pivot, 0.55, -halfTilt);
    this.lsR.set("lowshelf", pivot, 0.55, -halfTilt);
    this.hsL.set("highshelf", pivot, 0.55, +halfTilt);
    this.hsR.set("highshelf", pivot, 0.55, +halfTilt);
  }

  setParams(patch = {}) {
    Object.assign(this.params, patch);
    this._updateFilters();
  }

  reset() {
    this.lsL.reset(); this.lsR.reset();
    this.hsL.reset(); this.hsR.reset();
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass || Math.abs(this.params.tiltDb) < 1e-4) return;
    const L = channels[0];
    const R = channels[1] || channels[0];
    for (let i = 0; i < blockSize; i++) {
      L[i] = this.hsL.process(this.lsL.process(L[i]));
      if (channels[1]) {
        R[i] = this.hsR.process(this.lsR.process(R[i]));
      }
    }
  }
}
