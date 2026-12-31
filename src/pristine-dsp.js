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

// ─────────────────────────────────────────────────────────────────────────────
// Rule 4.3 / Algo #6 & #35 — ADAA2 Second-Order Antiderivative Anti-Aliasing
// Reference: Parker, Zavalishin, Le Bivic (DAFx 2016), "Reducing the Aliasing
// of Nonlinear Waveshaping Using Continuous-Time Convolution".
// ─────────────────────────────────────────────────────────────────────────────

const LN2 = Math.LN2;
const PI2_OVER_24 = (Math.PI * Math.PI) / 24;
const ADAA2_EPS = 1e-4;

/**
 * First antiderivative of tanh(x): F1(x) = ln(cosh(x)), overflow-free for all x.
 * @param {number} x
 * @returns {number}
 */
export function tanhF1(x) {
  const ax = Math.abs(x);
  return ax + Math.log1p(Math.exp(-2 * ax)) - LN2;
}

/**
 * Real dilogarithm Li2(z) = sum_{k=1..inf} z^k / k^2 for z in [-1, 0].
 * Converges to double-precision machine epsilon in <= 36 terms for |z| <= e^-1.
 * @param {number} z
 * @returns {number}
 */
function dilogNeg(z) {
  if (z === 0) return 0;
  let sum = 0;
  let term = z;
  for (let k = 1; k <= 64; k++) {
    const add = term / (k * k);
    sum += add;
    if (Math.abs(add) < 1e-17 * Math.abs(sum)) break;
    term *= z;
  }
  return sum;
}

/**
 * Second antiderivative of tanh(x): F2'(x) = F1(x) = ln(cosh(x)), with F2(0) = 0.
 * Odd function: F2(-x) = -F2(x).
 * Uses exact Taylor series for |x| < 0.5 and closed-form dilogarithm for |x| >= 0.5.
 * @param {number} x
 * @returns {number}
 */
export function tanhF2(x) {
  if (x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  if (ax < 0.5) {
    // Taylor series of int_0^x ln(cosh(t)) dt:
    // x^3/6 - x^5/60 + x^7/315 - 17*x^9/22680 + 31*x^11/155925 - 691*x^13/12162150
    const x2 = ax * ax;
    const val = ax * x2 * (
      1 / 6
      + x2 * (-1 / 60
      + x2 * (1 / 315
      + x2 * (-17 / 22680
      + x2 * (31 / 155925
      + x2 * (-691 / 12162150)))))
    );
    return sign * val;
  }
  const z = -Math.exp(-2 * ax);
  // F2(x) = 0.5*x^2 - x*ln(2) - 0.5*Li2(-e^{-2x}) - pi^2/24  (for x >= 0)
  // Note: Li2(-1) = -pi^2/12, so -0.5*Li2(-1) = +pi^2/24; subtracting pi^2/24 sets F2(0) = 0.
  const val = 0.5 * ax * ax - ax * LN2 + 0.5 * dilogNeg(z) + PI2_OVER_24;
  return sign * val;
}

function adaa2D1(x0, x1) {
  const diff = x0 - x1;
  if (Math.abs(diff) < ADAA2_EPS) {
    return tanhF1(0.5 * (x0 + x1));
  }
  return (tanhF2(x0) - tanhF2(x1)) / diff;
}

function adaa2Fallback(xbar, x1) {
  const diff = xbar - x1;
  if (Math.abs(diff) < ADAA2_EPS) {
    return Math.tanh(0.5 * (xbar + x1));
  }
  return (2 * (tanhF1(xbar) - (tanhF2(xbar) - tanhF2(x1)) / diff)) / diff;
}

/**
 * Stateful second-order ADAA tanh waveshaper for streaming block processing.
 * Supports unity small-signal drive compensation (Algo #38).
 */
export class Adaa2Saturator {
  /**
   * @param {number} [drive=1]
   * @param {{ compensateDrive?: boolean }} [options]
   */
  constructor(drive = 1, options = {}) {
    this.drive = Math.max(1e-6, drive);
    this.compensateDrive = Boolean(options.compensateDrive);
    this.x1 = 0;
    this.x2 = 0;
    this.d1Prev = 0;
    this.initialized = false;
  }

  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.d1Prev = 0;
    this.initialized = false;
  }

  /** @param {number} sample */
  processSample(sample) {
    const x0 = sample * this.drive;
    if (!this.initialized) {
      this.initialized = true;
      this.x2 = x0;
      this.x1 = x0;
      this.d1Prev = tanhF1(x0);
      const y0 = Math.tanh(x0);
      return this.compensateDrive ? y0 / this.drive : y0;
    }
    const d1Curr = adaa2D1(x0, this.x1);
    const span = x0 - this.x2;
    let y;
    if (Math.abs(span) < ADAA2_EPS) {
      const xbar = 0.5 * (x0 + this.x2);
      y = adaa2Fallback(xbar, this.x1);
    } else {
      y = (2 * (d1Curr - this.d1Prev)) / span;
    }
    this.x2 = this.x1;
    this.x1 = x0;
    this.d1Prev = d1Curr;
    return this.compensateDrive ? y / this.drive : y;
  }

  /** @param {Float32Array} block */
  processBlock(block) {
    const out = new Float32Array(block.length);
    for (let i = 0; i < block.length; i++) out[i] = this.processSample(block[i]);
    return out;
  }
}

