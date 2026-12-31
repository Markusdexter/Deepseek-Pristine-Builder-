/**
 * AetherMix Pro v1.3 — Pure DSP kernels for the mastering processors.
 *
 * DOM-free and Web-Audio-free: every kernel is a plain class operating on Float32Array
 * channels, so the same code runs inside the AudioWorklet (src/worklets/dsp-processor.js
 * imports this module), in the main-thread fallback path, and in the Node unit tests.
 *
 * Real-time rules followed throughout:
 *  - All buffers, filters and delay lines are allocated in constructors / prepare().
 *    process() never allocates (no closures, no array literals, no object creation).
 *  - Recursive states are flushed to zero below the denormal threshold (FTZ guard) and
 *    non-finite inputs are sanitised, so silence can never produce NaNs or denormals.
 *  - Continuously variable parameters are smoothed with one-pole smoothers.
 */

export const DENORMAL_THRESHOLD = 1e-9;

/** Flush subnormal / tiny values to zero. */
export function flushDenormal(x) {
  return x > -DENORMAL_THRESHOLD && x < DENORMAL_THRESHOLD ? 0 : x;
}

/** Replace NaN / Infinity with 0. */
export function sanitize(x) {
  return Number.isFinite(x) ? x : 0;
}

export function dbToGain(db) {
  return Math.pow(10, db / 20);
}

export function gainToDb(g) {
  return g <= 1e-10 ? -200 : 20 * Math.log10(g);
}

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * One-pole parameter smoother. Coefficient for a time constant tau (seconds):
 * a = exp(-1 / (tau * fs)).
 */
export class OnePoleSmoother {
  constructor(sampleRate, timeMs = 10, initial = 0) {
    this.sampleRate = sampleRate;
    this.current = initial;
    this.target = initial;
    this.setTime(timeMs);
  }

  setTime(timeMs) {
    const tau = Math.max(0.01, timeMs) / 1000;
    this.coeff = Math.exp(-1 / (tau * this.sampleRate));
  }

  setTarget(v) {
    this.target = v;
  }

  snap(v) {
    this.current = v;
    this.target = v;
  }

  next() {
    const c = this.target + (this.current - this.target) * this.coeff;
    this.current = flushDenormal(c);
    return this.current;
  }

  /** True when the smoother has effectively reached its target. */
  settled(eps = 1e-6) {
    return Math.abs(this.current - this.target) < eps;
  }
}

/**
 * Attack / release envelope follower on the absolute value (peak detector).
 * y[n] = c * y[n-1] + (1 - c) * |x[n]|, c = exp(-1 / (t * fs)) chosen by direction.
 */
export class EnvelopeFollower {
  constructor(sampleRate, attackMs = 5, releaseMs = 50) {
    this.sampleRate = sampleRate;
    this.env = 0;
    this.setTimes(attackMs, releaseMs);
  }

  static coeff(timeMs, sampleRate) {
    if (timeMs <= 0) return 0;
    return Math.exp(-1 / ((timeMs / 1000) * sampleRate));
  }

  setTimes(attackMs, releaseMs) {
    this.attackMs = attackMs;
    this.releaseMs = releaseMs;
    this.attackCoeff = EnvelopeFollower.coeff(attackMs, this.sampleRate);
    this.releaseCoeff = EnvelopeFollower.coeff(releaseMs, this.sampleRate);
  }

  reset() {
    this.env = 0;
  }

  process(x) {
    const a = Math.abs(x);
    const c = a > this.env ? this.attackCoeff : this.releaseCoeff;
    const e = a + (this.env - a) * c;
    this.env = flushDenormal(e);
    return this.env;
  }
}

/**
 * RBJ Audio EQ Cookbook biquad (transposed direct form II).
 * Types: lowpass, highpass, bandpass (constant skirt gain, peak = Q), lowshelf, highshelf, peaking.
 */
