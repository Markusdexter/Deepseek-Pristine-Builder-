/**
 * AetherMix Pro v1.8 Milestone 7 (V18-7) — Live AudioWorklet Sub-Harmonic Bass &
 * Psychoacoustic Low-End Enhancer (`subsynth`).
 *
 * Citations:
 *   - Larsen & Aarts (2004), "Audio Bandwidth Extension: Application of Psychoacoustics,
 *     Signal Processing and Loudspeaker Design", Wiley.
 *
 * DSP:
 *   1. Sums L+R to mono and extracts the bass fundamental via a 2nd-order Butterworth bandpass
 *      around `centerHz` (50–150 Hz).
 *   2. Synthesizes a phase-coherent -1 octave sub-harmonic via zero-crossing flip-flop modulation
 *      tracked by the band envelope, then smooths through a 2nd-order low-pass at `centerHz * 0.75`.
 *   3. Synthesizes psychoacoustic 2nd/3rd harmonics (full-wave rectifier + soft saturation +
 *      bandpass at `centerHz * 2`) for missing-fundamental bass translation on small speakers.
 *   4. Blends both mono-safely into L and R. Real-time-safe, zero allocations inside process().
 */

export const SUBSYNTH_DEFAULTS = Object.freeze({
  centerHz: 90,
  subAmount: 0.35,
  upperHarmAmount: 0.25,
  monoSub: true,
  mix: 1.0,
});

function makeBiquad() {
  return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0, z1: 0, z2: 0 };
}

function setBandpass(bq, fc, q, sr) {
  const w0 = (2 * Math.PI * Math.max(20, Math.min(sr * 0.45, fc))) / sr;
  const sinW = Math.sin(w0), cosW = Math.cos(w0);
  const alpha = sinW / (2 * Math.max(0.2, q));
  const a0 = 1 + alpha;
  bq.b0 = alpha / a0;
  bq.b1 = 0;
  bq.b2 = -alpha / a0;
  bq.a1 = (-2 * cosW) / a0;
  bq.a2 = (1 - alpha) / a0;
}

function setLowpass(bq, fc, q, sr) {
  const w0 = (2 * Math.PI * Math.max(20, Math.min(sr * 0.45, fc))) / sr;
  const sinW = Math.sin(w0), cosW = Math.cos(w0);
  const alpha = sinW / (2 * Math.max(0.2, q));
  const a0 = 1 + alpha;
  bq.b0 = ((1 - cosW) * 0.5) / a0;
  bq.b1 = (1 - cosW) / a0;
  bq.b2 = bq.b0;
  bq.a1 = (-2 * cosW) / a0;
  bq.a2 = (1 - alpha) / a0;
}

function stepBq(bq, x) {
  const y = bq.b0 * x + bq.z1;
  bq.z1 = bq.b1 * x - bq.a1 * y + bq.z2;
  bq.z2 = bq.b2 * x - bq.a2 * y;
  if (Math.abs(bq.z1) < 1e-7) bq.z1 = 0;
  if (Math.abs(bq.z2) < 1e-7) bq.z2 = 0;
  return Math.abs(y) < 1e-7 ? 0 : y;
}

export class SubHarmonicEnhancerKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...SUBSYNTH_DEFAULTS };
    this.bypass = false;
    this.latencySamples = 0;
    this.meter = { grDb: 0, latencySamples: 0 };

    this._bpFund = makeBiquad();
    this._lpSub = makeBiquad();
    this._bpHarm = makeBiquad();
    this._prevSign = 0;
    this._flip = 1;
    this._env = 0;
    this._envAtt = 0;
    this._envRel = 0;
    this._updateCoeffs();
  }

  _updateCoeffs() {
    const fc = this.params.centerHz;
    setBandpass(this._bpFund, fc, 1.4, this.sampleRate);
    setLowpass(this._lpSub, fc * 0.72, 0.707, this.sampleRate);
    setBandpass(this._bpHarm, fc * 2.0, 1.2, this.sampleRate);
    this._envAtt = 1 - Math.exp(-1 / (0.008 * this.sampleRate));
    this._envRel = 1 - Math.exp(-1 / (0.025 * this.sampleRate));
  }

  getParams() {
    return { ...this.params };
  }

  setParams(next = {}) {
    if (!next) return;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    if (next.centerHz !== undefined && Number.isFinite(Number(next.centerHz))) this.params.centerHz = clamp(Number(next.centerHz), 45, 160);
    if (next.subAmount !== undefined && Number.isFinite(Number(next.subAmount))) this.params.subAmount = clamp(Number(next.subAmount), 0, 1);
    if (next.upperHarmAmount !== undefined && Number.isFinite(Number(next.upperHarmAmount))) this.params.upperHarmAmount = clamp(Number(next.upperHarmAmount), 0, 1);
    if (next.monoSub !== undefined) this.params.monoSub = Boolean(next.monoSub);
    if (next.mix !== undefined && Number.isFinite(Number(next.mix))) this.params.mix = clamp(Number(next.mix), 0, 1);
    this._updateCoeffs();
  }

  setBypass(b) {
    this.bypass = Boolean(b);
  }

  snapBypass() {}

  reset() {
    for (const bq of [this._bpFund, this._lpSub, this._bpHarm]) { bq.z1 = 0; bq.z2 = 0; }
    this._prevSign = 0;
    this._flip = 1;
    this._env = 0;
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

    const subAmt = this.params.subAmount;
    const harmAmt = this.params.upperHarmAmount;
    const wet = this.params.mix;
    const att = this._envAtt;
    const rel = this._envRel;

    for (let i = 0; i < count; i++) {
      const xL = Number.isFinite(inL[i]) ? inL[i] : 0;
      const xR = Number.isFinite(inR[i]) ? inR[i] : 0;
      if (this.bypass) {
        oL[i] = xL === 0 ? 0 : xL;
        oR[i] = xR === 0 ? 0 : xR;
        continue;
      }

      const mono = 0.5 * (xL + xR);
      const fund = stepBq(this._bpFund, mono);

      // Envelope follower on fundamental band
      const absF = Math.abs(fund);
      this._env += (absF > this._env ? att : rel) * (absF - this._env);
      if (this._env < 1e-7) this._env = 0;

      // Positive-going zero-crossing frequency divider (-1 octave)
      const sign = fund >= 0 ? 1 : -1;
      if (this._prevSign < 0 && sign > 0) this._flip = -this._flip;
      this._prevSign = sign;

      const rawSub = this._flip * this._env * 1.4;
      const subClean = stepBq(this._lpSub, rawSub) * subAmt;

      // Psychoacoustic upper bass harmonics (full-wave rectifier -> 2f0, 4f0 -> bandpass at 2f0)
      const rect = Math.tanh(absF * 3.0);
      const harmClean = stepBq(this._bpHarm, rect) * harmAmt;

      const add = (subClean + harmClean) * wet;
      const yL = xL + add;
      const yR = xR + add;
      oL[i] = Math.abs(yL) < 1e-7 ? 0 : yL;
      oR[i] = Math.abs(yR) < 1e-7 ? 0 : yR;
    }
  }

  getMeter() {
    return { grDb: 0, latencySamples: 0 };
  }
}
