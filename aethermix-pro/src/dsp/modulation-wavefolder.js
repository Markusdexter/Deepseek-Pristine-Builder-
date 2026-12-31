/**
 * AetherMix Pro v1.5 — ADAA1 Wavefolder (Algo #33) & Stereo Chorus/Flanger (Algo #43)
 *
 * Implements:
 *   - Algo #33: Wavefolder — sin(pi * x) with exact first antiderivative F1(x) = -cos(pi * x) / pi
 *     for first-order Antiderivative Anti-Aliasing (ADAA1), plus symmetric triangle wavefolder
 *     and post-asymmetry DC blocker (Rule 0.2).
 *   - Algo #43: Stereo Chorus / Flanger — modulated delay D(t) = D0 + depth * sin(2*pi*f*t)
 *     using power-of-two bitmask ring buffers (Algo #7) with 4-point cubic Hermite interpolation
 *     (Algo #41), quadrature stereo LFO, feedback clamped strictly |g| < 0.92 (Algo #42), and
 *     sample-identical bypass (Algo #100).
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { clamp, DcBlocker, flushDenormal, OnePoleSmoother } from "./kernels.js";

const PI = Math.PI;
const INV_PI = 1 / Math.PI;
const ADAA_EPS = 1e-4;

// ─── Algo #33: ADAA1 Wavefolder ──────────────────────────────────────────────

/** Exact first antiderivative of sin(pi * x): F1(x) = -cos(pi * x) / pi. */
export function wavefoldSinF1(x) {
  return -Math.cos(PI * x) * INV_PI;
}

/** Exact second antiderivative of sin(pi * x): F2(x) = -sin(pi * x) / pi^2. */
export function wavefoldSinF2(x) {
  return -Math.sin(PI * x) * INV_PI * INV_PI;
}

function sinAdaa2Step(x0, x1, x2, d1Prev) {
  const diff1 = x0 - x1;
  const d1Curr = Math.abs(diff1) < ADAA_EPS
    ? wavefoldSinF1(0.5 * (x0 + x1))
    : (wavefoldSinF2(x0) - wavefoldSinF2(x1)) / diff1;
  const span = x0 - x2;
  let y;
  if (Math.abs(span) < ADAA_EPS) {
    const xb = 0.5 * (x0 + x2);
    const db = xb - x1;
    y = Math.abs(db) < ADAA_EPS
      ? Math.sin(PI * 0.5 * (xb + x1))
      : (2 * (wavefoldSinF1(xb) - (wavefoldSinF2(xb) - wavefoldSinF2(x1)) / db)) / db;
  } else {
    y = (2 * (d1Curr - d1Prev)) / span;
  }
  return { y, d1Curr };
}

/** Symmetric triangle wavefolder mapping R -> [-1, 1] with period 4. */
export function wavefoldTriangle(x) {
  // Shift by +1, wrap modulo 4 into [0, 4), fold to [-1, 1]
  let t = ((x + 1) % 4 + 4) % 4;
  return t <= 2 ? t - 1 : 3 - t;
}

/** Exact first antiderivative of wavefoldTriangle(x) for ADAA1 triangle folding. */
export function wavefoldTriangleF1(x) {
  const k = Math.floor((x + 1) / 4);
  const t = x + 1 - 4 * k; // t in [0, 4)
  // Integral of wavefoldTriangle over one full period [0, 4) is 0, so F1 is periodic!
  if (t <= 2) {
    return 0.5 * t * t - t;
  }
  const u = t - 2;
  return u - 0.5 * u * u;
}

/**
 * Stateless ADAA2 sine wavefolder (using exact F1 & F2 antiderivatives of sin(pi*x)).
 * Exported as wavefoldSinAdaa1 (compat alias) and wavefoldSinAdaa2.
 * @param {Float32Array} input
 * @param {number} [drive=2.0]
 * @returns {Float32Array}
 */
export function wavefoldSinAdaa2(input, drive = 2.0) {
  const out = new Float32Array(input.length);
  if (input.length === 0) return out;
  let x2 = input[0] * drive;
  let x1 = x2;
  let d1Prev = wavefoldSinF1(x1);
  out[0] = Math.sin(PI * x1);
  for (let i = 1; i < input.length; i++) {
    const x0 = input[i] * drive;
    const step = sinAdaa2Step(x0, x1, x2, d1Prev);
    out[i] = step.y;
    x2 = x1;
    x1 = x0;
    d1Prev = step.d1Curr;
  }
  return out;
}
export const wavefoldSinAdaa1 = wavefoldSinAdaa2;