export class Biquad {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.z1 = 0; this.z2 = 0;
    this.type = "lowpass";
    this.freq = 1000;
    this.q = Math.SQRT1_2;
    this.gainDb = 0;
  }

  reset() {
    this.z1 = 0;
    this.z2 = 0;
  }

  set(type, freq, q = Math.SQRT1_2, gainDb = 0) {
    const sr = this.sampleRate;
    const f = clamp(freq, 5, sr * 0.49);
    const Q = Math.max(0.05, q);
    this.type = type;
    this.freq = f;
    this.q = Q;
    this.gainDb = gainDb;
    const w0 = (2 * Math.PI * f) / sr;
    const cw = Math.cos(w0);
    const sw = Math.sin(w0);
    const alpha = sw / (2 * Q);
    const A = Math.pow(10, gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    switch (type) {
      case "highpass":
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case "bandpass":
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case "lowshelf": {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) - (A - 1) * cw + s);
        b1 = 2 * A * ((A - 1) - (A + 1) * cw);
        b2 = A * ((A + 1) - (A - 1) * cw - s);
        a0 = (A + 1) + (A - 1) * cw + s;
        a1 = -2 * ((A - 1) + (A + 1) * cw);
        a2 = (A + 1) + (A - 1) * cw - s;
        break;
      }
      case "highshelf": {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) + (A - 1) * cw + s);
        b1 = -2 * A * ((A - 1) + (A + 1) * cw);
        b2 = A * ((A + 1) + (A - 1) * cw - s);
        a0 = (A + 1) - (A - 1) * cw + s;
        a1 = 2 * ((A - 1) - (A + 1) * cw);
        a2 = (A + 1) - (A - 1) * cw - s;
        break;
      }
      case "peaking":
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
        break;
      case "allpass":
        b0 = 1 - alpha; b1 = -2 * cw; b2 = 1 + alpha;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case "lowpass":
      default:
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2;
        a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
  }

  process(x) {
    const y = this.b0 * x + this.z1;
    let z1 = this.b1 * x - this.a1 * y + this.z2;
    let z2 = this.b2 * x - this.a2 * y;
    // Flush the whole state together: zeroing one state variable on its own can leave the
    // other in a tiny self-sustaining limit cycle.
    if (z1 < DENORMAL_THRESHOLD && z1 > -DENORMAL_THRESHOLD &&
        z2 < DENORMAL_THRESHOLD && z2 > -DENORMAL_THRESHOLD) {
      z1 = 0;
      z2 = 0;
    }
    this.z1 = z1;
    this.z2 = z2;
    return flushDenormal(y);
  }

  /** Magnitude response (linear) at frequency f. */
  magnitudeAt(f) {
    const w = (2 * Math.PI * f) / this.sampleRate;
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * c1 + this.b2 * c2;
    const ni = -(this.b1 * s1 + this.b2 * s2);
    const dr = 1 + this.a1 * c1 + this.a2 * c2;
    const di = -(this.a1 * s1 + this.a2 * s2);
    return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
  }
}

/** DC blocker: y[n] = x[n] - x[n-1] + R y[n-1]. */
export class DcBlocker {
  constructor(sampleRate, freq = 8) {
    this.r = Math.exp((-2 * Math.PI * freq) / sampleRate);
    this.x1 = 0;
    this.y1 = 0;
  }

  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }

  process(x) {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = flushDenormal(y);
    return this.y1;
  }
}

/**
 * Linkwitz-Riley 4th-order crossover for one channel (two cascaded Butterworth sections each).
 * LR4 low + high sum to an all-pass, so bands recombine with flat magnitude.
 */
export class LR4Crossover {
  constructor(sampleRate, freq) {
    this.lp1 = new Biquad(sampleRate);
    this.lp2 = new Biquad(sampleRate);
    this.hp1 = new Biquad(sampleRate);
    this.hp2 = new Biquad(sampleRate);
    this.setFrequency(freq);
  }

  setFrequency(freq) {
    this.freq = freq;
    this.lp1.set("lowpass", freq, Math.SQRT1_2);
    this.lp2.set("lowpass", freq, Math.SQRT1_2);
    this.hp1.set("highpass", freq, Math.SQRT1_2);
    this.hp2.set("highpass", freq, Math.SQRT1_2);
  }

  reset() {
    this.lp1.reset(); this.lp2.reset(); this.hp1.reset(); this.hp2.reset();
  }

  low(x) {
    return this.lp2.process(this.lp1.process(x));
  }

  high(x) {
    return this.hp2.process(this.hp1.process(x));
  }
}

/**
 * Linkwitz-Riley 2nd-order crossover (LR2). Its low + high sum is flat in magnitude with
 * the high band polarity inverted, which split-band processors exploit:
 *   out = low - processed(high)  ==  input  when processed == identity.
 */
export class LR2Crossover {
  constructor(sampleRate, freq) {
    this.lp = new Biquad(sampleRate);
    this.hp = new Biquad(sampleRate);
    this.setFrequency(freq);
  }

