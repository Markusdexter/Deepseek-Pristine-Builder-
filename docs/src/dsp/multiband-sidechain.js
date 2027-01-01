/**
 * AetherMix Pro v1.4 — 3-Band LR4 Multiband Compressor with Selectable Sidechain Source
 *
 * Implements:
 *   - Pristine Rule 6.2 / Algo #72: Linkwitz-Riley 4th-order (LR4) 3-band crossover
 *     (default 150 Hz & 3000 Hz, flat magnitude sum within ±0.1 dB).
 *   - Pristine Rule 6.3 / Algo #73: Per-band selectable sidechain source:
 *       * "BAND" — this band's own signal
 *       * "WIDE" — full wideband mix signal
 *       * "EXT"  — external sidechain key buffer (e.g. kick ducking bass)
 *   - Pristine Rule 3.1 / Algo #24: Exact exponential τ attack/release coefficients.
 *   - Pristine Rule 3.5 / Algo #25: Continuous soft-knee gain computer.
 *   - Algo #94: Per-band upward compression mode (lifts below-threshold material without crushing peaks).
 *   - Algo #100: Sample-identical bypass null-test identity.
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { Biquad, clamp, dbToGain, flushDenormal, gainToDb, LR4Crossover } from "./kernels.js";

export const SIDECHAIN_SOURCES = Object.freeze({
  BAND: "BAND",
  WIDE: "WIDE",
  EXT: "EXT",
});

export const DEFAULT_BAND_CONFIG = Object.freeze({
  thresholdDb: -18,
  ratio: 2.5,
  kneeDb: 6,
  attackMs: 10,
  releaseMs: 100,
  makeupDb: 0,
  sidechainSource: SIDECHAIN_SOURCES.BAND,
  sidechainHpfHz: 0, // optional per-band detector HPF (Rule 3.2)
  mode: "downward",  // "downward" | "upward" (Algo #94)
  maxUpwardBoostDb: 12,
  bypass: false,
  solo: false,
});

export const MULTIBAND_DEFAULTS = Object.freeze({
  bypass: false,
  lowCrossoverHz: 150,
  highCrossoverHz: 3000,
  mix: 1.0,
  phaseComp: true,
  bands: [
    { ...DEFAULT_BAND_CONFIG, thresholdDb: -16, ratio: 2.5, attackMs: 15, releaseMs: 120 },
    { ...DEFAULT_BAND_CONFIG, thresholdDb: -18, ratio: 2.0, attackMs: 10, releaseMs: 90 },
    { ...DEFAULT_BAND_CONFIG, thresholdDb: -20, ratio: 2.5, attackMs: 5, releaseMs: 60 },
  ],
});

/**
 * Continuous soft-knee gain computer (Rule 3.5 / Algo #25 & #94).
 * Returns gain change in dB (<= 0 for downward, >= 0 for upward).
 */
export function computeBandGainDb(levelDb, thresholdDb, ratio, kneeDb, mode = "downward", maxUpwardBoostDb = 12) {
  const r = Math.max(1, ratio);
  const w = Math.max(0, kneeDb);
  const halfW = w * 0.5;

  if (mode === "upward") {
    // Upward compression: raise signals below threshold toward threshold
    if (levelDb <= -90) return 0; // silence floor guard (don't amplify pure silence)
    const under = thresholdDb - levelDb;
    let boostDb = 0;
    if (w > 0 && Math.abs(under) <= halfW) {
      const x = under + halfW;
      boostDb = ((1 - 1 / r) * x * x) / (2 * w);
    } else if (under > halfW) {
      boostDb = under * (1 - 1 / r);
    }
    return clamp(boostDb, 0, Math.max(0, maxUpwardBoostDb));
  }

  // Standard downward compression
  const over = levelDb - thresholdDb;
  if (w > 0 && Math.abs(over) <= halfW) {
    const x = over + halfW;
    return -((1 - 1 / r) * x * x) / (2 * w);
  }
  if (over > halfW) {
    return -over * (1 - 1 / r);
  }
  return 0;
}

/**
 * 3-Band LR4 Multiband Compressor Kernel with selectable WIDE / BAND / EXT sidechain.
 */
export class MultibandSidechainKernel {
  /** @param {number} [sampleRate=48000] */
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.bypass = false;
    this.lowCrossoverHz = MULTIBAND_DEFAULTS.lowCrossoverHz;
    this.highCrossoverHz = MULTIBAND_DEFAULTS.highCrossoverHz;
    this.mix = MULTIBAND_DEFAULTS.mix;
    this.phaseComp = MULTIBAND_DEFAULTS.phaseComp;

