/**
 * AetherMix Pro — Pristine Pure DSP Primitives (v1.3 PRISTINE)
 *
 * Zero DOM / Web Audio / I/O imports (SPECTRATH Separation of Concerns axiom).
 * Implements core numerical & signal-integrity primitives specified in docs/PRISTINE_SPEC.md:
 *   - Rule 0.2: DCBlocker(poleRadius) (R in (0, 1), never sampleRate)
 *   - Rule 0.3 & 4.2: 4x oversampled saturation with windowed-sinc FIR anti-alias/anti-image
 *   - Rule 0.4: Mono-sum phase & energy-loss check
 *   - Rule 3.1 & N.2: Exact exponential OnePoleSmoother (1 - exp(-1/(tau*sr)))
 *   - Rule 4.1: ADAA1 antiderivative anti-aliased tanh waveshaper
 *   - Rule N.1: Kahan compensated summation
 *   - Part C & Item 88: Deterministic Paul Kellet pink noise (seeded LCG)
 *   - Item 100: Null-test identity verifier
 */

const DENORMAL_GUARD = 1e-20;

/**
 * First-order DC blocking filter: y[n] = x[n] - x[n-1] + R * y[n-1].
 * IMPORTANT (Rule 0.2): The constructor argument is the pole radius R (e.g. 0.995),
 * NOT the sample rate. Passing R >= 1 (such as 48000) places the pole outside the
 * unit circle and intentionally diverges, matching the Pristine spec trap oracle.
 */
export class DCBlocker {
  /** @param {number} [poleRadius=0.995] */
  constructor(poleRadius = 0.995) {
    this.R = poleRadius;
    this.x1 = 0;
    this.y1 = 0;
  }

  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }

  /** @param {number} x */
  processSample(x) {
    const y = x - this.x1 + this.R * this.y1;
    this.x1 = x;
    // Denormal flush only for stable poles (|R| < 1)
    this.y1 = Math.abs(this.R) < 1 && Math.abs(y) < DENORMAL_GUARD ? 0 : y;
    return y;
  }

  /** @param {Float32Array} input */
  processBuffer(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}

/**
 * Exact exponential one-pole smoother (Rule 3.1 / N.2).
 * Reaches 1 - 1/e (~63.212%) of a step input at t = tauSec.
 */
export class OnePoleSmoother {
  /**
   * @param {number} tauSec Time constant in seconds (> 0)
   * @param {number} sampleRate Sample rate in Hz
   * @param {number} [initialValue=0]
   */
  constructor(tauSec, sampleRate, initialValue = 0) {
    const safeTau = Math.max(1e-7, tauSec);
    this.a = 1 - Math.exp(-1 / (safeTau * sampleRate));
    this.y = initialValue;
  }

  /** @param {number} x */
  processSample(x) {
    const y = this.a * x + (1 - this.a) * this.y;
    this.y = Math.abs(y) < DENORMAL_GUARD ? 0 : y;
    return this.y;
  }
}

/**
 * Kahan compensated summation (Rule N.1) for drift-free long accumulations.
 * @param {ArrayLike<number>} samples
 * @returns {number}
 */
export function kahanSum(samples) {
  let sum = 0;
  let c = 0;
  for (let i = 0; i < samples.length; i++) {
    const y = samples[i] - c;
    const t = sum + y;
    c = (t - sum) - y;
    sum = t;
  }
  return sum;
}

/**
 * Numerically stable ln(cosh(u)) without overflow for large |u|.
 * @param {number} u
 */
function logCosh(u) {
  const a = Math.abs(u);
  return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2;
}

/**
 * First-order Antiderivative Anti-Aliasing (ADAA1) for tanh(drive * x) (Rule 4.1).
 * Evaluates (F1(drive * x[n]) - F1(drive * x[n-1])) / (drive * (x[n] - x[n-1]))
 * with midpoint fallback when |dx| < 1e-5.
 *
 * @param {Float32Array} input
 * @param {number} [drive=1]
 * @returns {Float32Array}
 */
/**
 * Raw 1x First-order Antiderivative Anti-Aliasing (ADAA1) core for tanh(drive * x).
 * @param {ArrayLike<number>} input
 * @param {number} drive
 * @returns {Float64Array}
 */
function adaa1TanhCore(input, drive) {
  const out = new Float64Array(input.length);
  const g = Math.max(1e-6, drive);
  let xPrev = 0;
  let FPrev = logCosh(0);
  const eps = 1e-5;

  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const F = logCosh(g * x);
    const dx = x - xPrev;
    out[i] = Math.abs(dx) < eps ? Math.tanh(g * 0.5 * (x + xPrev)) : (F - FPrev) / (g * dx);
    xPrev = x;
    FPrev = F;
  }
  return out;
}

/** Build a symmetric Blackman-windowed lowpass FIR kernel normalized to DC gain = gain. */
function buildLowpassFir(taps, cutoffNorm, gain = 1) {
  const half = (taps - 1) / 2;
  const h = new Float64Array(taps);
  let sum = 0;
  for (let n = 0; n < taps; n++) {
    const m = n - half;
    const sinc = Math.abs(m) < 1e-12 ? 2 * cutoffNorm : Math.sin(2 * Math.PI * cutoffNorm * m) / (Math.PI * m);
    const win = 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / (taps - 1)) + 0.08 * Math.cos((4 * Math.PI * n) / (taps - 1));
    h[n] = sinc * win;
    sum += h[n];
  }
  for (let n = 0; n < taps; n++) h[n] = (h[n] / sum) * gain;
  return h;
}

