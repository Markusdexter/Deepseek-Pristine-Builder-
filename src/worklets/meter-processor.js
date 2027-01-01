/**
 * AetherMix Pro — Live BS.1770 Meter AudioWorkletProcessor
 *
 * Runs on the audio rendering thread and processes EVERY sample (unlike AnalyserNode
 * polling, which can skip or duplicate blocks):
 *   - ITU-R BS.1770-4 K-weighting (high shelf + RLB high-pass), coefficients derived for
 *     the actual context sampleRate
 *   - Momentary (400 ms) and short-term (3 s) loudness from 100 ms sub-blocks
 *   - Integrated loudness with absolute (-70 LUFS) and relative (-10 LU) gating over
 *     400 ms blocks with 75% overlap
 *   - 4x oversampled true peak and true-peak hold
 *
 * Messages to main thread (~20 Hz): { type: "meter", momentary, shortTerm, integrated, truePeak, peakHold, samplePeak }
 * Messages from main thread: { type: "reset" }
 */

function kWeightingCoefficients(fs) {
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a01 = 1 + K / Q + K * K;
  const stage1 = {
    b0: (Vh + (Vb * K) / Q + K * K) / a01,
    b1: (2 * (K * K - Vh)) / a01,
    b2: (Vh - (Vb * K) / Q + K * K) / a01,
    a1: (2 * (K * K - 1)) / a01,
    a2: (1 - K / Q + K * K) / a01
  };
  const f2 = 38.13547087602444;
  const Q2 = 0.5003270373238773;
  const K2 = Math.tan((Math.PI * f2) / fs);
  const a02 = 1 + K2 / Q2 + K2 * K2;
  const stage2 = {
    b0: 1 / a02,
    b1: -2 / a02,
    b2: 1 / a02,
    a1: (2 * (K2 * K2 - 1)) / a02,
    a2: (1 - K2 / Q2 + K2 * K2) / a02
  };
  return [stage1, stage2];
}

const TP_TAPS = 12;
function buildPolyphase() {
  const bank = [];
  for (let p = 0; p < 4; p++) {
    const phase = p / 4;
    const c = new Float32Array(TP_TAPS);
    let sum = 0;
    for (let k = 0; k < TP_TAPS; k++) {
      const x = k - TP_TAPS / 2 + 1 - phase;
      const sinc = Math.abs(x) < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const win = Math.abs(x) < TP_TAPS / 2 ? 0.54 + 0.46 * Math.cos((Math.PI * x) / (TP_TAPS / 2)) : 0.08;
      c[k] = sinc * win;
      sum += c[k];
    }
    for (let k = 0; k < TP_TAPS; k++) c[k] /= sum;
    bank.push(c);
  }
  return bank;
}

const toLufs = (e) => (e > 1e-10 ? -0.691 + 10 * Math.log10(e) : -Infinity);
const toDb = (x) => (x > 1e-7 ? 20 * Math.log10(x) : -Infinity);

