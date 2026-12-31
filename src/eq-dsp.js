/**
 * AetherMix Pro v1.3 — Interactive / Dynamic EQ DSP core (DOM-free, dependency-free)
 *
 * Shared by:
 *   - the AudioWorklet processor (src/worklets/dynamic-eq-processor.js, via ES import),
 *   - the ScriptProcessorNode fallback on the main thread (src/dynamic-eq.js),
 *   - the Node unit tests (tests/eq-v13.test.mjs).
 *
 * Contents:
 *   - Band model normalisation (compatible with v1.0–v1.2 band objects).
 *   - RBJ Audio EQ Cookbook biquad coefficients for bell, shelves, cuts, notch, band-pass.
 *   - Butterworth Q tables for cascaded 12 / 24 / 48 dB/oct cuts.
 *   - Analytic complex frequency response of a band and of the whole EQ.
 *   - Dynamic EQ gain computer (downward and upward) and envelope helpers.
 *   - EqDspCore: real-time stereo processor using transposed Direct Form II biquads with
 *     denormal flushing, per-band bypass / solo audition, and dynamic bands driven by a
 *     side-chain band-pass detector.
 */

export const EQ_TYPES = ["peaking", "lowshelf", "highshelf", "lowpass", "highpass", "notch", "bandpass"];
export const EQ_TYPE_LABELS = {
  peaking: "Bell",
  lowshelf: "Low Shelf",
  highshelf: "High Shelf",
  lowpass: "High Cut",
  highpass: "Low Cut",
  notch: "Notch",
  bandpass: "Band Pass"
};
export const EQ_SLOPES = [12, 24, 48];
export const MAX_EQ_BANDS = 24;
export const MIN_EQ_FREQ = 10;
export const MAX_EQ_FREQ = 22000;

const BUTTERWORTH_Q = Math.SQRT1_2;

/** Clamp helper. */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** True for filter types whose "gain" parameter shapes the response. */
export function typeHasGain(type) {
  return type === "peaking" || type === "lowshelf" || type === "highshelf";
}

/** True for cut (low-pass / high-pass) types that support selectable slopes. */
export function typeHasSlope(type) {
  return type === "lowpass" || type === "highpass";
}

/** Default dynamic-EQ settings for a band (dynamics off). */
export function defaultDynamics() {
  return { enabled: false, threshold: -30, ratio: 3, attack: 20, release: 150, range: -6 };
}

/**
 * Normalise a band object from any session version into the v1.3 shape.
 * v1.x bands: { name, type, frequency, gain, Q, enabled }.
 * @param {object} b
 * @param {number} [index]
 */
export function normalizeBand(b = {}, index = 0) {
  const type = EQ_TYPES.includes(b.type) ? b.type : "peaking";
  const d = b.dyn && typeof b.dyn === "object" ? b.dyn : {};
  const dd = defaultDynamics();
  const num = (v, def) => (typeof v === "number" && Number.isFinite(v) ? v : def);
  const slope = EQ_SLOPES.includes(Number(b.slope)) ? Number(b.slope) : 12;
  return {
    name: typeof b.name === "string" ? b.name : "Band " + (index + 1),
    type,
    frequency: clamp(num(b.frequency, 1000), MIN_EQ_FREQ, MAX_EQ_FREQ),
    gain: clamp(num(b.gain, 0), -30, 30),
    Q: clamp(num(b.Q, 1), 0.025, 40),
    enabled: typeof b.enabled === "boolean" ? b.enabled : true,
    slope,
    solo: Boolean(b.solo),
    dyn: {
      enabled: Boolean(d.enabled),
      threshold: clamp(num(d.threshold, dd.threshold), -80, 0),
      ratio: clamp(num(d.ratio, dd.ratio), 1, 20),
      attack: clamp(num(d.attack, dd.attack), 0.1, 1000),
      release: clamp(num(d.release, dd.release), 1, 5000),
      range: clamp(num(d.range, dd.range), -30, 30)
    }
  };
}

/* ------------------------------------------------------------------ *
 * RBJ Audio EQ Cookbook coefficients (normalised by a0)
 * ------------------------------------------------------------------ */

