/**
 * AetherMix Pro v2.2 Milestone 1 (V22-1) — True-Peak Multi-Stem Bus Limiter (`stembuslim`)
 * & Stem-to-Master Headroom Budget Calculator.
 */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function dbToLin(db) { return Math.pow(10, db / 20); }
function linToDb(lin) { return lin > 1e-9 ? 20 * Math.log10(lin) : -120; }

/**
 * 4x cubic Catmull-Rom oversampled true-peak estimator (dBTP).
 */
export function measureTruePeak4xDb(samples) {
  if (!samples || !samples.length) return -120;
  let maxPeak = 0;
  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i]);
    if (a > maxPeak) maxPeak = a;
    if (i >= 1 && i < n - 2) {
      const y0 = samples[i - 1], y1 = samples[i], y2 = samples[i + 1], y3 = samples[i + 2];
      for (let step = 1; step <= 3; step++) {
        const t = step * 0.25;
        const t2 = t * t, t3 = t2 * t;
        const interp = 0.5 * (
          (2 * y1)
          + (-y0 + y2) * t
          + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2
          + (-y0 + 3 * y1 - 3 * y2 + y3) * t3
        );
        const ai = Math.abs(interp);
        if (ai > maxPeak) maxPeak = ai;
      }
    }
  }
  return linToDb(maxPeak);
}

/**
 * Compute Stem-to-Master Headroom Budget across active tracks.
 */
export function computeHeadroomBudget(tracks = [], masterCeilingDb = -1.0) {
  const ceilingLin = dbToLin(clamp(Number(masterCeilingDb ?? -1.0), -12, 0));
  const active = (tracks || []).filter((t) => t && !t.muted && t.buffer && typeof t.buffer.getChannelData === "function");

  let sumPeakLin = 0;
  let maxLen = 0;
  const prelim = active.map((t) => {
    const vol = clamp(Number(t.volume ?? 1), 0, 4);
    const ch0 = t.buffer.getChannelData(0);
    if (ch0.length > maxLen) maxLen = ch0.length;
    let pk = 0, sumSq = 0;
    for (let i = 0; i < ch0.length; i++) {
      const v = ch0[i] * vol;
      const a = Math.abs(v);
      if (a > pk) pk = a;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, ch0.length));
    const tpDb = measureTruePeak4xDb(ch0) + linToDb(Math.max(1e-6, vol));
    const tpLin = dbToLin(tpDb);
    sumPeakLin += tpLin;
    return {
      id: String(t.id || ""),
      name: String(t.name || "Track"),
      volume: vol,
      peakDb: Number(linToDb(pk).toFixed(2)),
      truePeakDb: Number(tpDb.toFixed(2)),
      truePeakLin: tpLin,
      rmsDb: Number(linToDb(rms).toFixed(2)),
    };
  });

  // Also compute actual time-aligned summed peak
  let actualSumPeak = 0;
  const checkLen = Math.min(maxLen, 96000);
  if (checkLen > 0 && active.length > 0) {
    const sumBuf = new Float32Array(checkLen);
    for (const t of active) {
      const vol = clamp(Number(t.volume ?? 1), 0, 4);
      const ch0 = t.buffer.getChannelData(0);
      const len = Math.min(checkLen, ch0.length);
      for (let i = 0; i < len; i++) sumBuf[i] += ch0[i] * vol;
    }
    actualSumPeak = dbToLin(measureTruePeak4xDb(sumBuf));
  }

  const combinedLin = Math.max(actualSumPeak, sumPeakLin * 0.78);
  const combinedPeakDb = Number(linToDb(combinedLin).toFixed(2));
  const headroomMarginDb = Number((masterCeilingDb - combinedPeakDb).toFixed(2));
  const overBudget = headroomMarginDb < 0;
  const globalTrimDb = overBudget ? Number((headroomMarginDb - 0.5).toFixed(2)) : 0;

  const stems = prelim.map((s) => {
    const sharePct = sumPeakLin > 1e-9 ? Number(((s.truePeakLin / sumPeakLin) * 100).toFixed(1)) : 0;
    const recommendedTrimDb = overBudget ? globalTrimDb : 0;
    return {
      id: s.id,
      name: s.name,
      peakDb: s.peakDb,
      truePeakDb: s.truePeakDb,
      rmsDb: s.rmsDb,
      sharePct,
      recommendedTrimDb,
      overBudget: s.truePeakLin > ceilingLin,
    };
  });

  return {
    ceilingDb: Number(masterCeilingDb),
    stems,
    combinedPeakDb,
    headroomMarginDb,
    overBudget,
    recommendedGlobalTrimDb: globalTrimDb,
  };
}

