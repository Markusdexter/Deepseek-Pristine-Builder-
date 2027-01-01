/**
 * AetherMix Pro v1.9 Milestone 5 (V19-5) — Guiding-Doc DSP Additions (godmode-master-compendium.md §2.2)
 *   - ChebyshevShaperKernel ('chebyshaper'): weighted Chebyshev T1..T5 harmonic synthesis with exact ADAA1 antiderivatives & DC blocker
 *   - HilbertWidenerKernel ('hilbertwide'): 4th-order all-pass Hilbert quadrature mono-safe stereo widener (zero mono cancellation)
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/** Exact Chebyshev polynomial of the first kind T_k(x) for k in 1..5. */
export function chebyshevT(k, x) {
  if (k === 1) return x;
  if (k === 2) return 2 * x * x - 1;
  if (k === 3) return 4 * x * x * x - 3 * x;
  if (k === 4) { const x2 = x * x; return 8 * x2 * x2 - 8 * x2 + 1; }
  if (k === 5) { const x2 = x * x; return x * (16 * x2 * x2 - 20 * x2 + 5); }
  return x;
}

/** Exact closed-form first antiderivative F_k(x) = integral T_k(x) dx for ADAA1 anti-aliasing. */
function chebyshevF1(k, x) {
  if (k === 1) return 0.5 * x * x;
  if (k === 2) return (2 / 3) * x * x * x - x;
  if (k === 3) { const x2 = x * x; return x2 * x2 - 1.5 * x2; }
  if (k === 4) { const x2 = x * x, x3 = x2 * x; return (8 / 5) * x3 * x2 - (8 / 3) * x3 + x; }
  if (k === 5) { const x2 = x * x, x4 = x2 * x2; return (8 / 3) * x4 * x2 - 5 * x4 + 2.5 * x2; }
  return 0.5 * x * x;
}

export const CHEBYSHAPER_DEFAULTS = Object.freeze({
  drive: 1.0,
  h2: 0.2,
  h3: 0.15,
  h4: 0.0,
  h5: 0.0,
  mix: 1.0,
  outputDb: 0.0,
  bypass: false,
});

export class ChebyshevShaperKernel {
  static id = "chebyshaper";
  static name = "Chebyshev Harmonic Shaper";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this.bypass = false;
    this.p = { ...CHEBYSHAPER_DEFAULTS };
    this._xPrev = new Float64Array(2);
    this._dcX = new Float64Array(2);
    this._dcY = new Float64Array(2);
    this._dcR = 1 - (2 * Math.PI * 15) / Math.max(8000, sampleRate);
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.drive)) this.p.drive = clamp(patch.drive, 0.2, 4.0);
    if (Number.isFinite(patch.h2)) this.p.h2 = clamp(patch.h2, -1.0, 1.0);
    if (Number.isFinite(patch.h3)) this.p.h3 = clamp(patch.h3, -1.0, 1.0);
    if (Number.isFinite(patch.h4)) this.p.h4 = clamp(patch.h4, -1.0, 1.0);
    if (Number.isFinite(patch.h5)) this.p.h5 = clamp(patch.h5, -1.0, 1.0);
    if (Number.isFinite(patch.mix)) this.p.mix = clamp(patch.mix, 0, 1);
    if (Number.isFinite(patch.outputDb)) this.p.outputDb = clamp(patch.outputDb, -18, 18);
    this.p.bypass = this.bypass;
  }

  setBypass(b) {
    this.bypass = Boolean(b);
    this.p.bypass = this.bypass;
  }

  snapBypass() {}

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    this._xPrev.fill(0);
    this._dcX.fill(0);
    this._dcY.fill(0);
  }

  _evalY(x) {
    const p = this.p;
    return x + p.h2 * (chebyshevT(2, x) + 1) + p.h3 * chebyshevT(3, x) + p.h4 * (chebyshevT(4, x) - 1) + p.h5 * chebyshevT(5, x);
  }

  _evalF1(x) {
    const p = this.p;
    return chebyshevF1(1, x) + p.h2 * (chebyshevF1(2, x) + x) + p.h3 * chebyshevF1(3, x) + p.h4 * (chebyshevF1(4, x) - x) + p.h5 * chebyshevF1(5, x);
  }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    const drive = this.p.drive;
    const mix = this.p.mix;
    const outGain = Math.pow(10, this.p.outputDb / 20);
    const dcR = this._dcR;
    const numCh = Math.min(2, channels.length);

    for (let c = 0; c < numCh; c++) {
      const ch = channels[c];
      let xPrev = this._xPrev[c];
      let dcX = this._dcX[c];
      let dcY = this._dcY[c];
      for (let i = 0; i < n; i++) {
        const dry = Number.isFinite(ch[i]) ? ch[i] : 0;
        const x = clamp(dry * drive, -1.5, 1.5);
        const dx = x - xPrev;
        const shaped = Math.abs(dx) > 1e-5
          ? (this._evalF1(x) - this._evalF1(xPrev)) / dx
          : this._evalY(0.5 * (x + xPrev));
        xPrev = x;

        // First-order DC blocker removes even-order Chebyshev DC offset
        const yDc = shaped - dcX + dcR * dcY;
        dcX = shaped;
        dcY = Math.abs(yDc) < 1e-20 ? 0 : yDc;

        const wet = clamp(yDc / drive, -4.0, 4.0);
        ch[i] = (dry * (1 - mix) + wet * mix) * outGain;
      }
      this._xPrev[c] = xPrev;
      this._dcX[c] = dcX;
      this._dcY[c] = dcY;
    }
  }
}

