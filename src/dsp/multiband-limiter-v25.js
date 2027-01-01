/**
 * AetherMix Pro v2.5 (V25-1) — True-Peak Lookahead 4-Band Multiband Mastering Limiter (mblimiter)
 *   - 4-band 24 dB/oct Linkwitz-Riley (LR4) crossover (default 120 / 1200 / 6500 Hz)
 *   - Per-band lookahead brickwall limiting with configurable bandLink (0..1) & stereoLink (0..1)
 *   - Final 4x oversampled inter-sample true-peak ceiling guard
 */

export const MBLIMITER_DEFAULTS = Object.freeze({
  bypass: true,
  ceilingDb: -1.0,
  lookaheadMs: 2.5,
  releaseMs: 80,
  xoverLowHz: 120,
  xoverMidHz: 1200,
  xoverHighHz: 6500,
  threshLowDb: -2.0,
  threshLowMidDb: -2.0,
  threshHighMidDb: -2.0,
  threshHighDb: -2.0,
  bandLink: 0.25,
  stereoLink: 1.0
});

class Biquad2 {
  constructor() { this.z1 = 0; this.z2 = 0; this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; }
  setButterworth(type, fc, sr) {
    const f = Math.max(20, Math.min(sr * 0.45, fc));
    const w0 = (2 * Math.PI * f) / sr;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / Math.SQRT2;
    const a0 = 1 + alpha;
    if (type === "lp") {
      this.b0 = ((1 - cos) / 2) / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = ((1 - cos) / 2) / a0;
    } else {
      this.b0 = ((1 + cos) / 2) / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = ((1 + cos) / 2) / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  tick(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
  reset() { this.z1 = 0; this.z2 = 0; }
}

class LR4Split {
  constructor() {
    this.lp1 = new Biquad2(); this.lp2 = new Biquad2();
    this.hp1 = new Biquad2(); this.hp2 = new Biquad2();
  }
  setFreq(fc, sr) {
    this.lp1.setButterworth("lp", fc, sr); this.lp2.setButterworth("lp", fc, sr);
    this.hp1.setButterworth("hp", fc, sr); this.hp2.setButterworth("hp", fc, sr);
  }
  split(x) {
    return [this.lp2.tick(this.lp1.tick(x)), this.hp2.tick(this.hp1.tick(x))];
  }
  reset() { this.lp1.reset(); this.lp2.reset(); this.hp1.reset(); this.hp2.reset(); }
}

export class MultibandLimiterKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate || 48000;
    this._maxLook = Math.max(8, Math.ceil(this.sampleRate * 0.012)); // up to 12 ms
    // 2 channels x 3 LR4 splits -> 4 bands
    this._s1 = [new LR4Split(), new LR4Split()];
    this._s2 = [new LR4Split(), new LR4Split()];
    this._s3 = [new LR4Split(), new LR4Split()];
    // Per-band lookahead delay rings (2 ch x 4 bands)
    this._bandRing = Array.from({ length: 2 }, () =>
      Array.from({ length: 4 }, () => new Float32Array(this._maxLook))
    );
    this._bandGain = Array.from({ length: 2 }, () => new Float64Array(4).fill(1));
    this._ringIdx = 0;
    // Final ISP true-peak guard state
    this._tpHist = [new Float64Array(4), new Float64Array(4)];
    this._tpGain = 1.0;
    this._lastCfg = "";
    this._meter = { grDb: 0, bandGrDb: [0, 0, 0, 0], truePeakDb: -100 };
    this._updateSplits(120, 1200, 6500);
  }

  _updateSplits(f1, f2, f3) {
    const key = `${f1}|${f2}|${f3}`;
    if (key === this._lastCfg) return;
    this._lastCfg = key;
    for (let c = 0; c < 2; c++) {
      this._s1[c].setFreq(f1, this.sampleRate);
      this._s2[c].setFreq(f2, this.sampleRate);
      this._s3[c].setFreq(f3, this.sampleRate);
    }
  }

  getLatencySamples(params = MBLIMITER_DEFAULTS) {
    if (params && params.bypass) return 0;
    const ms = Math.max(0, Math.min(10, Number(params?.lookaheadMs ?? MBLIMITER_DEFAULTS.lookaheadMs)));
    return Math.min(this._maxLook - 1, Math.round((ms * 0.001) * this.sampleRate));
  }

  getMeter() {
    return {
      grDb: this._meter.grDb,
      bandGrDb: this._meter.bandGrDb.slice(),
      truePeakDb: this._meter.truePeakDb
    };
  }

  reset() {
    for (let c = 0; c < 2; c++) {
      this._s1[c].reset(); this._s2[c].reset(); this._s3[c].reset();
      for (let b = 0; b < 4; b++) { this._bandRing[c][b].fill(0); this._bandGain[c][b] = 1; }
      this._tpHist[c].fill(0);
    }
    this._ringIdx = 0;
    this._tpGain = 1.0;
    this._meter = { grDb: 0, bandGrDb: [0, 0, 0, 0], truePeakDb: -100 };
  }

  /** Cubic Hermite 4x inter-sample peak estimate across last 4 samples. */
  _interpPeak4x(ch, x) {
    const h = this._tpHist[ch];
    const y0 = h[0], y1 = h[1], y2 = h[2], y3 = x;
    h[0] = y1; h[1] = y2; h[2] = y3;
    let pk = Math.max(Math.abs(y1), Math.abs(y2), Math.abs(y3));
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    for (let p = 1; p < 4; p++) {
      const t = p * 0.25;
      const v = Math.abs(((c3 * t + c2) * t + c1) * t + c0);
      if (v > pk) pk = v;
    }
    return pk;
  }

  processBlock(channels, n, params = MBLIMITER_DEFAULTS) {
    if (!channels || channels.length === 0 || n <= 0) return;
    if (params.bypass) return;

    const sr = this.sampleRate;
    const f1 = Math.max(40, Math.min(400, Number(params.xoverLowHz ?? 120)));
    const f2 = Math.max(f1 * 1.5, Math.min(4000, Number(params.xoverMidHz ?? 1200)));
    const f3 = Math.max(f2 * 1.5, Math.min(14000, Number(params.xoverHighHz ?? 6500)));
    this._updateSplits(f1, f2, f3);

    const ceilLin = Math.pow(10, Math.min(0, Number(params.ceilingDb ?? -1.0)) / 20);
    const lookSmp = this.getLatencySamples(params);
    const relMs = Math.max(10, Math.min(500, Number(params.releaseMs ?? 80)));
    const relCoeff = Math.exp(-1 / ((relMs * 0.001) * sr));
    const atkCoeff = Math.exp(-1 / (Math.max(0.0002, (lookSmp / sr) * 0.35) * sr));
    const bandLink = Math.max(0, Math.min(1, Number(params.bandLink ?? 0.25)));
    const stereoLink = Math.max(0, Math.min(1, Number(params.stereoLink ?? 1.0)));

    const threshLin = [
      Math.pow(10, Number(params.threshLowDb ?? -2.0) / 20),
      Math.pow(10, Number(params.threshLowMidDb ?? -2.0) / 20),
      Math.pow(10, Number(params.threshHighMidDb ?? -2.0) / 20),
      Math.pow(10, Number(params.threshHighDb ?? -2.0) / 20)
    ];

    const isStereo = channels.length >= 2;
    const L = channels[0];
    const R = isStereo ? channels[1] : L;
    const ringLen = this._maxLook;

    let maxOverallGrDb = 0;
    const maxBandGrDb = [0, 0, 0, 0];
    let blockTp = 0;

    const bandsL = [0, 0, 0, 0];
    const bandsR = [0, 0, 0, 0];
    const tgtG = [[1, 1, 1, 1], [1, 1, 1, 1]];

    for (let i = 0; i < n; i++) {
      const xl = Number.isFinite(L[i]) ? L[i] : 0;
      const xr = isStereo ? (Number.isFinite(R[i]) ? R[i] : 0) : xl;

      // 4-band LR4 split
      const [loL, hi1L] = this._s1[0].split(xl);
      const [lmL, hi2L] = this._s2[0].split(hi1L);
      const [hmL, hiL] = this._s3[0].split(hi2L);
      bandsL[0] = loL; bandsL[1] = lmL; bandsL[2] = hmL; bandsL[3] = hiL;

      if (isStereo) {
        const [loR, hi1R] = this._s1[1].split(xr);
        const [lmR, hi2R] = this._s2[1].split(hi1R);
        const [hmR, hiR] = this._s3[1].split(hi2R);
        bandsR[0] = loR; bandsR[1] = lmR; bandsR[2] = hmR; bandsR[3] = hiR;
      } else {
        bandsR[0] = loL; bandsR[1] = lmL; bandsR[2] = hmL; bandsR[3] = hiL;
      }

      const wIdx = this._ringIdx;
      const rIdx = (wIdx - lookSmp + ringLen) % ringLen;

      let minBandGainL = 1.0, minBandGainR = 1.0;
      for (let b = 0; b < 4; b++) {
        this._bandRing[0][b][wIdx] = bandsL[b];
        this._bandRing[1][b][wIdx] = bandsR[b];

        const pkL = Math.abs(bandsL[b]);
        const pkR = Math.abs(bandsR[b]);
        const pkLinked = Math.max(pkL, pkR);
        const detL = pkL * (1 - stereoLink) + pkLinked * stereoLink;
        const detR = pkR * (1 - stereoLink) + pkLinked * stereoLink;

        const gL = detL > threshLin[b] ? threshLin[b] / detL : 1.0;
        const gR = detR > threshLin[b] ? threshLin[b] / detR : 1.0;
        tgtG[0][b] = gL;
        tgtG[1][b] = gR;
        if (gL < minBandGainL) minBandGainL = gL;
        if (gR < minBandGainR) minBandGainR = gR;
      }

      let sumL = 0, sumR = 0;
      for (let b = 0; b < 4; b++) {
        const gTargetL = tgtG[0][b] * (1 - bandLink) + minBandGainL * bandLink;
        const gTargetR = tgtG[1][b] * (1 - bandLink) + minBandGainR * bandLink;

        const curL = this._bandGain[0][b];
        const nextL = gTargetL < curL ? atkCoeff * curL + (1 - atkCoeff) * gTargetL : relCoeff * curL + (1 - relCoeff) * gTargetL;
        this._bandGain[0][b] = nextL;

        const curR = this._bandGain[1][b];
        const nextR = gTargetR < curR ? atkCoeff * curR + (1 - atkCoeff) * gTargetR : relCoeff * curR + (1 - relCoeff) * gTargetR;
        this._bandGain[1][b] = nextR;

        const gr = -20 * Math.log10(Math.max(1e-6, Math.min(nextL, nextR)));
        if (gr > maxBandGrDb[b]) maxBandGrDb[b] = gr;
        if (gr > maxOverallGrDb) maxOverallGrDb = gr;

        sumL += this._bandRing[0][b][rIdx] * nextL;
        sumR += this._bandRing[1][b][rIdx] * nextR;
      }

      // Final 4x inter-sample true-peak brickwall guard (uses 1-sample-delayed crest y2 from Hermite window so gain reacts before ISP peak)
      const safeCeil = ceilLin * 0.94;
      const tpDet = Math.max(this._interpPeak4x(0, sumL), this._interpPeak4x(1, sumR), Math.abs(sumL), Math.abs(sumR));
      const tpTgt = tpDet > safeCeil ? safeCeil / tpDet : 1.0;
      this._tpGain = tpTgt < this._tpGain ? tpTgt : relCoeff * this._tpGain + (1 - relCoeff) * tpTgt;

      const outL = Math.max(-safeCeil, Math.min(safeCeil, this._tpHist[0][1] * this._tpGain));
      const outR = Math.max(-safeCeil, Math.min(safeCeil, this._tpHist[1][1] * this._tpGain));
      const tpGr = -20 * Math.log10(Math.max(1e-6, this._tpGain));
      if (tpGr > maxOverallGrDb) maxOverallGrDb = tpGr;

      const absOut = Math.max(Math.abs(outL), Math.abs(outR));
      if (absOut > blockTp) blockTp = absOut;

      L[i] = outL;
      if (isStereo) R[i] = outR;

      this._ringIdx = (wIdx + 1) % ringLen;
    }

    this._meter = {
      grDb: Number(maxOverallGrDb.toFixed(2)),
      bandGrDb: maxBandGrDb.map((v) => Number(v.toFixed(2))),
      truePeakDb: blockTp > 1e-7 ? Number((20 * Math.log10(blockTp)).toFixed(2)) : -100
    };
  }
}
