/**
 * AetherMix Pro v1.8 Milestone 6 (V18-6) — Analog Console / Transformer Saturation & Crosstalk
 * AudioWorklet Kernel (`consolebus`).
 *
 * Citations:
 *   - Chow (2019), "Real-Time Physical Modelling for Analog Tape Machines", DAFx-19
 *   - Yeh, Abel & Smith (2010), "Automated Physical Modeling of Nonlinear Audio Circuits"
 *
 * Real-time-safe: zero allocations inside process(), DC-blocking high-pass after asymmetric
 * waveshaping, denormal-flushed transformer LP/hysteresis states, and analog stereo crosstalk.
 */

export const CONSOLE_MODELS = Object.freeze({
  neve: { asymmetry: 0.35, hysteresis: 0.28, hfRolloffHz: 17500, crosstalkDb: -54 },
  ssl:  { asymmetry: 0.12, hysteresis: 0.10, hfRolloffHz: 20000, crosstalkDb: -68 },
  api:  { asymmetry: 0.22, hysteresis: 0.20, hfRolloffHz: 19000, crosstalkDb: -60 },
  tube: { asymmetry: 0.50, hysteresis: 0.38, hfRolloffHz: 16000, crosstalkDb: -50 },
});

export const CONSOLEBUS_DEFAULTS = Object.freeze({
  model: "neve",
  driveDb: 4.0,
  asymmetry: 0.35,
  hysteresis: 0.28,
  crosstalkDb: -54,
  hfRolloffHz: 17500,
  mix: 1.0,
});