/**
 * Compute RBJ cookbook biquad coefficients.
 * Shelf filters use the Q-based formulation (S = 1 at Q = 1/sqrt(2)).
 * Band-pass is the constant 0 dB peak gain variant.
 * @param {string} type one of EQ_TYPES
 * @param {number} freq centre / corner frequency in Hz
 * @param {number} q
 * @param {number} gainDb used by bell and shelves
 * @param {number} sampleRate
 * @returns {{b0:number,b1:number,b2:number,a1:number,a2:number}}
 */
export function rbjCoefficients(type, freq, q, gainDb, sampleRate) {
  const nyq = sampleRate * 0.5;
  const f = clamp(freq, 1, nyq * 0.995);
  const Q = Math.max(0.025, q);
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;

  switch (type) {
    case "lowpass":
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case "bandpass": // constant 0 dB peak gain
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case "notch":
      b0 = 1; b1 = -2 * cos; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case "lowshelf": {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cos + sq);
      b1 = 2 * A * ((A - 1) - (A + 1) * cos);
      b2 = A * ((A + 1) - (A - 1) * cos - sq);
      a0 = (A + 1) + (A - 1) * cos + sq;
      a1 = -2 * ((A - 1) + (A + 1) * cos);
      a2 = (A + 1) + (A - 1) * cos - sq;
      break;
    }
    case "highshelf": {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cos + sq);
      b1 = -2 * A * ((A - 1) + (A + 1) * cos);
      b2 = A * ((A + 1) + (A - 1) * cos - sq);
      a0 = (A + 1) - (A - 1) * cos + sq;
      a1 = 2 * ((A - 1) - (A + 1) * cos);
      a2 = (A + 1) - (A - 1) * cos - sq;
      break;
    }
    case "peaking":
    default:
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * Butterworth pole Q values for an all-pole low/high-pass of the given order.
 * Q_k = 1 / (2 cos(pi (2k + 1) / (2 n))).
 * @param {number} order 2, 4 or 8
 * @returns {number[]}
 */
export function butterworthQs(order) {
  const qs = [];
  for (let k = 0; k < order / 2; k++) {
    qs.push(1 / (2 * Math.cos((Math.PI * (2 * k + 1)) / (2 * order))));
  }
  return qs;
}

/**
 * Biquad sections that realise one EQ band.
 * Cuts cascade Butterworth sections for 24 / 48 dB/oct; the band Q scales the resonance of
 * the highest-Q section (Q = 0.707 keeps a pure Butterworth response).
 * @param {object} band normalised band
 * @param {number} sampleRate
 * @param {number} [gainOverride] effective gain (static + dynamic), defaults to band.gain
 * @returns {Array<{b0:number,b1:number,b2:number,a1:number,a2:number}>}
 */
export function bandSections(band, sampleRate, gainOverride) {
  const g = typeof gainOverride === "number" ? gainOverride : band.gain;
  if (typeHasSlope(band.type)) {
    const order = band.slope === 48 ? 8 : band.slope === 24 ? 4 : 2;
    const qs = butterworthQs(order);
    const resonance = band.Q / BUTTERWORTH_Q;
    let maxIdx = 0;
    qs.forEach((q, i) => { if (q > qs[maxIdx]) maxIdx = i; });
    return qs.map((q, i) => rbjCoefficients(band.type, band.frequency, i === maxIdx ? q * resonance : q, 0, sampleRate));
  }
  return [rbjCoefficients(band.type, band.frequency, band.Q, typeHasGain(band.type) ? g : 0, sampleRate)];
}

/** Complex response of one biquad at frequency f. */
export function biquadComplexResponse(c, f, sampleRate) {
  const w = (2 * Math.PI * f) / sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w);
  const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * c1 + c.b2 * c2;
  const ni = -(c.b1 * s1 + c.b2 * s2);
  const dr = 1 + c.a1 * c1 + c.a2 * c2;
  const di = -(c.a1 * s1 + c.a2 * s2);
  const den = dr * dr + di * di || 1e-30;
  return { re: (nr * dr + ni * di) / den, im: (ni * dr - nr * di) / den };
}

function magDbOf(z) {
  return 20 * Math.log10(Math.max(1e-12, Math.hypot(z.re, z.im)));
}