    // Stereo LR4 crossover pairs (Low / (Mid+High), then Mid / High)
    this.xoLowL = new LR4Crossover(sampleRate, this.lowCrossoverHz);
    this.xoLowR = new LR4Crossover(sampleRate, this.lowCrossoverHz);
    this.xoHighL = new LR4Crossover(sampleRate, this.highCrossoverHz);
    this.xoHighR = new LR4Crossover(sampleRate, this.highCrossoverHz);

    // Phase-matching allpass on Low band at highCrossoverHz so Low + Mid + High sum flat (Algo #57)
    this.apLowL = new Biquad(sampleRate);
    this.apLowR = new Biquad(sampleRate);
    // Cascaded 2nd-order Butterworth allpass on dry parallel path (lowCrossoverHz + highCrossoverHz)
    // matches total 3-band LR4 phase so parallel blending sums flat within +-0.1 dB (Algo #57)
    this.dryApLowL = new Biquad(sampleRate);
    this.dryApLowR = new Biquad(sampleRate);
    this.dryApHighL = new Biquad(sampleRate);
    this.dryApHighR = new Biquad(sampleRate);
    this._updateAllpass();

    this.bands = MULTIBAND_DEFAULTS.bands.map((b) => ({ ...b }));
    this.env = new Float64Array(3);
    this.lastGainDb = new Float64Array(3);
    this.attackCoeff = new Float64Array(3);
    this.releaseCoeff = new Float64Array(3);
    this.scHpf = [new Biquad(sampleRate), new Biquad(sampleRate), new Biquad(sampleRate)];
    this._updateCoeffs();
  }

  _updateAllpass() {
    // Cascade-equivalent 2nd-order allpass matching LR4 high-crossover phase response
    const fLow = clamp(this.lowCrossoverHz, 40, this.sampleRate * 0.45);
    const fHigh = clamp(this.highCrossoverHz, 200, this.sampleRate * 0.45);
    this.apLowL.set("allpass", fHigh, Math.SQRT1_2);
    this.apLowR.set("allpass", fHigh, Math.SQRT1_2);
    this.dryApLowL.set("allpass", fLow, Math.SQRT1_2);
    this.dryApLowR.set("allpass", fLow, Math.SQRT1_2);
    this.dryApHighL.set("allpass", fHigh, Math.SQRT1_2);
    this.dryApHighR.set("allpass", fHigh, Math.SQRT1_2);
  }

  _updateCoeffs() {
    const sr = this.sampleRate;
    for (let b = 0; b < 3; b++) {
      const cfg = this.bands[b];
      const tauA = Math.max(0.0002, (cfg.attackMs ?? 10) / 1000);
      const tauR = Math.max(0.005, (cfg.releaseMs ?? 100) / 1000);
      this.attackCoeff[b] = Math.exp(-1 / (tauA * sr));
      this.releaseCoeff[b] = Math.exp(-1 / (tauR * sr));
      if ((cfg.sidechainHpfHz ?? 0) > 5) {
        this.scHpf[b].set("highpass", clamp(cfg.sidechainHpfHz, 10, sr * 0.45), Math.SQRT1_2);
      }
    }
  }

  /** @param {object} patch */
  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (typeof patch.mix === "number" && Number.isFinite(patch.mix)) this.mix = clamp(patch.mix, 0, 1);
    if (typeof patch.phaseComp === "boolean") this.phaseComp = patch.phaseComp;
    let xoChanged = false;
    if (typeof patch.lowCrossoverHz === "number") {
      this.lowCrossoverHz = clamp(patch.lowCrossoverHz, 40, 1200);
      this.xoLowL.setFrequency(this.lowCrossoverHz);
      this.xoLowR.setFrequency(this.lowCrossoverHz);
      xoChanged = true;
    }
    if (typeof patch.highCrossoverHz === "number") {
      this.highCrossoverHz = clamp(patch.highCrossoverHz, Math.max(this.lowCrossoverHz * 1.5, 400), 12000);
      this.xoHighL.setFrequency(this.highCrossoverHz);
      this.xoHighR.setFrequency(this.highCrossoverHz);
      xoChanged = true;
    }
    if (xoChanged) this._updateAllpass();

    if (Array.isArray(patch.bands)) {
      for (let b = 0; b < 3; b++) {
        if (patch.bands[b]) {
          this.bands[b] = { ...this.bands[b], ...patch.bands[b] };
        }
      }
    }
    this._updateCoeffs();
  }

  reset() {
    this.xoLowL.reset(); this.xoLowR.reset();
    this.xoHighL.reset(); this.xoHighR.reset();
    this.apLowL.reset(); this.apLowR.reset();
    this.dryApLowL.reset(); this.dryApLowR.reset();
    this.dryApHighL.reset(); this.dryApHighR.reset();
    for (let b = 0; b < 3; b++) {
      this.env[b] = 0;
      this.lastGainDb[b] = 0;
      this.scHpf[b].reset();
    }
  }

  /** Returns [lowGrDb, midGrDb, highGrDb] from the most recent sample. */
  getBandGainReductionDb() {
    return [this.lastGainDb[0], this.lastGainDb[1], this.lastGainDb[2]];
  }

  /**
   * Process stereo block in-place.
   * @param {Float32Array[]} channels [L, R]
   * @param {number} [blockSize]
   * @param {Float32Array[]|null} [extSidechain=null] Optional external key [extL, extR] for EXT mode
   */
  process(channels, blockSize = channels[0].length, extSidechain = null) {
    if (this.bypass) return;

    const L = channels[0];
    const R = channels[1] || channels[0];
    const extL = extSidechain ? extSidechain[0] : null;
    const extR = extSidechain ? (extSidechain[1] || extSidechain[0]) : null;
    const anySolo = this.bands[0].solo || this.bands[1].solo || this.bands[2].solo;

    for (let i = 0; i < blockSize; i++) {
      const xL = L[i];
      const xR = R[i];
      const wideMono = 0.5 * (xL + xR);
      const extMono = extL ? 0.5 * (extL[i] + extR[i]) : wideMono;

      // 3-band LR4 split
      const rawLowL = this.xoLowL.lp2.process(this.xoLowL.lp1.process(xL));
      const rawLowR = this.xoLowR.lp2.process(this.xoLowR.lp1.process(xR));
      const lowL = this.apLowL.process(rawLowL);
      const lowR = this.apLowR.process(rawLowR);

      const restL = this.xoLowL.hp2.process(this.xoLowL.hp1.process(xL));
      const restR = this.xoLowR.hp2.process(this.xoLowR.hp1.process(xR));

      const midL = this.xoHighL.lp2.process(this.xoHighL.lp1.process(restL));
      const midR = this.xoHighR.lp2.process(this.xoHighR.lp1.process(restR));
      const highL = this.xoHighL.hp2.process(this.xoHighL.hp1.process(restL));
      const highR = this.xoHighR.hp2.process(this.xoHighR.hp1.process(restR));

      const bandL = [lowL, midL, highL];
      const bandR = [lowR, midR, highR];

      let sumL = 0;
      let sumR = 0;

      for (let b = 0; b < 3; b++) {
        const cfg = this.bands[b];
        if (anySolo && !cfg.solo) continue;

        if (cfg.bypass) {
          sumL += bandL[b];
          sumR += bandR[b];
          this.lastGainDb[b] = 0;
          continue;
        }

        // Select sidechain detector source (Rule 6.3 / Algo #73)
        let detIn;
        const src = cfg.sidechainSource || SIDECHAIN_SOURCES.BAND;
        if (src === SIDECHAIN_SOURCES.WIDE) {
          detIn = wideMono;
        } else if (src === SIDECHAIN_SOURCES.EXT && extL) {
          detIn = extMono;
        } else {
          detIn = 0.5 * (bandL[b] + bandR[b]);
        }

        if ((cfg.sidechainHpfHz ?? 0) > 5) {
          detIn = this.scHpf[b].process(detIn);
        }

        const absIn = Math.abs(detIn);
        const prevEnv = this.env[b];
        const coeff = absIn > prevEnv ? this.attackCoeff[b] : this.releaseCoeff[b];
        const nextEnv = flushDenormal(coeff * prevEnv + (1 - coeff) * absIn);
        this.env[b] = nextEnv;

        const levelDb = gainToDb(nextEnv);
        const gainDb = computeBandGainDb(
          levelDb,
          cfg.thresholdDb ?? -18,
          cfg.ratio ?? 2.5,
          cfg.kneeDb ?? 6,
          cfg.mode ?? "downward",
          cfg.maxUpwardBoostDb ?? 12
        );
        this.lastGainDb[b] = gainDb;

        const linGain = dbToGain(gainDb + (cfg.makeupDb ?? 0));
        sumL += bandL[b] * linGain;
        sumR += bandR[b] * linGain;
      }

      // Keep dry allpass filters warm for glitch-free parallel blending (Algo #57)
      const dryAlignedL = this.dryApHighL.process(this.dryApLowL.process(xL));
      const dryAlignedR = this.dryApHighR.process(this.dryApLowR.process(xR));
      if (this.mix < 1) {
        const wet = this.mix;
        const dry = 1 - wet;
        L[i] = dry * (this.phaseComp ? dryAlignedL : xL) + wet * sumL;
        if (channels[1]) R[i] = dry * (this.phaseComp ? dryAlignedR : xR) + wet * sumR;
      } else {
        L[i] = sumL;
        if (channels[1]) R[i] = sumR;
      }
    }
  }
}
