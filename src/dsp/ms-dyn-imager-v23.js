/**
 * AetherMix Pro v2.3 Milestone 1 (V23-1) — Mid-Side Dynamic EQ & Band-Split
 * Stereo Imager (`msdynimager`) + Goniometer Lissajous Analyzer.
 */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function dbToLin(db) { return Math.pow(10, db / 20); }
function linToDb(lin) { return lin > 1e-9 ? 20 * Math.log10(lin) : -120; }

class Biquad {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.z1 = 0; this.z2 = 0; }
  setButterworth(type, fc, sr) {
    const w0 = (2 * Math.PI * clamp(fc, 20, sr * 0.45)) / sr;
    const cos = Math.cos(w0), sin = Math.sin(w0);
    const alpha = sin / Math.SQRT2;
    const a0 = 1 + alpha;
    if (type === "lp") {
      this.b0 = ((1 - cos) * 0.5) / a0; this.b1 = (1 - cos) / a0; this.b2 = this.b0;
    } else {
      this.b0 = ((1 + cos) * 0.5) / a0; this.b1 = -(1 + cos) / a0; this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0; this.a2 = (1 - alpha) / a0;
  }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    if (Math.abs(y) < 1e-12 && Math.abs(this.z1) < 1e-12 && Math.abs(this.z2) < 1e-12) { this.z1 = 0; this.z2 = 0; return 0; }
    return y;
  }
  reset() { this.z1 = 0; this.z2 = 0; }
}

class LR4Split {
  constructor(sr, fc) {
    this.sr = sr;
    this.lp1 = new Biquad(); this.lp2 = new Biquad();
    this.hp1 = new Biquad(); this.hp2 = new Biquad();
    this.setFreq(fc);
  }
  setFreq(fc) {
    this.lp1.setButterworth("lp", fc, this.sr); this.lp2.setButterworth("lp", fc, this.sr);
    this.hp1.setButterworth("hp", fc, this.sr); this.hp2.setButterworth("hp", fc, this.sr);
  }
  split(x) {
    return [this.lp2.process(this.lp1.process(x)), this.hp2.process(this.hp1.process(x))];
  }
  reset() { this.lp1.reset(); this.lp2.reset(); this.hp1.reset(); this.hp2.reset(); }
}

export const MSDYNIMAGER_DEFAULTS = Object.freeze({
  bypass: false,
  lowXoverHz: 180,
  highXoverHz: 3200,
  lowWidth: 0.4,
  midWidth: 1.0,
  highWidth: 1.25,
  sideDynThresholdDb: -18,
  sideDynRatio: 2.5,
  sideDynMaxCutDb: 6.0,
  midPresenceDb: 0.0,
});