export const WAVEFOLDER_DEFAULTS = Object.freeze({
  bypass: false,
  shape: "sine",     // "sine" | "triangle"
  drive: 2.0,        // 0.5 .. 8.0
  symmetry: 0.0,     // -0.5 .. +0.5 DC bias before folding (even harmonics)
  mix: 1.0,
});

/**
 * Stereo ADAA1 Wavefolder Kernel with pre-fold symmetry bias & post-fold DC blocker (Rule 0.2).
 */
export class WavefolderKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...WAVEFOLDER_DEFAULTS };
    this.x1 = [0, 0];
    this.f1 = [wavefoldSinF1(0), wavefoldSinF1(0)];
    this.dc = [new DcBlocker(sampleRate), new DcBlocker(sampleRate)];
    this.driveSm = new OnePoleSmoother(sampleRate, 10, WAVEFOLDER_DEFAULTS.drive);
    this.mixSm = new OnePoleSmoother(sampleRate, 10, WAVEFOLDER_DEFAULTS.mix);
  }

  setParams(patch = {}) {
    const p = this.params;
    if (typeof patch.bypass === "boolean") p.bypass = patch.bypass;
    if (patch.shape === "sine" || patch.shape === "triangle") p.shape = patch.shape;
    if (typeof patch.drive === "number") p.drive = clamp(patch.drive, 0.25, 8.0);
    if (typeof patch.symmetry === "number") p.symmetry = clamp(patch.symmetry, -0.5, 0.5);
    if (typeof patch.mix === "number") p.mix = clamp(patch.mix, 0, 1);
    this.driveSm.setTarget(p.drive);
    this.mixSm.setTarget(p.mix);
  }

  reset() {
    this.x1[0] = 0; this.x1[1] = 0;
    const z = this.params.shape === "triangle" ? wavefoldTriangleF1(0) : wavefoldSinF1(0);
    this.f1[0] = z; this.f1[1] = z;
    this.dc[0].reset(); this.dc[1].reset();
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass) return;
    const nCh = Math.min(2, channels.length);
    const isTri = this.params.shape === "triangle";
    const sym = this.params.symmetry;

    for (let i = 0; i < blockSize; i++) {
      const drv = this.driveSm.next();
      const mix = this.mixSm.next();
      for (let c = 0; c < nCh; c++) {
        const dry = channels[c][i];
        const x0 = dry * drv + sym;
        const f1Curr = isTri ? wavefoldTriangleF1(x0) : wavefoldSinF1(x0);
        const diff = x0 - this.x1[c];
        let wet;
        if (Math.abs(diff) < ADAA_EPS) {
          const mid = 0.5 * (x0 + this.x1[c]);
          wet = isTri ? wavefoldTriangle(mid) : Math.sin(PI * mid);
        } else {
          wet = (f1Curr - this.f1[c]) / diff;
        }
        this.x1[c] = x0;
        this.f1[c] = f1Curr;
        // Remove DC offset introduced by asymmetric folding (Rule 0.2)
        if (Math.abs(sym) > 1e-5) {
          wet = this.dc[c].process(wet);
        }
        const out = dry * (1 - mix) + wet * mix;
        channels[c][i] = Math.abs(out) < 1e-12 ? 0 : out;
      }
    }
  }
}

// ─── Algo #43: Stereo Chorus / Flanger (Cubic Hermite Fractional Delay) ──────

/** Power-of-two ring buffer with 4-point cubic Hermite fractional delay read (Algo #7 & #41). */
class HermiteDelayLine {
  constructor(minSamples) {
    let size = 1;
    while (size < Math.max(16, minSamples + 8)) size <<= 1;
    this.buf = new Float64Array(size);
    this.mask = size - 1;
    this.writePos = 0;
  }

  reset() {
    this.buf.fill(0);
    this.writePos = 0;
  }

  write(x) {
    this.buf[this.writePos] = flushDenormal(x);
    this.writePos = (this.writePos + 1) & this.mask;
  }