export const STEMBUSLIM_DEFAULTS = Object.freeze({
  bypass: false,
  ceilingDb: -1.0,
  driveDb: 0.0,
  releaseMs: 80,
  linkStereo: true,
});

/**
 * True-Peak Multi-Stem Bus Limiter AudioWorklet Kernel (`stembuslim`).
 */
export class StemBusLimiterKernel {
  static id = "stembuslim";
  static name = "Stem Bus True-Peak Limiter";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.bypass = false;
    this.meter = { grDb: 0 };
    this.p = { ...STEMBUSLIM_DEFAULTS };
    this._envL = 1.0;
    this._envR = 1.0;
    this._histL = [0, 0, 0];
    this._histR = [0, 0, 0];
    this._relCoeff = Math.exp(-1 / (0.08 * sampleRate));
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.ceilingDb)) this.p.ceilingDb = clamp(patch.ceilingDb, -12, -0.1);
    if (Number.isFinite(patch.driveDb)) this.p.driveDb = clamp(patch.driveDb, -12, 18);
    if (Number.isFinite(patch.releaseMs)) this.p.releaseMs = clamp(patch.releaseMs, 10, 500);
    if (typeof patch.linkStereo === "boolean") this.p.linkStereo = patch.linkStereo;
    this.p.bypass = this.bypass;
    this._relCoeff = Math.exp(-1 / ((this.p.releaseMs * 0.001) * this.sampleRate));
  }

  setBypass(b) { this.bypass = Boolean(b); this.p.bypass = this.bypass; }
  snapBypass() {}
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() {
    this._envL = 1.0; this._envR = 1.0;
    this._histL = [0, 0, 0]; this._histR = [0, 0, 0];
    this.meter.grDb = 0;
  }

  _truePeakSample(x, hist) {
    const y0 = hist[0], y1 = hist[1], y2 = hist[2], y3 = x;
    hist[0] = y1; hist[1] = y2; hist[2] = y3;
    let pk = Math.abs(x);
    for (let s = 1; s <= 3; s++) {
      const t = s * 0.25, t2 = t * t, t3 = t2 * t;
      const v = 0.5 * ((2 * y1) + (-y0 + y2) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 + (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
      const a = Math.abs(v);
      if (a > pk) pk = a;
    }
    return pk;
  }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    const isStereo = channels.length >= 2;
    const L = channels[0];
    const R = isStereo ? channels[1] : null;
    const ceil = dbToLin(this.p.ceilingDb);
    const drive = dbToLin(this.p.driveDb);
    const rel = this._relCoeff;
    let minGain = 1.0;

    for (let i = 0; i < n; i++) {
      const xL = (Number.isFinite(L[i]) ? clamp(L[i], -4, 4) : 0) * drive;
      const xR = isStereo ? (Number.isFinite(R[i]) ? clamp(R[i], -4, 4) : 0) * drive : xL;

      const tpL = this._truePeakSample(xL, this._histL);
      const tpR = isStereo ? this._truePeakSample(xR, this._histR) : tpL;

      if (this.p.linkStereo) {
        const tp = Math.max(tpL, tpR);
        const target = tp > ceil ? ceil / tp : 1.0;
        this._envL = target < this._envL ? target : (rel * this._envL + (1 - rel) * target);
        this._envR = this._envL;
      } else {
        const tL = tpL > ceil ? ceil / tpL : 1.0;
        const tR = tpR > ceil ? ceil / tpR : 1.0;
        this._envL = tL < this._envL ? tL : (rel * this._envL + (1 - rel) * tL);
        this._envR = tR < this._envR ? tR : (rel * this._envR + (1 - rel) * tR);
      }

      const gL = this._envL, gR = this._envR;
      if (gL < minGain) minGain = gL;
      if (gR < minGain) minGain = gR;

      const oL = clamp(xL * gL, -ceil, ceil);
      L[i] = Math.abs(oL) < 1e-12 ? 0 : oL;
      if (isStereo) {
        const oR = clamp(xR * gR, -ceil, ceil);
        R[i] = Math.abs(oR) < 1e-12 ? 0 : oR;
      }
    }
    this.meter.grDb = Number(linToDb(minGain).toFixed(2));
  }
}