/**
 * Second-order Antiderivative Anti-Aliased (ADAA2) tanh waveshaper.
 * @param {Float32Array} input
 * @param {number} [drive=1]
 * @param {{ compensateDrive?: boolean }} [options]
 * @returns {Float32Array}
 */
export function adaa2Tanh(input, drive = 1, options = {}) {
  const sat = new Adaa2Saturator(drive, options);
  return sat.processBlock(input);
}

/**
 * Compute alias-to-signal ratio (ASR in dB) for a sine wave passed through a waveshaper.
 * Excludes the fundamental and all in-band odd/even harmonics up to Nyquist; everything
 * else above 500 Hz is aliased foldback energy or numerical quotient noise.
 */
function measureAliasToSignalDb(signal, sampleRate, freqHz) {
  const N = 4096;
  const start = Math.max(0, signal.length - N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  // Hann window
  for (let i = 0; i < N; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    re[i] = (start + i < signal.length ? signal[start + i] : 0) * w;
  }
  // Iterative radix-2 Cooley-Tukey FFT (self-contained so pristine-dsp.js keeps zero imports)
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >>> 1;
    for (; j & bit; bit >>>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cRe = 1, cIm = 0;
      const half = len >>> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * cRe - im[i + j + half] * cIm;
        const vIm = re[i + j + half] * cIm + im[i + j + half] * cRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
        const nRe = cRe * wRe - cIm * wIm;
        cIm = cRe * wIm + cIm * wRe;
        cRe = nRe;
      }
    }
  }

  const binHz = sampleRate / N;
  const nyq = sampleRate * 0.5;
  const guardHz = Math.max(250, binHz * 8);
  const inBandHarmonics = [];
  for (let h = 1; h * freqHz < nyq - guardHz; h++) inBandHarmonics.push(h * freqHz);

  let fundPow = 0;
  let aliasPow = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = k * binHz;
    const p = re[k] * re[k] + im[k] * im[k];
    if (Math.abs(f - freqHz) <= guardHz) {
      fundPow += p;
      continue;
    }
    if (f < 400 || f > nyq - guardHz) continue;
    let isHarmonic = false;
    for (let hi = 0; hi < inBandHarmonics.length; hi++) {
      if (Math.abs(f - inBandHarmonics[hi]) <= guardHz) { isHarmonic = true; break; }
    }
    if (!isHarmonic) aliasPow += p;
  }
  return 10 * Math.log10((aliasPow + 1e-30) / (fundPow + 1e-30));
}

/**
 * Rule 4.3 Amplitude Crossover Sweep: compares trivial tanh, ADAA1, and ADAA2
 * across -60 to 0 dBFS, logging alias-to-signal ratio (dB) and the documented
 * crossover level where ADAA overtakes trivial saturation.
 *
 * @param {object} [options]
 * @param {number} [options.sampleRate=48000]
 * @param {number} [options.freqHz=4500]
 * @param {number} [options.drive=4]
 * @param {number[]} [options.levelsDb=[-60,-48,-36,-24,-12,-6,0]]
 * @param {number} [options.length=4096]
 */
export function measureSaturationCrossoverSweep(options = {}) {
  const sampleRate = options.sampleRate ?? 48000;
  const freqHz = options.freqHz ?? 4500;
  const drive = options.drive ?? 4;
  const levelsDb = options.levelsDb ?? [-60, -48, -36, -24, -12, -6, 0];
  const length = Math.max(4096, options.length ?? 4096);

  const sweep = [];
  let adaaCrossoverDb = null;

  for (const levelDb of levelsDb) {
    const amp = Math.pow(10, levelDb / 20);
    const sig = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      sig[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
    }

    const yTriv = new Float32Array(length);
    for (let i = 0; i < length; i++) yTriv[i] = Math.tanh(sig[i] * drive);
    const yAdaa1 = adaa1Tanh(sig, drive);
    const yAdaa2 = adaa2Tanh(sig, drive);

    const trivialAsrDb = measureAliasToSignalDb(yTriv, sampleRate, freqHz);
    const adaa1AsrDb = measureAliasToSignalDb(yAdaa1, sampleRate, freqHz);
    const adaa2AsrDb = measureAliasToSignalDb(yAdaa2, sampleRate, freqHz);

    let winner = "trivial";
    let best = trivialAsrDb;
    if (adaa1AsrDb < best) { best = adaa1AsrDb; winner = "adaa1"; }
    if (adaa2AsrDb < best) { best = adaa2AsrDb; winner = "adaa2"; }

    if (adaaCrossoverDb === null && winner !== "trivial") {
      adaaCrossoverDb = levelDb;
    }

    sweep.push({
      levelDb,
      trivialAsrDb,
      adaa1AsrDb,
      adaa2AsrDb,
      winner,
    });
  }

  const crossoverSummary = adaaCrossoverDb !== null
    ? `ADAA overtakes trivial tanh at ${adaaCrossoverDb} dBFS (drive=${drive}, f=${freqHz} Hz @ ${sampleRate} Hz); below crossover, trivial tanh avoids difference-quotient noise.`
    : `Trivial tanh remained lowest ASR across tested range (drive=${drive}, f=${freqHz} Hz @ ${sampleRate} Hz).`;

  return { sampleRate, freqHz, drive, sweep, adaaCrossoverDb, crossoverSummary };
}
