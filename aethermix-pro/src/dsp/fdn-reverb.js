/**
 * AetherMix Pro v1.4 — 8-Channel Hadamard Feedback Delay Network (FDN) Reverb
 *
 * Implements:
 *   - Pristine Rule 5.2: Default pre-delay >= 20 ms (24 ms) to preserve dry transients.
 *   - Pristine Rule 5.3 / Algo #47: 8-line FDN with orthogonal Walsh-Hadamard feedback matrix
 *     and per-sample exponentially smoothed decay/damping/diffusion gains (zero zipper noise).
 *   - Algo #48: Allpass diffusion cascade with g = MAXALLPASS * (diffusion / 100).
 *   - Algo #58: Stereo decorrelated output tap matrix.
 *   - Algo #98: Offline FDN impulse response synthesis for zero-latency ConvolverNode playback.
 *   - Algo #100: Sample-identical bypass null-test identity.
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { clamp, flushDenormal, OnePoleSmoother } from "./kernels.js";

/** Power-of-two bitmask ring delay line (Algo #7: bitmask instead of modulo). */
class RingDelay {
  constructor(minCapacity) {
    let size = 1;
    while (size < Math.max(4, minCapacity + 2)) size <<= 1;
    this.buf = new Float64Array(size);
    this.mask = size - 1;
    this.writePos = 0;
  }
  reset() {
    this.buf.fill(0);
    this.writePos = 0;
  }
  read(delaySamples) {
    return this.buf[(this.writePos - delaySamples) & this.mask];
  }
  write(x) {
    this.buf[this.writePos] = x;
    this.writePos = (this.writePos + 1) & this.mask;
  }
}

export const MAX_ALLPASS_G = 0.72;
const INV_SQRT8 = 1 / Math.sqrt(8);

// 8 mutually-prime tank delay lengths in samples at 48 kHz (spread ~31 ms to ~90 ms)
const BASE_TANK_DELAYS_48K = [1499, 1787, 2111, 2473, 2861, 3307, 3793, 4327];

// 4 prime diffuser allpass delays per channel at 48 kHz (~3 ms to ~11 ms)
const BASE_DIFF_DELAYS_L_48K = [149, 233, 359, 521];
const BASE_DIFF_DELAYS_R_48K = [163, 251, 379, 547];

// Stereo decorrelated output weights (orthogonal sign patterns for L and R)
const OUT_TAP_L = [ 1, -1,  1, -1,  1, -1,  1, -1];
const OUT_TAP_R = [ 1,  1, -1, -1,  1,  1, -1, -1];

export const FDN_DEFAULTS = Object.freeze({
  bypass: false,
  predelayMs: 24,
  decaySec: 2.2,
  dampingHz: 6500,
  diffusion: 70,
  size: 1.0,
  wet: 0.35,
  dry: 1.0,
});

/**
 * In-place normalized 8x8 Walsh-Hadamard transform (orthogonal & self-inverse: H^T H = I).
 * Preserves L2 energy exactly so feedback stability is guaranteed whenever |g_i| < 1.
 * @param {Float64Array|Float32Array|number[]} v Length-8 vector
 */
export function hadamard8(v) {
  // Stage 1: pairs
  let a0 = v[0] + v[1], a1 = v[0] - v[1];
  let a2 = v[2] + v[3], a3 = v[2] - v[3];
  let a4 = v[4] + v[5], a5 = v[4] - v[5];
  let a6 = v[6] + v[7], a7 = v[6] - v[7];
  // Stage 2: quads
  let b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3;
  let b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
  // Stage 3: octets + 1/sqrt(8) normalization
  v[0] = (b0 + b4) * INV_SQRT8;
  v[1] = (b1 + b5) * INV_SQRT8;
  v[2] = (b2 + b6) * INV_SQRT8;
  v[3] = (b3 + b7) * INV_SQRT8;
  v[4] = (b0 - b4) * INV_SQRT8;
  v[5] = (b1 - b5) * INV_SQRT8;
  v[6] = (b2 - b6) * INV_SQRT8;
  v[7] = (b3 - b7) * INV_SQRT8;
  return v;
}

class SchroederAllpass {
  constructor(delaySamples) {
    this.delay = new RingDelay(Math.max(4, delaySamples + 4));
    this.delaySamples = Math.max(1, delaySamples);
  }
  reset() {
    this.delay.reset();
  }
  process(x, g) {
    const d = this.delay.read(this.delaySamples);
    const v = flushDenormal(x + g * d);
    this.delay.write(v);
    return flushDenormal(d - g * v);
  }
}