export class MidSideDynImagerKernel {
  static id = "msdynimager";
  static name = "M/S Dynamic EQ & Band-Split Imager";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.bypass = false;
    this.meter = { grDb: 0 };
    this.p = { ...MSDYNIMAGER_DEFAULTS };
    this._lpLowM = new LR4Split(sampleRate, this.p.lowXoverHz);
    this._lpHiM = new LR4Split(sampleRate, this.p.highXoverHz);
    this._lpLowS = new LR4Split(sampleRate, this.p.lowXoverHz);
    this._lpHiS = new LR4Split(sampleRate, this.p.highXoverHz);
    this._sideEnv = 0;
    this._att = Math.exp(-1 / (0.008 * sampleRate));
    this._rel = Math.exp(-1 / (0.09 * sampleRate));
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.lowXoverHz)) this.p.lowXoverHz = clamp(patch.lowXoverHz, 50, 600);
    if (Number.isFinite(patch.highXoverHz)) this.p.highXoverHz = clamp(patch.highXoverHz, 800, 12000);
    if (Number.isFinite(patch.lowWidth)) this.p.lowWidth = clamp(patch.lowWidth, 0, 2);
    if (Number.isFinite(patch.midWidth)) this.p.midWidth = clamp(patch.midWidth, 0, 2);
    if (Number.isFinite(patch.highWidth)) this.p.highWidth = clamp(patch.highWidth, 0, 2);
    if (Number.isFinite(patch.sideDynThresholdDb)) this.p.sideDynThresholdDb = clamp(patch.sideDynThresholdDb, -48, 0);
    if (Number.isFinite(patch.sideDynRatio)) this.p.sideDynRatio = clamp(patch.sideDynRatio, 1, 12);
    if (Number.isFinite(patch.sideDynMaxCutDb)) this.p.sideDynMaxCutDb = clamp(patch.sideDynMaxCutDb, 0, 18);
    if (Number.isFinite(patch.midPresenceDb)) this.p.midPresenceDb = clamp(patch.midPresenceDb, -6, 6);
    this.p.bypass = this.bypass;
    this._lpLowM.setFreq(this.p.lowXoverHz);
    this._lpHiM.setFreq(this.p.highXoverHz);
    this._lpLowS.setFreq(this.p.lowXoverHz);
    this._lpHiS.setFreq(this.p.highXoverHz);
  }

  setBypass(b) { this.bypass = Boolean(b); this.p.bypass = this.bypass; }
  snapBypass() {}
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() {
    this._lpLowM.reset(); this._lpHiM.reset();
    this._lpLowS.reset(); this._lpHiS.reset();
    this._sideEnv = 0;
    this.meter.grDb = 0;
  }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    const isStereo = channels.length >= 2;
    const L = channels[0];
    const R = isStereo ? channels[1] : null;
    const { lowWidth, midWidth, highWidth, sideDynThresholdDb, sideDynRatio, sideDynMaxCutDb, midPresenceDb } = this.p;
    const midHiGain = dbToLin(midPresenceDb);
    const threshLin = dbToLin(sideDynThresholdDb);
    let maxCutDb = 0;

    for (let i = 0; i < n; i++) {
      const inL = Number.isFinite(L[i]) ? clamp(L[i], -4, 4) : 0;
      const inR = isStereo ? (Number.isFinite(R[i]) ? clamp(R[i], -4, 4) : 0) : inL;

      const m = 0.5 * (inL + inR);
      const s = 0.5 * (inL - inR);

      // 3-band LR4 crossover split (24 dB/oct isolation, flat magnitude sum)
      const [lowM, upM] = this._lpLowM.split(m);
      const [midM, hiM] = this._lpHiM.split(upM);

      const [lowS, upS] = this._lpLowS.split(s);
      const [midS, hiS] = this._lpHiS.split(upS);

      // Dynamic side EQ detector on upper bands (midS + hiS)
      const det = Math.abs(midS + hiS);
      this._sideEnv = det > this._sideEnv
        ? (this._att * this._sideEnv + (1 - this._att) * det)
        : (this._rel * this._sideEnv + (1 - this._rel) * det);
      if (this._sideEnv < 1e-12) this._sideEnv = 0;

      let dynSideGain = 1.0;
      if (this._sideEnv > threshLin && sideDynRatio > 1 && sideDynMaxCutDb > 0) {
        const overDb = linToDb(this._sideEnv) - sideDynThresholdDb;
        const cutDb = Math.min(sideDynMaxCutDb, overDb * (1 - 1 / sideDynRatio));
        if (cutDb > maxCutDb) maxCutDb = cutDb;
        dynSideGain = dbToLin(-cutDb);
      }

      const outM = lowM + midM + hiM * midHiGain;
      const outS = (lowS * lowWidth) + (midS * midWidth + hiS * highWidth) * dynSideGain;

      const oL = clamp(outM + outS, -4, 4);
      const oR = clamp(outM - outS, -4, 4);
      L[i] = Math.abs(oL) < 1e-12 ? 0 : oL;
      if (isStereo) R[i] = Math.abs(oR) < 1e-12 ? 0 : oR;
    }
    this.meter.grDb = Number((-maxCutDb).toFixed(2));
  }
}

export function computeGoniometerPoints(left, right, maxPoints = 512) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (n === 0) return { points: [], correlation: 1, widthRatio: 0 };
  const step = Math.max(1, Math.floor(n / maxPoints));
  const points = [];
  let num = 0, dl = 0, dr = 0, midE = 0, sideE = 0;
  for (let i = 0; i < n && points.length < maxPoints; i += step) {
    const l = left[i], r = right[i];
    const x = (l - r) * 0.70710678;
    const y = (l + r) * 0.70710678;
    points.push({ x, y });
    num += l * r; dl += l * l; dr += r * r;
    midE += y * y; sideE += x * x;
  }
  const den = Math.sqrt(dl * dr);
  const correlation = den > 1e-12 ? clamp(num / den, -1, 1) : 1;
  const widthRatio = (midE + sideE) > 1e-12 ? sideE / (midE + sideE) : 0;
  return {
    points,
    correlation: Number(correlation.toFixed(3)),
    widthRatio: Number(widthRatio.toFixed(3)),
  };
}