export class ConsoleBusKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...CONSOLEBUS_DEFAULTS };
    this.bypass = false;
    this.latencySamples = 0;
    this.meter = { grDb: 0, latencySamples: 0 };

    // Transformer magnetic state + HF LP + DC blocker states
    this._magL = 0;
    this._magR = 0;
    this._hfL = 0;
    this._hfR = 0;
    this._dcX1L = 0; this._dcY1L = 0;
    this._dcX1R = 0; this._dcY1R = 0;

    this._driveLin = 1;
    this._invDrive = 1;
    this._xtalkLin = 0.002;
    this._hfAlpha = 0.7;
    this._dcR = 0.9985;
    this._updateCoeffs();
  }

  _updateCoeffs() {
    this._driveLin = Math.pow(10, this.params.driveDb / 20);
    // Soft output level compensation so driving the console stays loudness-consistent
    this._invDrive = 1.0 / Math.max(1.0, Math.pow(this._driveLin, 0.75));
    this._xtalkLin = this.params.crosstalkDb <= -80 ? 0 : Math.pow(10, this.params.crosstalkDb / 20);
    const fc = Math.max(4000, Math.min(this.sampleRate * 0.45, this.params.hfRolloffHz));
    const dt = 1 / this.sampleRate;
    const rc = 1 / (2 * Math.PI * fc);
    this._hfAlpha = dt / (rc + dt);
    this._dcR = 1.0 - (2 * Math.PI * 10) / this.sampleRate;
  }

  getParams() {
    return { ...this.params };
  }

  setParams(next = {}) {
    if (!next) return;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (next.model && CONSOLE_MODELS[next.model] && next.model !== this.params.model) {
      this.params.model = next.model;
      const m = CONSOLE_MODELS[next.model];
      this.params.asymmetry = m.asymmetry;
      this.params.hysteresis = m.hysteresis;
      this.params.hfRolloffHz = m.hfRolloffHz;
      this.params.crosstalkDb = m.crosstalkDb;
    }
    if (next.driveDb !== undefined && Number.isFinite(Number(next.driveDb))) this.params.driveDb = clamp(Number(next.driveDb), -12, 24);
    if (next.asymmetry !== undefined && Number.isFinite(Number(next.asymmetry))) this.params.asymmetry = clamp(Number(next.asymmetry), 0, 1);
    if (next.hysteresis !== undefined && Number.isFinite(Number(next.hysteresis))) this.params.hysteresis = clamp(Number(next.hysteresis), 0, 1);
    if (next.crosstalkDb !== undefined && Number.isFinite(Number(next.crosstalkDb))) this.params.crosstalkDb = clamp(Number(next.crosstalkDb), -90, -24);
    if (next.hfRolloffHz !== undefined && Number.isFinite(Number(next.hfRolloffHz))) this.params.hfRolloffHz = clamp(Number(next.hfRolloffHz), 6000, 22000);
    if (next.mix !== undefined && Number.isFinite(Number(next.mix))) this.params.mix = clamp(Number(next.mix), 0, 1);
    this._updateCoeffs();
  }

  setBypass(b) {
    this.bypass = Boolean(b);
  }

  snapBypass() {}

  reset() {
    this._magL = 0; this._magR = 0;
    this._hfL = 0; this._hfR = 0;
    this._dcX1L = 0; this._dcY1L = 0;
    this._dcX1R = 0; this._dcY1R = 0;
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

    const drive = this._driveLin;
    const invDrive = this._invDrive;
    const asym = this.params.asymmetry * 0.35;
    const hyst = this.params.hysteresis * 0.25;
    const xtalk = this._xtalkLin;
    const hfA = this._hfAlpha;
    const dcR = this._dcR;
    const wet = this.params.mix;
    const dry = 1.0 - wet;

    let magL = this._magL, magR = this._magR;
    let hfL = this._hfL, hfR = this._hfR;
    let dcX1L = this._dcX1L, dcY1L = this._dcY1L;
    let dcX1R = this._dcX1R, dcY1R = this._dcY1R;

    const biasOffset = Math.tanh(asym);

    for (let i = 0; i < count; i++) {
      const xL = Number.isFinite(inL[i]) ? inL[i] : 0;
      const xR = Number.isFinite(inR[i]) ? inR[i] : 0;
      if (this.bypass) {
        oL[i] = xL === 0 ? 0 : xL;
        oR[i] = xR === 0 ? 0 : xR;
        continue;
      }

      // Analog stereo channel crosstalk before transformer core
      const cL = xL + xR * xtalk;
      const cR = xR + xL * xtalk;

      // Driven asymmetric magnetic saturation with hysteresis feedback
      const dL = cL * drive + magL * hyst;
      const dR = cR * drive + magR * hyst;
      const satL = (Math.tanh(dL + asym) - biasOffset) * invDrive;
      const satR = (Math.tanh(dR + asym) - biasOffset) * invDrive;
      magL = Math.abs(satL) < 1e-24 ? 0 : (0.85 * magL + 0.15 * satL);
      magR = Math.abs(satR) < 1e-24 ? 0 : (0.85 * magR + 0.15 * satR);

      // Transformer HF rolloff
      hfL += hfA * (satL - hfL);
      hfR += hfA * (satR - hfR);
      if (Math.abs(hfL) < 1e-24) hfL = 0;
      if (Math.abs(hfR) < 1e-24) hfR = 0;

      // DC blocker to remove any DC bias from asymmetric waveshaping
      const yL = hfL - dcX1L + dcR * dcY1L;
      dcX1L = hfL; dcY1L = Math.abs(yL) < 1e-24 ? 0 : yL;
      const yR = hfR - dcX1R + dcR * dcY1R;
      dcX1R = hfR; dcY1R = Math.abs(yR) < 1e-24 ? 0 : yR;

      const outLv = yL * wet + xL * dry;
      const outRv = yR * wet + xR * dry;
      oL[i] = Math.abs(outLv) < 1e-24 ? 0 : outLv;
      oR[i] = Math.abs(outRv) < 1e-24 ? 0 : outRv;
    }

    this._magL = magL; this._magR = magR;
    this._hfL = hfL; this._hfR = hfR;
    this._dcX1L = dcX1L; this._dcY1L = dcY1L;
    this._dcX1R = dcX1R; this._dcY1R = dcY1R;
  }

  getMeter() {
    return { grDb: 0, latencySamples: 0 };
  }
}