/**
 * 8-Line Hadamard FDN Algorithmic Reverb Kernel.
 */
export class FdnReverbKernel {
  /** @param {number} [sampleRate=48000] */
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...FDN_DEFAULTS };

    const srScale = sampleRate / 48000;
    this.maxPredelaySamples = Math.ceil(0.25 * sampleRate); // up to 250 ms
    this.predelayL = new RingDelay(this.maxPredelaySamples + 16);
    this.predelayR = new RingDelay(this.maxPredelaySamples + 16);

    // 4-stage input diffusers per stereo channel
    this.diffL = BASE_DIFF_DELAYS_L_48K.map((d) => new SchroederAllpass(Math.max(8, Math.round(d * srScale))));
    this.diffR = BASE_DIFF_DELAYS_R_48K.map((d) => new SchroederAllpass(Math.max(8, Math.round(d * srScale))));

    // 8-channel FDN tank
    this.tankDelays = BASE_TANK_DELAYS_48K.map((d) => {
      const maxLen = Math.ceil(d * srScale * 2.0) + 16;
      return new RingDelay(maxLen);
    });
    this.tankDelaySamples = BASE_TANK_DELAYS_48K.map((d) => Math.max(16, Math.round(d * srScale)));
    this.dampState = new Float64Array(8);
    this.tankVec = new Float64Array(8);

    // Per-sample exponential parameter smoothers (15 ms time constant -> zero zipper noise)
    this.decaySmoothers = Array.from({ length: 8 }, () => new OnePoleSmoother(sampleRate, 15, 0.7));
    this.dampSmoother = new OnePoleSmoother(sampleRate, 15, 0.4);
    this.diffGSmoother = new OnePoleSmoother(sampleRate, 15, 0.5);
    this.wetSmoother = new OnePoleSmoother(sampleRate, 15, FDN_DEFAULTS.wet);
    this.drySmoother = new OnePoleSmoother(sampleRate, 15, FDN_DEFAULTS.dry);

    this.predelaySamples = Math.round((FDN_DEFAULTS.predelayMs / 1000) * sampleRate);
    this._updateTargets();
    this.snapSmoothing();
  }

  _updateTargets() {
    const p = this.params;
    const sr = this.sampleRate;
    const srScale = sr / 48000;
    const size = clamp(p.size, 0.5, 2.0);
    const decaySec = clamp(p.decaySec, 0.15, 20.0);
    const dampingHz = clamp(p.dampingHz, 500, sr * 0.45);
    const diffusion = clamp(p.diffusion, 0, 100);

    this.predelaySamples = clamp(Math.round((clamp(p.predelayMs, 0, 250) / 1000) * sr), 0, this.maxPredelaySamples);

    for (let i = 0; i < 8; i++) {
      const len = Math.max(16, Math.round(BASE_TANK_DELAYS_48K[i] * srScale * size));
      this.tankDelaySamples[i] = len;
      const delaySec = len / sr;
      // Exact Sabine RT60 per delay line: g_i = 10^(-3 * delaySec / RT60)
      const g = Math.min(0.9995, Math.pow(10, (-3 * delaySec) / decaySec));
      this.decaySmoothers[i].setTarget(g);
    }

    // One-pole lowpass damping coefficient: a = exp(-2*pi*fc/sr)
    const dampCoeff = Math.exp((-2 * Math.PI * dampingHz) / sr);
    this.dampSmoother.setTarget(clamp(dampCoeff, 0, 0.995));
    this.diffGSmoother.setTarget(MAX_ALLPASS_G * (diffusion / 100));
    this.wetSmoother.setTarget(clamp(p.wet, 0, 2));
    this.drySmoother.setTarget(clamp(p.dry, 0, 2));
  }

  /** @param {Partial<typeof FDN_DEFAULTS>} patch */
  setParams(patch) {
    Object.assign(this.params, patch);
    this._updateTargets();
  }

  snapSmoothing() {
    for (let i = 0; i < 8; i++) this.decaySmoothers[i].snap(this.decaySmoothers[i].target);
    this.dampSmoother.snap(this.dampSmoother.target);
    this.diffGSmoother.snap(this.diffGSmoother.target);
    this.wetSmoother.snap(this.wetSmoother.target);
    this.drySmoother.snap(this.drySmoother.target);
  }

  reset() {
    this.predelayL.reset();
    this.predelayR.reset();
    for (const ap of this.diffL) ap.reset();
    for (const ap of this.diffR) ap.reset();
    for (const dl of this.tankDelays) dl.reset();
    this.dampState.fill(0);
    this.tankVec.fill(0);
  }

  /**
   * Process stereo block in-place: channels = [Float32Array L, Float32Array R].
   * Bypass is strictly sample-identical (Algo #100).
   */
  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass) return;

    const L = channels[0];
    const R = channels[1] || channels[0];
    const preN = this.predelaySamples;
    const vec = this.tankVec;
    const dampState = this.dampState;
    const tankDelays = this.tankDelays;
    const tankLens = this.tankDelaySamples;
    const decaySmoothers = this.decaySmoothers;

    for (let i = 0; i < blockSize; i++) {
      const inL = L[i];
      const inR = R[i];

      const gDiff = this.diffGSmoother.next();
      const damp = this.dampSmoother.next();
      const oneMinusDamp = 1 - damp;
      const wet = this.wetSmoother.next();
      const dry = this.drySmoother.next();

      // 1. Pre-delay (Rule 5.2)
      let pL = inL;
      let pR = inR;
      if (preN > 0) {
        pL = this.predelayL.read(preN);
        pR = this.predelayR.read(preN);
        this.predelayL.write(inL);
        this.predelayR.write(inR);
      }

      // 2. 4-stage allpass input diffusion (Algo #48)
      let dL = pL;
      let dR = pR;
      for (let a = 0; a < 4; a++) {
        dL = this.diffL[a].process(dL, gDiff);
        dR = this.diffR[a].process(dR, gDiff);
      }

      // 3. Read 8 tank lines, apply per-sample smoothed RT60 gain & lowpass damping
      for (let k = 0; k < 8; k++) {
        const raw = tankDelays[k].read(tankLens[k]);
        const gK = decaySmoothers[k].next();
        const lp = flushDenormal(oneMinusDamp * raw + damp * dampState[k]);
        dampState[k] = lp;
        vec[k] = lp * gK;
      }

      // 4. Stereo decorrelated wet output tap before Hadamard rotation
      let wetL = 0;
      let wetR = 0;
      for (let k = 0; k < 8; k++) {
        wetL += vec[k] * OUT_TAP_L[k];
        wetR += vec[k] * OUT_TAP_R[k];
      }
      wetL *= INV_SQRT8;
      wetR *= INV_SQRT8;

      // 5. Orthogonal 8x8 Walsh-Hadamard feedback mixing + diffused stereo injection
      hadamard8(vec);
      const injL = dL * 0.5;
      const injR = dR * 0.5;
      for (let k = 0; k < 8; k++) {
        const inj = (k & 1) === 0 ? injL : injR;
        tankDelays[k].write(flushDenormal(vec[k] + inj));
      }

      L[i] = dry * inL + wet * wetL;
      if (channels[1]) {
        R[i] = dry * inR + wet * wetR;
      }
    }
  }
}