  setFrequency(freq) {
    this.freq = freq;
    this.lp.set("lowpass", freq, 0.5);
    this.hp.set("highpass", freq, 0.5);
  }

  reset() {
    this.lp.reset();
    this.hp.reset();
  }

  low(x) {
    return this.lp.process(x);
  }

  high(x) {
    return this.hp.process(x);
  }
}

/* ------------------------------------------------------------------ *
 * Saturation curves
 * ------------------------------------------------------------------ */

/**
 * Tube-style asymmetric soft saturation. A small bias shifts the operating point so even
 * harmonics appear; the DC offset of the biased curve is removed analytically.
 */
export function tubeCurve(x, drive, bias = 0.15) {
  const k = 1 + drive * 9;
  const b = bias * drive;
  const y = Math.tanh(k * (x + b)) - Math.tanh(k * b);
  // Normalise each polarity by its own full-scale value so the curve reaches +/-1 at +/-1
  // while staying asymmetric (even harmonics) and continuous at zero.
  const norm = x >= 0
    ? Math.tanh(k * (1 + b)) - Math.tanh(k * b)
    : Math.tanh(k * b) - Math.tanh(k * (-1 + b));
  return y / Math.max(1e-6, Math.abs(norm));
}

/** Tape-style symmetric saturation (odd harmonics), normalised to unity at full scale. */
export function tapeCurve(x, drive) {
  const k = 1 + drive * 7;
  return Math.tanh(k * x) / Math.tanh(k);
}

/** Algebraic soft clip x / (1 + |x|^n)^(1/n): gentle, cheap, odd harmonics. */
export function algebraicCurve(x, drive) {
  const k = 1 + drive * 4;
  const v = k * x;
  return (v / Math.pow(1 + Math.pow(Math.abs(v), 3), 1 / 3)) / (k / Math.pow(1 + Math.pow(k, 3), 1 / 3));
}

/* ------------------------------------------------------------------ *
 * Clipper transfer function
 * ------------------------------------------------------------------ */

/**
 * Clipper transfer curve.
 *  - Below the knee start t = ceiling * (1 - knee) the curve is exactly linear (unity).
 *  - Soft mode: quadratic knee from t up to the ceiling, flat at the ceiling above it.
 *    C1 continuous (value and slope match at both junctions).
 *  - Hard mode: linear up to the ceiling, flat above (C0 continuous).
 * @param {number} x input sample
 * @param {number} ceiling linear ceiling (> 0)
 * @param {number} knee 0..1 knee width as a fraction of the ceiling
 * @param {boolean} hard
 */
export function clipTransfer(x, ceiling, knee, hard) {
  const a = Math.abs(x);
  const s = x < 0 ? -1 : 1;
  const c = ceiling;
  if (hard || knee <= 0) return a <= c ? x : s * c;
  const w = c * clamp(knee, 0, 1);
  const t = c - w;
  if (a <= t) return x;
  if (a >= c + w) return s * c;
  const d = a - t;
  return s * (a - (d * d) / (4 * w));
}

/* ------------------------------------------------------------------ *
 * Oversampling (polyphase windowed-sinc, 2x or 4x)
 * ------------------------------------------------------------------ */

/**
 * Polyphase FIR oversampler. upsample() writes factor samples per input sample into a
 * preallocated buffer; downsample() low-pass filters and decimates. The cascade has an
 * integer group delay at the base rate, reported by latencySamples, which callers use to
 * delay the dry path for phase-aligned wet/dry mixing.
 */