class BS1770MeterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.coeffs = kWeightingCoefficients(sampleRate);
    // Filter states per channel per stage: [z1, z2]
    this.states = [
      [0, 0, 0, 0],
      [0, 0, 0, 0]
    ];
    this.subBlockLen = Math.round(sampleRate * 0.1);
    this.subSum = 0;
    this.subCount = 0;
    /** Ring of recent 100 ms sub-block energies. */
    this.subBlocks = [];
    /** 400 ms gating block energies (hop 100 ms). */
    this.gatingBlocks = [];
    /** 3.0 s short-term block energies for EBU Tech 3342 LRA. */
    this.stLraBlocks = [];
    this.poly = buildPolyphase();
    this.poly1 = this.poly[1];
    this.poly2 = this.poly[2];
    this.poly3 = this.poly[3];
    this.tpHist = [new Float32Array(TP_TAPS), new Float32Array(TP_TAPS)];
    this.tpPos = [0, 0];
    this.tpHist[0].fill(0);
    this.tpHist[1].fill(0);
    this.tpPos[0] = 0;
    this.tpPos[1] = 0;
    this.truePeak = 0;
    this.peakHold = 0;
    this.samplePeak = 0;
    this.reportCounter = 0;
    this.reportInterval = Math.round(sampleRate * 0.05);

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === "reset") this.reset();
    };
  }

  reset() {
    this.states = [[0, 0, 0, 0], [0, 0, 0, 0]];
    this.subSum = 0;
    this.subCount = 0;
    this.subBlocks = [];
    this.gatingBlocks = [];
    this.stLraBlocks = [];
    this.truePeak = 0;
    this.peakHold = 0;
    this.samplePeak = 0;
  }

  _biquad(x, c, st, off) {
    const y = c.b0 * x + st[off];
    st[off] = c.b1 * x - c.a1 * y + st[off + 1];
    st[off + 1] = c.b2 * x - c.a2 * y;
    return y;
  }

  _truePeak(ch, x) {
    const h = this.tpHist[ch];
    let pos = this.tpPos[ch];
    h[pos] = x;
    pos = pos + 1 === TP_TAPS ? 0 : pos + 1;
    this.tpPos[ch] = pos;
    let peak = x < 0 ? -x : x;
    const c1 = this.poly1, c2 = this.poly2, c3 = this.poly3;
    let a1 = 0, a2 = 0, a3 = 0;
    let idx = pos;
    for (let k = 0; k < TP_TAPS; k++) {
      const s = h[idx];
      a1 += s * c1[k];
      a2 += s * c2[k];
      a3 += s * c3[k];
      idx = idx + 1 === TP_TAPS ? 0 : idx + 1;
    }
    if (a1 < 0) a1 = -a1; if (a1 > peak) peak = a1;
    if (a2 < 0) a2 = -a2; if (a2 > peak) peak = a2;
    if (a3 < 0) a3 = -a3; if (a3 > peak) peak = a3;
    return peak;
  }

  _integrated() {
    const blocks = this.gatingBlocks;
    if (blocks.length === 0) return -Infinity;
    const absThr = Math.pow(10, (-70 + 0.691) / 10);
    let sum = 0;
    let n = 0;
    for (const e of blocks) if (e > absThr) { sum += e; n++; }
    if (n === 0) return -Infinity;
    const relThr = (sum / n) * 0.1;
    sum = 0; n = 0;
    for (const e of blocks) if (e > absThr && e >= relThr) { sum += e; n++; }
    return n ? toLufs(sum / n) : -Infinity;
  }

  _meanLast(count) {
    const n = Math.min(count, this.subBlocks.length);
    if (n === 0) return 0;
    let s = 0;
    for (let i = this.subBlocks.length - n; i < this.subBlocks.length; i++) s += this.subBlocks[i];
    return s / n;
  }


  _lra() {
    const blocks = this.stLraBlocks;
    if (blocks.length < 2) return 0;
    const absThresh = Math.pow(10, (-70 + 0.691) / 10);
    const aboveAbs = [];
    let sumAbs = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i] > absThresh) { aboveAbs.push(blocks[i]); sumAbs += blocks[i]; }
    }
    if (aboveAbs.length < 2) return 0;
    const relThresh = (sumAbs / aboveAbs.length) * Math.pow(10, -20 / 10);
    const vals = [];
    for (let i = 0; i < aboveAbs.length; i++) {
      if (aboveAbs[i] >= relThresh) vals.push(-0.691 + 10 * Math.log10(aboveAbs[i]));
    }
    if (vals.length < 2) return 0;
    vals.sort((a, b) => a - b);
    const pct = (p) => {
      const idx = p * (vals.length - 1);
      const lo = Math.floor(idx);
      const hi = Math.min(vals.length - 1, Math.ceil(idx));
      return vals[lo] + (vals[hi] - vals[lo]) * (idx - lo);
    };
    return Math.max(0, pct(0.95) - pct(0.10));
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const L = input[0];
    const R = input.length > 1 ? input[1] : input[0];
    const stereo = input.length > 1;
    const frames = L.length;
    const [c1, c2] = this.coeffs;

    for (let i = 0; i < frames; i++) {
      const xl = L[i];
      const xr = stereo ? R[i] : 0;
      const kl = this._biquad(this._biquad(xl, c1, this.states[0], 0), c2, this.states[0], 2);
      let energy = kl * kl;
      if (stereo) {
        const kr = this._biquad(this._biquad(xr, c1, this.states[1], 0), c2, this.states[1], 2);
        energy += kr * kr;
      }
      this.subSum += energy;
      this.subCount++;

      const sp = Math.max(Math.abs(xl), Math.abs(xr));
      if (sp > this.samplePeak) this.samplePeak = sp;
      let tp = this._truePeak(0, xl);
      if (stereo) tp = Math.max(tp, this._truePeak(1, xr));
      if (tp > this.truePeak) this.truePeak = tp;
      if (tp > this.peakHold) this.peakHold = tp;

      if (this.subCount >= this.subBlockLen) {
        this.subBlocks.push(this.subSum / this.subCount);
        if (this.subBlocks.length > 30) this.subBlocks.shift();
        if (this.subBlocks.length >= 4) {
          let s = 0;
          for (let k = this.subBlocks.length - 4; k < this.subBlocks.length; k++) s += this.subBlocks[k];
          this.gatingBlocks.push(s / 4);
          if (this.gatingBlocks.length > 36000) this.gatingBlocks.shift(); // ~1 hour
        }
        if (this.subBlocks.length >= 30) {
          this.stLraBlocks.push(this._meanLast(30));
          if (this.stLraBlocks.length > 36000) this.stLraBlocks.shift();
        }
        this.subSum = 0;
        this.subCount = 0;
      }

      if (++this.reportCounter >= this.reportInterval) {
        this.reportCounter = 0;
        this.port.postMessage({
          type: "meter",
          momentary: toLufs(this._meanLast(4)),
          shortTerm: toLufs(this._meanLast(30)),
          integrated: this._integrated(),
          lra: this._lra(),
          truePeak: toDb(this.truePeak),
          peakHold: toDb(this.peakHold),
          samplePeak: toDb(this.samplePeak)
        });
        this.truePeak = 0;
        this.samplePeak = 0;
      }
    }
    return true;
  }
}

registerProcessor("aethermix-bs1770-meter", BS1770MeterProcessor);