/**
 * Magnitude response (dB) of a single band at frequency f.
 * Disabled bands return 0 dB.
 */
export function bandResponseDb(band, f, sampleRate, gainOverride) {
  if (!band.enabled) return 0;
  let re = 1, im = 0;
  for (const c of bandSections(band, sampleRate, gainOverride)) {
    const h = biquadComplexResponse(c, f, sampleRate);
    const r = re * h.re - im * h.im;
    im = re * h.im + im * h.re;
    re = r;
  }
  return magDbOf({ re, im });
}

/**
 * Audition (solo) band-pass used when any band is soloed: a band-pass at the band frequency.
 * Shelves and cuts audition the region they act on with a wider band-pass.
 */
export function soloBandpassParams(band) {
  let q = band.Q;
  if (band.type === "lowshelf" || band.type === "highshelf" || typeHasSlope(band.type)) q = Math.min(q, 0.5);
  return { frequency: band.frequency, Q: Math.max(0.1, q) };
}

/**
 * Magnitude response (dB) of the whole EQ at frequency f, honouring bypass and solo.
 * @param {{bypass:boolean,bands:object[]}} state
 * @param {number} f
 * @param {number} sampleRate
 * @param {ArrayLike<number>} [dynDeltas] current dynamic gain offsets per band (dB)
 */
export function eqResponseDb(state, f, sampleRate, dynDeltas) {
  if (!state || state.bypass) return 0;
  const bands = state.bands || [];
  const soloed = bands.filter((b) => b.solo);
  if (soloed.length > 0) {
    // Solo auditions the sum of the soloed bands' band-passes (parallel), as the processor does.
    let re = 0, im = 0;
    for (const b of soloed) {
      const p = soloBandpassParams(b);
      const h = biquadComplexResponse(rbjCoefficients("bandpass", p.frequency, p.Q, 0, sampleRate), f, sampleRate);
      re += h.re; im += h.im;
    }
    return magDbOf({ re, im });
  }
  let db = 0;
  bands.forEach((b, i) => {
    const d = dynDeltas && typeof dynDeltas[i] === "number" ? dynDeltas[i] : 0;
    db += bandResponseDb(b, f, sampleRate, b.gain + (b.dyn && b.dyn.enabled ? d : 0));
  });
  return db;
}

/**
 * Response of the EQ across a list of frequencies.
 * @returns {Float32Array}
 */
export function eqResponseCurveDb(state, freqs, sampleRate, dynDeltas) {
  const out = new Float32Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) out[i] = eqResponseDb(state, freqs[i], sampleRate, dynDeltas);
  return out;
}

/* ------------------------------------------------------------------ *
 * Dynamic EQ gain computer
 * ------------------------------------------------------------------ */

/**
 * Dynamic EQ gain offset in dB for a detector level.
 *
 * Above the threshold the band moves proportionally to the overshoot, scaled by (1 - 1/ratio),
 * and the movement is limited to |range|. The sign of range selects the direction:
 *   range < 0: downward (compress / de-ess style cut when the band gets loud)
 *   range > 0: upward   (boost when the band gets loud)
 * Below the threshold the offset is 0. A soft knee of "kneeDb" smooths the onset.
 *
 * @param {number} levelDb detector level in dB
 * @param {number} threshold dB
 * @param {number} ratio >= 1
 * @param {number} range dB (signed)
 * @param {number} [kneeDb=6]
 * @returns {number} signed gain offset in dB
 */
export function dynamicGainComputer(levelDb, threshold, ratio, range, kneeDb = 6) {
  if (!(ratio > 1) || range === 0) return 0;
  const slope = 1 - 1 / ratio;
  const x = levelDb - threshold;
  let over;
  if (kneeDb > 0 && x > -kneeDb / 2 && x < kneeDb / 2) {
    const t = x + kneeDb / 2;
    over = (t * t) / (2 * kneeDb);
  } else if (x <= 0) {
    over = 0;
  } else {
    over = x;
  }
  const amount = Math.min(Math.abs(range), over * slope);
  return range < 0 ? -amount : amount;
}