const OS2_FIR_UP = buildLowpassFir(63, 0.21, 2);
const OS2_FIR_DOWN = buildLowpassFir(63, 0.21, 1);
const OS4_FIR_UP = buildLowpassFir(127, 0.105, 4);
const OS4_FIR_DOWN = buildLowpassFir(127, 0.105, 1);

/**
 * First-order Antiderivative Anti-Aliasing (ADAA1) for tanh(drive * x) with 2x oversampling
 * (Parker et al., DAFx-16 recommendation; Rule 4.1).
 *
 * @param {Float32Array} input
 * @param {number} [drive=1]
 * @returns {Float32Array}
 */
export function adaa1Tanh(input, drive = 1) {
  const n = input.length;
  const n2 = n * 2;
  const half = (OS2_FIR_UP.length - 1) / 2;

  const up = new Float64Array(n2);
  for (let i = 0; i < n2; i++) {
    let acc = 0;
    let first = Math.ceil((i - half) / 2) * 2;
    if (first < 0) first = 0;
    const end = Math.min(n2 - 1, i + half);
    for (let j = first; j <= end; j += 2) {
      acc += input[j >> 1] * OS2_FIR_UP[i - j + half];
    }
    up[i] = acc;
  }

  const shaped = adaa1TanhCore(up, drive);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const center = i * 2;
    let acc = 0;
    const start = Math.max(0, center - half);
    const end = Math.min(n2 - 1, center + half);
    for (let j = start; j <= end; j++) {
      acc += shaped[j] * OS2_FIR_DOWN[center - j + half];
    }
    out[i] = acc;
  }
  return out;
}

/**
 * 4x oversampled tanh saturation with 127-tap Blackman windowed-sinc FIR anti-alias (upsample)
 * and anti-image (downsample) filtering (Rules 0.3 & 4.2).
 *
 * @param {Float32Array} input
 * @param {number} [drive=4]
 * @returns {Float32Array}
 */
export function oversample4xSaturate(input, drive = 4) {
  const n = input.length;
  const n4 = n * 4;
  const half = (OS4_FIR_UP.length - 1) / 2;
  const norm = Math.tanh(Math.max(1e-6, drive));

  const up = new Float64Array(n4);
  for (let i = 0; i < n4; i++) {
    let acc = 0;
    let first = Math.ceil((i - half) / 4) * 4;
    if (first < 0) first = 0;
    const end = Math.min(n4 - 1, i + half);
    for (let j = first; j <= end; j += 4) {
      acc += input[j >> 2] * OS4_FIR_UP[i - j + half];
    }
    up[i] = Math.tanh(drive * acc) / norm;
  }

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const center = i * 4;
    let acc = 0;
    const start = Math.max(0, center - half);
    const end = Math.min(n4 - 1, center + half);
    for (let j = start; j <= end; j++) {
      acc += up[j] * OS4_FIR_DOWN[center - j + half];
    }
    out[i] = acc;
  }
  return out;
}

export function monoSumCheck(left, right) {
  const n = Math.min(left.length, right.length);
  let sumL2 = 0, sumR2 = 0, sumLR = 0, sumM2 = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const m = 0.5 * (l + r);
    sumL2 += l * l;
    sumR2 += r * r;
    sumLR += l * r;
    sumM2 += m * m;
  }
  const stereoRms = Math.sqrt(0.5 * (sumL2 + sumR2) / Math.max(1, n));
  const monoRms = Math.sqrt(sumM2 / Math.max(1, n));
  const lossDb = stereoRms > 1e-12 ? 20 * Math.log10(Math.max(1e-12, monoRms / stereoRms)) : 0;
  const denom = Math.sqrt(sumL2 * sumR2);
  const correlation = denom > 1e-12 ? sumLR / denom : 1;
  return {
    monoRms,
    stereoRms,
    lossDb,
    correlation,
    phaseWarning: correlation <= 0 || lossDb < -6
  };
}

/**
 * Deterministic Paul Kellet pink-noise generator (-3 dB/oct, seeded LCG) (Part C & Item 88).
 * @param {number} length
 * @param {number} [seed=0x12345678]
 * @returns {Float32Array}
 */
export function pinkNoiseKellet(length, seed = 0x12345678) {
  const out = new Float32Array(length);
  let s = seed >>> 0;
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const white = (s / 0xffffffff) * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    out[i] = pink;
  }
  return out;
}

/**
 * Null-test identity check (Item 100): compare two buffers sample-by-sample.
 * @param {Float32Array} a
 * @param {Float32Array} b
 * @param {number} [tolerance=1e-6]
 */
export function nullTestIdentity(a, b, tolerance = 1e-6) {
  const n = Math.min(a.length, b.length);
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > maxDiff) maxDiff = d;
  }
  return {
    identical: maxDiff <= tolerance && a.length === b.length,
    maxDiff,
    residualDb: 20 * Math.log10(Math.max(1e-12, maxDiff))
  };
}
