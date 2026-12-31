/**
 * Multi-Band Spectral Tilt — Item 31
 * Tilt gain in dB: G_dB(f) = a * log2(f / f_ref)
 * Positive a brightens; negative a darkens.
 * Implemented via high-shelf biquad (first-order slope approximation around f_ref).
 * HARD: first-order correction; apply before narrow resonance work.
 */
import { dbToLin } from './foundations.mjs';

function rbjHighShelf(f0, gainDb, sr) {
  if (f0 <= 0 || sr <= 0) throw new Error('invalid params');
  const A = Math.pow(10, gainDb / 40);
  const w0 = 2 * Math.PI * f0 / sr;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / 2 * Math.sqrt((A + 1/A) * (1/0.707 - 1) + 2); // S=1 approx, or standard
  // Simplified RBJ high-shelf (S=1)
  const alphaS = sinw0 / 2 * Math.sqrt((A + 1 / A) * (1 / 0.707 - 1) + 2);
  const b0 = A * ((A + 1) + (A - 1) * cosw0 + 2 * Math.sqrt(A) * alphaS);
  const b1 = -2 * A * ((A - 1) + (A + 1) * cosw0);
  const b2 = A * ((A + 1) + (A - 1) * cosw0 - 2 * Math.sqrt(A) * alphaS);
  const a0 = (A + 1) - (A - 1) * cosw0 + 2 * Math.sqrt(A) * alphaS;
  const a1 = 2 * ((A - 1) - (A + 1) * cosw0);
  const a2 = (A + 1) - (A - 1) * cosw0 - 2 * Math.sqrt(A) * alphaS;
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0
  };
}

export function createSpectralTilt(a = 0, fRef = 1000, sampleRate = 48000) {
  if (sampleRate <= 0) throw new Error('sampleRate must be > 0');
  const gainDb = a; // slope parameter; shelf gain approximates a dB at higher octave
  const coeffs = rbjHighShelf(fRef, gainDb, sampleRate);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const { b0, b1, b2, a1, a2 } = coeffs;

  return {
    process(x) {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      return y;
    },
    processBuffer(input) {
      const out = new Float64Array(input.length);
      for (let i = 0; i < input.length; i++) out[i] = this.process(input[i]);
      return out;
    },
    expectedGainDb(f) {
      if (f <= 0) return 0;
      return a * Math.log2(f / fRef);
    },
    expectedGainLin(f) {
      return Math.pow(10, this.expectedGainDb(f) / 20);
    },
    reset() {
      x1 = x2 = y1 = y2 = 0;
    },
    getA() { return a; },
    getFRef() { return fRef; }
  };
}

export function applySpectralTilt(input, a = 0, fRef = 1000, sampleRate = 48000) {
  const tilt = createSpectralTilt(a, fRef, sampleRate);
  return tilt.processBuffer(input);
}