/** One-pole smoothing coefficient for a time constant in milliseconds. */
export function timeConstantCoeff(ms, sampleRate) {
  const t = Math.max(0.01, ms) / 1000;
  return Math.exp(-1 / (t * sampleRate));
}

/* ------------------------------------------------------------------ *
 * Real-time core
 * ------------------------------------------------------------------ */

const DENORMAL_FLOOR = 1e-20;
const MAX_SECTIONS = 4;
const CTRL_INTERVAL = 16; // samples between dynamic coefficient updates

function flush(v) {
  return v > -DENORMAL_FLOOR && v < DENORMAL_FLOOR ? 0 : v;
}

/** Per-channel transposed DF-II state for up to MAX_SECTIONS cascaded biquads. */
function makeChainState(channels) {
  const st = [];
  for (let c = 0; c < channels; c++) st.push({ z1: new Float64Array(MAX_SECTIONS), z2: new Float64Array(MAX_SECTIONS) });
  return st;
}

/**
 * Real-time EQ processor: static and dynamic bands, cascades, bypass and solo audition.
 */
export class EqDspCore {
  /**
   * @param {number} sampleRate
   * @param {number} [channels=2]
   */
  constructor(sampleRate, channels = 2) {
    this.sampleRate = sampleRate;
    this.channels = channels;
    this.bypass = false;
    /** @type {ReturnType<typeof normalizeBand>[]} */
    this.bands = [];
    this._bandDsp = [];
    this._soloState = [];
    this._dynDeltas = new Float32Array(0);
    this._dynLevels = new Float32Array(0);
    this._ctrlCounter = 0;
    this.setConfig({ bypass: false, bands: [] });
  }

  /**
   * Apply a full EQ state ({ bypass, bands }). Filter states of bands whose structure is
   * unchanged are preserved to avoid clicks while dragging.
   * @param {{bypass?: boolean, bands?: object[]}} state
   */
  setConfig(state = {}) {
    const prev = this._bandDsp;
    this.bypass = Boolean(state.bypass);
    const src = Array.isArray(state.bands) ? state.bands.slice(0, MAX_EQ_BANDS) : [];
    this.bands = src.map((b, i) => normalizeBand(b, i));
    this._bandDsp = this.bands.map((band, i) => {
      const old = prev[i];
      const sameShape = old && old.sections === (typeHasSlope(band.type) ? band.slope / 12 : 1);
      const dsp = {
        band,
        sections: typeHasSlope(band.type) ? band.slope / 12 : 1,
        coeffs: [],
        state: sameShape ? old.state : makeChainState(this.channels),
        det: old ? old.det : { z1: new Float64Array(this.channels), z2: new Float64Array(this.channels) },
        detCoeffs: null,
        env: old ? old.env : 0,
        delta: old ? old.delta : 0,
        appliedGain: NaN,
        solo: old ? old.solo : { z1: new Float64Array(this.channels), z2: new Float64Array(this.channels) },
        soloCoeffs: null,
        attC: timeConstantCoeff(band.dyn.attack, this.sampleRate),
        relC: timeConstantCoeff(band.dyn.release, this.sampleRate),
        ctrlAttC: timeConstantCoeff(band.dyn.attack, this.sampleRate / CTRL_INTERVAL),
        ctrlRelC: timeConstantCoeff(band.dyn.release, this.sampleRate / CTRL_INTERVAL)
      };
      this._designBand(dsp, band.gain + (band.dyn.enabled ? dsp.delta : 0));
      const dq = Math.max(0.5, Math.min(4, band.Q));
      dsp.detCoeffs = rbjCoefficients("bandpass", band.frequency, dq, 0, this.sampleRate);
      const sp = soloBandpassParams(band);
      dsp.soloCoeffs = rbjCoefficients("bandpass", sp.frequency, sp.Q, 0, this.sampleRate);
      return dsp;
    });
    if (this._dynDeltas.length !== this.bands.length) {
      this._dynDeltas = new Float32Array(this.bands.length);
      this._dynLevels = new Float32Array(this.bands.length);
      this._bandDsp.forEach((d, i) => { this._dynDeltas[i] = d.band.dyn.enabled ? d.delta : 0; });
    }
  }