export class Oversampler {
  constructor(factor = 4, tapsPerPhase = 16) {
    this.factor = factor === 2 ? 2 : factor === 4 ? 4 : 1;
    this.taps = tapsPerPhase;
    const L = this.factor;
    const N = L * tapsPerPhase; // prototype length
    this.protoLen = N;
    // Windowed-sinc low-pass, cutoff at the base Nyquist (0.5 / L of the oversampled rate),
    // gain L for interpolation.
    const proto = new Float64Array(N);
    const center = (N - 1) / 2;
    let sum = 0;
    for (let n = 0; n < N; n++) {
      const x = n - center;
      const fc = 0.5 / L;
      const sinc = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
      const win = 0.42 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1)) + 0.08 * Math.cos((4 * Math.PI * n) / (N - 1));
      proto[n] = sinc * win;
      sum += proto[n];
    }
    for (let n = 0; n < N; n++) proto[n] /= sum;
    this.proto = proto;
    // Interpolation phases: phase p uses proto[p + k*L] * L
    this.phases = [];
    for (let p = 0; p < L; p++) {
      const ph = new Float64Array(tapsPerPhase);
      for (let k = 0; k < tapsPerPhase; k++) {
        const idx = p + k * L;
        ph[k] = idx < N ? proto[idx] * L : 0;
      }
      this.phases.push(ph);
    }
    this.histUp = new Float64Array(tapsPerPhase);
    this.histUpPos = 0;
    this.histDown = new Float64Array(N);
    this.histDownPos = 0;
    // Group delay of the cascade at the base rate: each stage delays by (N - 1) / 2
    // oversampled samples, i.e. (tapsPerPhase - 1) base-rate samples per stage.
    this.latencySamples = L > 1 ? tapsPerPhase - 1 : 0;
  }

  reset() {
    this.histUp.fill(0);
    this.histDown.fill(0);
    this.histUpPos = 0;
    this.histDownPos = 0;
  }

  /**
   * Upsample n samples of input into out (length >= n * factor).
   */
  upsample(input, n, out) {
    const L = this.factor;
    if (L === 1) {
      for (let i = 0; i < n; i++) out[i] = input[i];
      return;
    }
    const T = this.taps;
    const hist = this.histUp;
    let pos = this.histUpPos;
    for (let i = 0; i < n; i++) {
      hist[pos] = input[i];
      for (let p = 0; p < L; p++) {
        const ph = this.phases[p];
        let acc = 0;
        let idx = pos;
        for (let k = 0; k < T; k++) {
          acc += ph[k] * hist[idx];
          idx = idx === 0 ? T - 1 : idx - 1;
        }
        out[i * L + p] = acc;
      }
      pos = pos + 1 === T ? 0 : pos + 1;
    }
    this.histUpPos = pos;
  }

  /**
   * Downsample n * factor oversampled samples into out (length >= n).
   */
  downsample(input, n, out) {
    const L = this.factor;
    if (L === 1) {
      for (let i = 0; i < n; i++) out[i] = input[i];
      return;
    }
    const N = this.protoLen;
    const proto = this.proto;
    const hist = this.histDown;
    let pos = this.histDownPos;
    for (let i = 0; i < n; i++) {
      for (let p = 0; p < L; p++) {
        hist[pos] = input[i * L + p];
        pos = pos + 1 === N ? 0 : pos + 1;
      }
      let acc = 0;
      let idx = pos === 0 ? N - 1 : pos - 1;
      for (let k = 0; k < N; k++) {
        acc += proto[k] * hist[idx];
        idx = idx === 0 ? N - 1 : idx - 1;
      }
      out[i] = acc;
    }
    this.histDownPos = pos;
  }
}

/** Fixed integer delay line (used to latency-align the dry path). */
export class IntegerDelay {
  constructor(maxDelay) {
    this.buf = new Float64Array(Math.max(1, maxDelay + 1));
    this.pos = 0;
    this.delay = 0;
  }

  setDelay(d) {
    this.delay = clamp(Math.round(d), 0, this.buf.length - 1);
  }

  reset() {
    this.buf.fill(0);
    this.pos = 0;
  }

  process(x) {
    const buf = this.buf;
    buf[this.pos] = x;
    let r = this.pos - this.delay;
    if (r < 0) r += buf.length;
    this.pos = this.pos + 1 === buf.length ? 0 : this.pos + 1;
    return buf[r];
  }
}

/** Fractional delay line with linear interpolation (wow / flutter modulation). */
export class FractionalDelay {
  constructor(maxDelay) {
    this.buf = new Float64Array(Math.max(4, Math.ceil(maxDelay) + 4));
    this.pos = 0;
  }

  reset() {
    this.buf.fill(0);
    this.pos = 0;
  }

  /** @param {number} delaySamples delay in samples (>= 1) */
  process(x, delaySamples) {
    const buf = this.buf;
    const len = buf.length;
    buf[this.pos] = x;
    const d = clamp(delaySamples, 1, len - 2);
    const di = Math.floor(d);
    const frac = d - di;
    let i0 = this.pos - di;
    if (i0 < 0) i0 += len;
    let i1 = i0 - 1;
    if (i1 < 0) i1 += len;
    this.pos = this.pos + 1 === len ? 0 : this.pos + 1;
    return buf[i0] + (buf[i1] - buf[i0]) * frac;
  }
}