/**
 * Algo #98: Synthesize a stereo impulse response offline from the FDN reverb
 * for zero-latency playback via ConvolverNode or offline convolution.
 *
 * @param {number} [sampleRate=48000]
 * @param {object} [options]
 * @returns {{ left: Float32Array, right: Float32Array, sampleRate: number, length: number, rt60Sec: number }}
 */
export function synthesizeFdnImpulseResponse(sampleRate = 48000, options = {}) {
  const decaySec = options.decaySec ?? FDN_DEFAULTS.decaySec;
  const durationSec = options.durationSec ?? Math.min(8.0, Math.max(0.5, decaySec * 1.25));
  const length = Math.max(128, Math.round(durationSec * sampleRate));

  const fdn = new FdnReverbKernel(sampleRate);
  fdn.setParams({
    bypass: false,
    predelayMs: options.predelayMs ?? FDN_DEFAULTS.predelayMs,
    decaySec,
    dampingHz: options.dampingHz ?? FDN_DEFAULTS.dampingHz,
    diffusion: options.diffusion ?? FDN_DEFAULTS.diffusion,
    size: options.size ?? FDN_DEFAULTS.size,
    wet: 1.0,
    dry: 0.0,
  });
  fdn.snapSmoothing();

  const left = new Float32Array(length);
  const right = new Float32Array(length);
  left[0] = 1.0;
  right[0] = 1.0;

  const block = 128;
  for (let off = 0; off < length; off += block) {
    const n = Math.min(block, length - off);
    fdn.process([left.subarray(off, off + n), right.subarray(off, off + n)], n);
  }

  return { left, right, sampleRate, length, rt60Sec: decaySec };
}