  _designBand(dsp, gain) {
    dsp.coeffs = bandSections(dsp.band, this.sampleRate, gain);
    dsp.appliedGain = gain;
  }

  /* ---- v1.3 integration: EQ band automation (gain / frequency) ---- */

  /**
   * Override a band's static gain and/or frequency with an automated value (null = keep current).
   * Used by the dynamic EQ worklet, which receives automation through its AudioParams, and by the
   * ScriptProcessor fallback. Coefficients are redesigned only when the value actually changes.
   */
  setBandAutomation(index, gain, frequency) {
    const dsp = this._bandDsp[index];
    if (!dsp) return;
    const b = dsp.band;
    let changed = false;
    if (typeof frequency === "number" && Number.isFinite(frequency) && Math.abs(frequency - b.frequency) > 1e-6 * Math.max(1, b.frequency)) {
      b.frequency = Math.max(1, frequency);
      const dq = Math.max(0.5, Math.min(4, b.Q));
      dsp.detCoeffs = rbjCoefficients("bandpass", b.frequency, dq, 0, this.sampleRate);
      const sp = soloBandpassParams(b);
      dsp.soloCoeffs = rbjCoefficients("bandpass", sp.frequency, sp.Q, 0, this.sampleRate);
      changed = true;
    }
    if (typeof gain === "number" && Number.isFinite(gain) && Math.abs(gain - b.gain) > 1e-6) {
      b.gain = gain;
      changed = true;
    }
    if (changed) this._designBand(dsp, b.gain + (b.dyn.enabled ? dsp.delta : 0));
  }

  /**
   * Ramp a band's automated gain / frequency from its current value to the given end-of-block
   * targets over the next `frames` samples (gain linearly in dB, frequency linearly in log Hz).
   */
  setBandAutomationTarget(index, gain, frequency, frames) {
    const dsp = this._bandDsp[index];
    if (!dsp || !(frames > 0)) return;
    const b = dsp.band;
    const g1 = typeof gain === "number" && Number.isFinite(gain) ? gain : b.gain;
    const f1 = typeof frequency === "number" && Number.isFinite(frequency) ? Math.max(1, frequency) : b.frequency;
    if (Math.abs(g1 - b.gain) < 1e-6 && Math.abs(f1 - b.frequency) < 1e-6 * Math.max(1, b.frequency)) {
      dsp.autoRamp = null;
      return;
    }
    dsp.autoRamp = {
      g0: b.gain, g1,
      lf0: Math.log(Math.max(1, b.frequency)), lf1: Math.log(f1),
      frames, pos: 0
    };
  }

  _stepAutomationRamps() {
    for (let i = 0; i < this._bandDsp.length; i++) {
      const dsp = this._bandDsp[i];
      const r = dsp.autoRamp;
      if (!r) continue;
      r.pos++;
      const t = Math.min(1, r.pos / r.frames);
      this.setBandAutomation(i, r.g0 + (r.g1 - r.g0) * t, Math.exp(r.lf0 + (r.lf1 - r.lf0) * t));
      if (t >= 1) dsp.autoRamp = null;
    }
  }

  /** Current dynamic gain offsets (dB) per band, for UI display. */
  getDynamicDeltas() {
    return this._dynDeltas;
  }

  /** Current detector levels (dB) per band. */
  getDetectorLevels() {
    return this._dynLevels;
  }

  /** Process one biquad (transposed DF-II) of a chain for one channel sample. */
  static _tick(c, st, s, x) {
    const y = c.b0 * x + st.z1[s];
    st.z1[s] = flush(c.b1 * x - c.a1 * y + st.z2[s]);
    st.z2[s] = flush(c.b2 * x - c.a2 * y);
    return y;
  }

  static _tick1(c, z1, z2, ch, x) {
    const y = c.b0 * x + z1[ch];
    z1[ch] = flush(c.b1 * x - c.a1 * y + z2[ch]);
    z2[ch] = flush(c.b2 * x - c.a2 * y);
    return y;
  }