// ---------------------------------------------------------------------------
// Hilbert Transform Mono-Safe Stereo Widener (Olli Niemitalo 2x4th-order APF)
// ---------------------------------------------------------------------------
const HILBERT_A = [0.6923878, 0.9360654322959, 0.9882295226860, 0.9987488452737];
const HILBERT_B = [0.4021921162426, 0.8561710882420, 0.9722909545651, 0.9952884791278];

export const HILBERTWIDE_DEFAULTS = Object.freeze({
  width: 0.4,
  sideGain: 1.0,
  monoFreqHz: 120,
  mix: 1.0,
  bypass: false,
});

export class HilbertWidenerKernel {
  static id = "hilbertwide";
  static name = "Hilbert Mono-Safe Widener";

  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this.bypass = false;
    this.p = { ...HILBERTWIDE_DEFAULTS };
    this._aX1 = new Float64Array(4);
    this._aX2 = new Float64Array(4);
    this._aY1 = new Float64Array(4);
    this._aY2 = new Float64Array(4);
    this._bX1 = new Float64Array(4);
    this._bX2 = new Float64Array(4);
    this._bY1 = new Float64Array(4);
    this._bY2 = new Float64Array(4);
    this._bDelay = 0;
    this._hpfX = 0;
    this._hpfY = 0;
    this._hpfA = 0;
    this.setParams(params);
  }

  setParams(patch = {}) {
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    if (Number.isFinite(patch.width)) this.p.width = clamp(patch.width, 0, 1.5);
    if (Number.isFinite(patch.sideGain)) this.p.sideGain = clamp(patch.sideGain, 0, 2.0);
    if (Number.isFinite(patch.monoFreqHz)) this.p.monoFreqHz = clamp(patch.monoFreqHz, 20, 400);
    if (Number.isFinite(patch.mix)) this.p.mix = clamp(patch.mix, 0, 1);
    this.p.bypass = this.bypass;
    const rc = 1 / (2 * Math.PI * this.p.monoFreqHz);
    const dt = 1 / Math.max(8000, this.sampleRate);
    this._hpfA = rc / (rc + dt);
  }

  setBypass(b) {
    this.bypass = Boolean(b);
    this.p.bypass = this.bypass;
  }

  snapBypass() {}

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    this._aX1.fill(0); this._aX2.fill(0); this._aY1.fill(0); this._aY2.fill(0);
    this._bX1.fill(0); this._bX2.fill(0); this._bY1.fill(0); this._bY2.fill(0);
    this._bDelay = 0;
    this._hpfX = 0;
    this._hpfY = 0;
  }

  process(channels, n) {
    if (this.bypass || !channels || !channels.length) return;
    if (channels.length < 2) {
      const ch = channels[0];
      for (let i = 0; i < n; i++) ch[i] = Number.isFinite(ch[i]) ? clamp(ch[i], -4.0, 4.0) : 0;
      return;
    }
    const L = channels[0];
    const R = channels[1];
    const width = this.p.width;
    const sideGain = this.p.sideGain;
    const mix = this.p.mix;
    const hpfA = this._hpfA;

    for (let i = 0; i < n; i++) {
      const dryL = Number.isFinite(L[i]) ? L[i] : 0;
      const dryR = Number.isFinite(R[i]) ? R[i] : 0;
      const mid = 0.5 * (dryL + dryR);
      const origSide = 0.5 * (dryL - dryR);

      // Branch A (0-deg reference all-pass chain)
      let xA = mid;
      for (let s = 0; s < 4; s++) {
        const coeff = HILBERT_A[s];
        const yA = coeff * (xA + this._aY2[s]) - this._aX2[s];
        this._aX2[s] = this._aX1[s];
        this._aX1[s] = xA;
        this._aY2[s] = this._aY1[s];
        this._aY1[s] = Math.abs(yA) < 1e-20 ? 0 : yA;
        xA = yA;
      }

      // Branch B (90-deg quadrature all-pass chain + 1-sample delay)
      let xB = mid;
      for (let s = 0; s < 4; s++) {
        const coeff = HILBERT_B[s];
        const yB = coeff * (xB + this._bY2[s]) - this._bX2[s];
        this._bX2[s] = this._bX1[s];
        this._bX1[s] = xB;
        this._bY2[s] = this._bY1[s];
        this._bY1[s] = Math.abs(yB) < 1e-20 ? 0 : yB;
        xB = yB;
      }
      const quadRaw = this._bDelay;
      this._bDelay = xB;

      // High-pass the generated Hilbert side signal so sub-bass stays mono
      const quadHp = hpfA * (this._hpfY + quadRaw - this._hpfX);
      this._hpfX = quadRaw;
      this._hpfY = Math.abs(quadHp) < 1e-20 ? 0 : quadHp;

      const outSide = origSide * sideGain + quadHp * width;
      const wetL = clamp(xA + outSide, -4.0, 4.0);
      const wetR = clamp(xA - outSide, -4.0, 4.0);
      const outL = dryL * (1 - mix) + wetL * mix;
      const outR = dryR * (1 - mix) + wetR * mix;
      L[i] = Number.isFinite(outL) ? clamp(outL, -4.0, 4.0) : 0;
      R[i] = Number.isFinite(outR) ? clamp(outR, -4.0, 4.0) : 0;
    }
  }
}