  read(delaySamples) {
    const d = Math.max(1, Math.min(this.mask - 3, delaySamples));
    const intPart = Math.floor(d);
    const frac = d - intPart;
    const base = this.writePos - intPart;
    const m = this.mask;
    const ym1 = this.buf[(base + 1) & m];
    const y0 = this.buf[base & m];
    const y1 = this.buf[(base - 1) & m];
    const y2 = this.buf[(base - 2) & m];
    // 4-point, 3rd-order Hermite interpolation
    const c0 = y0;
    const c1 = 0.5 * (y1 - ym1);
    const c2 = ym1 - 2.5 * y0 + 2 * y1 - 0.5 * y2;
    const c3 = 0.5 * (y2 - ym1) + 1.5 * (y0 - y1);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }
}

export const CHORUS_DEFAULTS = Object.freeze({
  bypass: false,
  mode: "chorus",    // "chorus" | "flanger"
  baseDelayMs: 14.0, // chorus: ~10-25 ms, flanger: ~1-6 ms
  depthMs: 4.5,
  rateHz: 0.65,
  feedback: 0.15,    // clamped strictly to [-0.90, 0.90] (Algo #42 stability)
  mix: 0.45,
});

/**
 * Stereo Modulated Chorus / Flanger Kernel with quadrature LFO & cubic Hermite delay.
 */
export class ChorusFlangerKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...CHORUS_DEFAULTS };
    const maxSamples = Math.ceil(0.08 * sampleRate); // 80 ms max delay
    this.delayL = new HermiteDelayLine(maxSamples);
    this.delayR = new HermiteDelayLine(maxSamples);
    this.phase = 0;
    this.mixSm = new OnePoleSmoother(sampleRate, 10, CHORUS_DEFAULTS.mix);
    this.fbSm = new OnePoleSmoother(sampleRate, 10, CHORUS_DEFAULTS.feedback);
  }

  setParams(patch = {}) {
    const p = this.params;
    if (typeof patch.bypass === "boolean") p.bypass = patch.bypass;
    if (patch.mode === "chorus" || patch.mode === "flanger") p.mode = patch.mode;
    if (typeof patch.baseDelayMs === "number") p.baseDelayMs = clamp(patch.baseDelayMs, 0.5, 45);
    if (typeof patch.depthMs === "number") p.depthMs = clamp(patch.depthMs, 0, 20);
    if (typeof patch.rateHz === "number") p.rateHz = clamp(patch.rateHz, 0.05, 8.0);
    if (typeof patch.feedback === "number") p.feedback = clamp(patch.feedback, -0.9, 0.9);
    if (typeof patch.mix === "number") p.mix = clamp(patch.mix, 0, 1);
    this.mixSm.setTarget(p.mix);
    this.fbSm.setTarget(p.feedback);
  }

  reset() {
    this.delayL.reset();
    this.delayR.reset();
    this.phase = 0;
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass) return;
    const L = channels[0];
    const R = channels[1] || channels[0];
    const sr = this.sampleRate;
    const p = this.params;
    const d0Ms = p.mode === "flanger" ? Math.min(p.baseDelayMs, 8.0) : p.baseDelayMs;
    const depthMs = Math.min(p.depthMs, Math.max(0.1, d0Ms - 0.3));
    const phaseInc = (2 * PI * p.rateHz) / sr;

    for (let i = 0; i < blockSize; i++) {
      const mix = this.mixSm.next();
      const fb = this.fbSm.next();
      const lfoL = Math.sin(this.phase);
      const lfoR = Math.cos(this.phase); // 90 deg quadrature stereo spread
      this.phase += phaseInc;
      if (this.phase >= 2 * PI) this.phase -= 2 * PI;

      const dSampL = ((d0Ms + depthMs * lfoL) / 1000) * sr;
      const dSampR = ((d0Ms + depthMs * lfoR) / 1000) * sr;

      const wetL = this.delayL.read(dSampL);
      const wetR = this.delayR.read(dSampR);

      const inL = L[i];
      const inR = R[i];
      this.delayL.write(inL + fb * wetL);
      this.delayR.write(inR + fb * wetR);

      const outL = inL * (1 - mix) + wetL * mix;
      const outR = inR * (1 - mix) + wetR * mix;
      L[i] = Math.abs(outL) < 1e-10 ? 0 : outL;
      if (channels[1]) R[i] = Math.abs(outR) < 1e-10 ? 0 : outR;
    }
  }
}