  _updateDynamics() {
    for (let i = 0; i < this._bandDsp.length; i++) {
      const dsp = this._bandDsp[i];
      const b = dsp.band;
      if (!b.dyn.enabled || !typeHasGain(b.type)) {
        dsp.delta = 0;
        this._dynDeltas[i] = 0;
        continue;
      }
      const levelDb = 10 * Math.log10(dsp.env + 1e-20);
      this._dynLevels[i] = levelDb;
      const target = b.enabled ? dynamicGainComputer(levelDb, b.dyn.threshold, b.dyn.ratio, b.dyn.range) : 0;
      // Attack when the dynamic movement grows in magnitude, release when it returns toward zero.
      const coeff = Math.abs(target) > Math.abs(dsp.delta) ? dsp.ctrlAttC : dsp.ctrlRelC;
      dsp.delta = flush(target + coeff * (dsp.delta - target));
      this._dynDeltas[i] = dsp.delta;
      const g = b.gain + dsp.delta;
      if (!(Math.abs(g - dsp.appliedGain) < 0.005)) this._designBand(dsp, g);
    }
  }

  /**
   * Process planar audio.
   * @param {Float32Array[]} inputs per-channel input arrays (may be empty when the input is silent)
   * @param {Float32Array[]} outputs per-channel output arrays
   * @param {number} [frames] frames to process (defaults to outputs[0].length)
   */
  process(inputs, outputs, frames) {
    const n = typeof frames === "number" ? frames : (outputs[0] ? outputs[0].length : 0);
    const nCh = outputs.length;
    if (n === 0 || nCh === 0) return;

    const inCh = inputs ? inputs.length : 0;
    const readIn = (ch, i) => {
      if (inCh === 0) return 0;
      const src = inputs[ch] || inputs[0];
      return src ? src[i] : 0;
    };

    if (this.bypass || this._bandDsp.length === 0) {
      for (let ch = 0; ch < nCh; ch++) {
        const out = outputs[ch];
        for (let i = 0; i < n; i++) out[i] = readIn(ch, i);
      }
      return;
    }

    const anySolo = this.bands.some((b) => b.solo);
    const anyDyn = this._bandDsp.some((d) => d.band.dyn.enabled && typeHasGain(d.band.type));
    const anyRamp = this._bandDsp.some((d) => d.autoRamp);

    for (let i = 0; i < n; i++) {
      if (anyRamp && i > 0) this._stepAutomationRamps();
      if (anyDyn && this._ctrlCounter === 0) this._updateDynamics();
      if (anyDyn) this._ctrlCounter = (this._ctrlCounter + 1) % CTRL_INTERVAL;

      // Detector runs on the mono sum of the EQ input.
      if (anyDyn) {
        let mono = 0;
        const chans = Math.max(1, Math.min(nCh, inCh || nCh));
        for (let ch = 0; ch < chans; ch++) mono += readIn(ch, i);
        mono /= chans;
        for (let b = 0; b < this._bandDsp.length; b++) {
          const dsp = this._bandDsp[b];
          if (!dsp.band.dyn.enabled) continue;
          // Side-chain band-pass, summed across channels' detector state kept per channel 0 (mono).
          const d = EqDspCore._tick1(dsp.detCoeffs, dsp.det.z1, dsp.det.z2, 0, mono);
          const p = d * d;
          // Envelope follower on band power: fast attack, release from band settings.
          const c = p > dsp.env ? dsp.attC : dsp.relC;
          dsp.env = flush(p + c * (dsp.env - p));
        }
      }

      for (let ch = 0; ch < nCh; ch++) {
        const x = readIn(ch, i);
        let y;
        if (anySolo) {
          y = 0;
          for (let b = 0; b < this._bandDsp.length; b++) {
            const dsp = this._bandDsp[b];
            const s = EqDspCore._tick1(dsp.soloCoeffs, dsp.solo.z1, dsp.solo.z2, ch, x);
            if (dsp.band.solo) y += s;
          }
        } else {
          y = x;
          for (let b = 0; b < this._bandDsp.length; b++) {
            const dsp = this._bandDsp[b];
            if (!dsp.band.enabled) continue;
            const st = dsp.state[ch] || dsp.state[0];
            for (let s = 0; s < dsp.coeffs.length; s++) {
              y = EqDspCore._tick(dsp.coeffs[s], st, s, y);
            }
          }
        }
        outputs[ch][i] = y;
      }
    }
  }
}
