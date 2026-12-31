/**
 * AetherMix Pro v1.8 Milestone 3 (V18-3) — Binaural HRTF / Bauer Crossfeed Headphone Monitoring Kernel.
 *
 * Citations:
 *   - Bauer, B. B. (1961), "Stereophonic Earphones and Binaural Loudspeakers", JAES 9(2), pp. 148-151.
 *   - Linkwitz, S. (1971), "Improved Headphone Listening: Build a Passive Crossfeed Network".
 *   - Woodworth, R. S. (1938), spherical-head Interaural Time Difference (ITD) model.
 *
 * Real-time-safe: pre-allocated 64-sample fractional ITD delay lines, zero allocations in process().
 */

export const CROSSFEED_PRESETS = Object.freeze({
  bauer: { cutoffHz: 700, feedDb: -4.5, itdUs: 260 },
  cmoy: { cutoffHz: 700, feedDb: -6.0, itdUs: 220 },
  janmeier: { cutoffHz: 650, feedDb: -9.5, itdUs: 300 },
  studio_nearfield: { cutoffHz: 850, feedDb: -3.5, itdUs: 280 },
});

export const CROSSFEED_DEFAULTS = Object.freeze({
  preset: "bauer",
  cutoffHz: 700,
  feedDb: -4.5,
  itdUs: 260,
  mix: 1.0,
});

const DELAY_SIZE = 64;
const DELAY_MASK = DELAY_SIZE - 1;

export class BinauralCrossfeedKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...CROSSFEED_DEFAULTS };
    this.bypass = false;
    this.latencySamples = 0;
    this.meter = { grDb: 0, latencySamples: 0 };

    // Fractional Woodworth ITD delay lines (L->R and R->L)
    this._dlL = new Float64Array(DELAY_SIZE);
    this._dlR = new Float64Array(DELAY_SIZE);
    this._wr = 0;
    // 1st-order head-shadow low-pass filter states
    this._lpL = 0;
    this._lpR = 0;

    this._alpha = 0.08;
    this._feedGain = 0.6;
    this._directGain = 0.85;
    this._delaySamples = 12.5;
    this._updateCoeffs();
  }

  _updateCoeffs() {
    const fc = Math.max(200, Math.min(3000, this.params.cutoffHz));
    const dt = 1 / this.sampleRate;
    const rc = 1 / (2 * Math.PI * fc);
    this._alpha = dt / (rc + dt);

    const gFeed = Math.pow(10, this.params.feedDb / 20);
    // M/S-invariant Bauer-Linkwitz-Woodworth crossfeed: mono M is 0.00 dB comb-free,
    // contralateral R receives 0.5 * k * LP(ITD(L)) with >20 dB HF head-shadow rolloff.
    this._feedGain = Math.min(0.95, gFeed);
    this._delaySamples = Math.max(0, Math.min(DELAY_SIZE - 4, (this.params.itdUs * 1e-6) * this.sampleRate));
  }

  getParams() {
    return { ...this.params };
  }

  setParams(next = {}) {
    if (!next) return;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (next.preset && CROSSFEED_PRESETS[next.preset] && next.preset !== this.params.preset) {
      this.params.preset = next.preset;
      const pre = CROSSFEED_PRESETS[next.preset];
      this.params.cutoffHz = pre.cutoffHz;
      this.params.feedDb = pre.feedDb;
      this.params.itdUs = pre.itdUs;
    }
    if (next.cutoffHz !== undefined && Number.isFinite(Number(next.cutoffHz))) {
      this.params.cutoffHz = clamp(Number(next.cutoffHz), 200, 3000);
    }
    if (next.feedDb !== undefined && Number.isFinite(Number(next.feedDb))) {
      this.params.feedDb = clamp(Number(next.feedDb), -18, 0);
    }
    if (next.itdUs !== undefined && Number.isFinite(Number(next.itdUs))) {
      this.params.itdUs = clamp(Number(next.itdUs), 0, 600);
    }
    if (next.mix !== undefined && Number.isFinite(Number(next.mix))) {
      this.params.mix = clamp(Number(next.mix), 0, 1);
    }
    this._updateCoeffs();
  }

  setBypass(b) {
    this.bypass = Boolean(b);
  }

  snapBypass() {}

  reset() {
    this._dlL.fill(0);
    this._dlR.fill(0);
    this._wr = 0;
    this._lpL = 0;
    this._lpR = 0;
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

    const dlL = this._dlL, dlR = this._dlR;
    const alpha = this._alpha;
    const gDir = this._directGain;
    const gFeed = this._feedGain;
    const wet = this.params.mix;
    const dry = 1.0 - wet;
    const dInt = Math.floor(this._delaySamples);
    const dFrac = this._delaySamples - dInt;

    let wr = this._wr;
    let lpL = this._lpL;
    let lpR = this._lpR;

    for (let i = 0; i < count; i++) {
      const xL = Number.isFinite(inL[i]) ? inL[i] : 0;
      const xR = Number.isFinite(inR[i]) ? inR[i] : 0;

      // M/S-invariant head-shadow 1st-order LP + Woodworth ITD delay on Side channel
      const mid = 0.5 * (xL + xR);
      const side = 0.5 * (xL - xR);
      lpL += alpha * (side - lpL);
      if (Math.abs(lpL) < 1e-24) lpL = 0;
      dlL[wr] = lpL;

      if (this.bypass) {
        oL[i] = xL;
        oR[i] = xR;
        wr = (wr + 1) & DELAY_MASK;
        continue;
      }

      const i0 = (wr - dInt) & DELAY_MASK;
      const i1 = (wr - dInt - 1) & DELAY_MASK;
      const sideLpDel = dlL[i0] * (1 - dFrac) + dlL[i1] * dFrac;
      const sideOut = side - sideLpDel * gFeed;
      const yL = mid + sideOut;
      const yR = mid - sideOut;

      const outLv = yL * wet + xL * dry;
      const outRv = yR * wet + xR * dry;
      oL[i] = Math.abs(outLv) < 1e-24 ? 0 : outLv;
      oR[i] = Math.abs(outRv) < 1e-24 ? 0 : outRv;
      wr = (wr + 1) & DELAY_MASK;
    }

    this._wr = wr;
    this._lpL = lpL;
    this._lpR = lpR;
  }

  getMeter() {
    return { grDb: 0, latencySamples: 0 };
  }
}
