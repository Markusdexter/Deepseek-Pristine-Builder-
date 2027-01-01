export const STEREOFIELD_DEFAULTS = { monoFreqHz: 120, lowWidth: 0.0, width: 1.0, sideTiltDb: 0.0, balance: 0.0, monitorMode: 0, };

/**
 * AetherMix Pro v1.8 Milestone 9 (V18-9) — Stereo Field & Mid/Side Mastering Processor (stereofield).
 *
 * Features:
 *   1. Elliptical / Linkwitz-Riley-style 2nd-order crossover Mono-Bass Maker (monoFreqHz: 40..400 Hz)
 *      with independent low-band width (lowWidth: 0..1) and main width (width: 0..2).
 *   2. Side-channel Air/Presence Shelf Tilt (sideTiltDb: -6..+6 dB at 2.5 kHz) to widen highs
 *      without muddying low-mids.
 *   3. Stereo Balance & M/S Monitor Audition Modes (0=Stereo, 1=Mid Solo, 2=Side Solo, 3=Mono Sum).
 *   4. Zero-allocation, flush-to-zero AudioWorklet-safe processing.
 */

export class StereoFieldKernel {
  static id = "stereofield";
  static name = "Stereo Field & M/S Imager";
  static category = "imaging";
  static params = {
    monoFreqHz:  { min: 40,   max: 400, default: 120, step: 5,    unit: "Hz", label: "Mono Bass Cutoff" },
    lowWidth:    { min: 0,    max: 1.0, default: 0.0, step: 0.01, unit: "",   label: "Low Band Width" },
    width:       { min: 0,    max: 2.0, default: 1.0, step: 0.01, unit: "",   label: "Stereo Width" },
    sideTiltDb:  { min: -6,   max: 6,   default: 0.0, step: 0.25, unit: "dB", label: "Side Air Tilt" },
    balance:     { min: -1.0, max: 1.0, default: 0.0, step: 0.01, unit: "",   label: "Balance" },
    monitorMode: { min: 0,    max: 3,   default: 0,   step: 1,    unit: "",   label: "Monitor (0=St 1=M 2=S 3=Mono)" },
  };

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this.bypass = false;
    this.p = {
      monoFreqHz: 120, lowWidth: 0.0, width: 1.0,
      sideTiltDb: 0.0, balance: 0.0, monitorMode: 0,
    };
    this._lp = { b0: 0, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 };
    this._hp = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 };
    this._sh = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 };
    this._corr = 1.0;
    this.setParams(params);
  }

  _updateFilters() {
    const sr = this.sampleRate;
    // 2nd-order Butterworth LP/HP pair on the Side channel for mono-bass crossover
    const fc = Math.max(30, Math.min(sr * 0.4, this.p.monoFreqHz));
    const w0 = (2 * Math.PI * fc) / sr;
    const c = Math.cos(w0), s = Math.sin(w0);
    const alpha = s / Math.SQRT2;
    const a0 = 1 + alpha;

    this._lp.b0 = ((1 - c) * 0.5) / a0;
    this._lp.b1 = (1 - c) / a0;
    this._lp.b2 = ((1 - c) * 0.5) / a0;
    this._lp.a1 = (-2 * c) / a0;
    this._lp.a2 = (1 - alpha) / a0;

    this._hp.b0 = ((1 + c) * 0.5) / a0;
    this._hp.b1 = -(1 + c) / a0;
    this._hp.b2 = ((1 + c) * 0.5) / a0;
    this._hp.a1 = (-2 * c) / a0;
    this._hp.a2 = (1 - alpha) / a0;

    // High-shelf on Side channel at 2.5 kHz
    const A = Math.pow(10, this.p.sideTiltDb / 40);
    const ws = (2 * Math.PI * 2500) / sr;
    const cs = Math.cos(ws), ss = Math.sin(ws);
    const al = (ss / 2) * Math.sqrt(2);
    const tsa = 2 * Math.sqrt(A) * al;
    const sa0 = (A + 1) - (A - 1) * cs + tsa;
    this._sh.b0 = (A * ((A + 1) + (A - 1) * cs + tsa)) / sa0;
    this._sh.b1 = (-2 * A * ((A - 1) + (A + 1) * cs)) / sa0;
    this._sh.b2 = (A * ((A + 1) + (A - 1) * cs - tsa)) / sa0;
    this._sh.a1 = (2 * ((A - 1) - (A + 1) * cs)) / sa0;
    this._sh.a2 = ((A + 1) - (A - 1) * cs - tsa) / sa0;
  }

  setBypass(v) { this.bypass = !!v; }
  snapBypass(v) { if (v !== undefined) this.setBypass(v); }
  getParams() { return { ...this.p }; }

  setParams(next = {}) {
    for (const [k, v] of Object.entries(next)) {
      if (k in this.p && Number.isFinite(v)) {
        const spec = StereoFieldKernel.params[k];
        this.p[k] = spec ? Math.max(spec.min, Math.min(spec.max, v)) : v;
      }
    }
    this._updateFilters();
  }

  reset() {
    for (const f of [this._lp, this._hp, this._sh]) { f.z1 = 0; f.z2 = 0; }
    this._corr = 1.0;
  }

  getTelemetry() {
    return {
      correlation: Number(this._corr.toFixed(3)),
      monoFreqHz: this.p.monoFreqHz,
      width: this.p.width,
      monitorMode: Math.round(this.p.monitorMode),
    };
  }

  _step(f, x) {
    const y = f.b0 * x + f.z1;
    f.z1 = f.b1 * x - f.a1 * y + f.z2;
    f.z2 = f.b2 * x - f.a2 * y;
    if (Math.abs(f.z1) < 1e-20 && Math.abs(f.z2) < 1e-20) { f.z1 = 0; f.z2 = 0; }
    return Math.abs(y) < 1e-20 ? 0 : y;
  }

  process(channelsOrInL, nOrInR, outLArg, outRArg, nArg) {
    let inL, inR, outL, outR, n;
    if (Array.isArray(channelsOrInL)) {
      inL = channelsOrInL[0];
      inR = channelsOrInL[1] || channelsOrInL[0];
      outL = inL; outR = inR;
      n = typeof nOrInR === "number" ? nOrInR : inL.length;
    } else {
      inL = channelsOrInL; inR = nOrInR;
      outL = outLArg || inL; outR = outRArg || inR;
      n = typeof nArg === "number" ? nArg : inL.length;
    }
    if (this.bypass) {
      for (let i = 0; i < n; i++) {
        outL[i] = Number.isFinite(inL[i]) ? inL[i] : 0;
        outR[i] = Number.isFinite(inR[i]) ? inR[i] : 0;
      }
      return;
    }
    const lowW = this.p.lowWidth;
    const hiW = this.p.width;
    const bal = this.p.balance;
    const gL = bal > 0 ? 1 - bal : 1;
    const gR = bal < 0 ? 1 + bal : 1;
    const mode = Math.round(this.p.monitorMode);

    let sqL = 0, sqR = 0, cross = 0;
    for (let i = 0; i < n; i++) {
      const l = (Number.isFinite(inL[i]) ? inL[i] : 0) * gL;
      const r = (Number.isFinite(inR[i]) ? inR[i] : 0) * gR;
      const mid = 0.5 * (l + r);
      const side = 0.5 * (l - r);

      const sLow = this._step(this._lp, side);
      const sHigh = this._step(this._hp, side);
      const sHighTilted = this._step(this._sh, sHigh);
      const sideOut = sLow * lowW + sHighTilted * hiW;

      let yL, yR;
      if (mode === 1) { yL = mid; yR = mid; }
      else if (mode === 2) { yL = sideOut; yR = -sideOut; }
      else if (mode === 3) { yL = mid; yR = mid; }
      else { yL = mid + sideOut; yR = mid - sideOut; }

      outL[i] = yL;
      outR[i] = yR;
      sqL += yL * yL;
      sqR += yR * yR;
      cross += yL * yR;
    }
    if (sqL > 1e-6 && sqR > 1e-6) {
      this._corr = cross / Math.sqrt(sqL * sqR);
    }
  }
}

export default StereoFieldKernel;
