/**
 * Signal Foundations 1–9 — Pristine DSP
 * Explicit sample rate, guarded buffers, denormal protection, dB helpers, one-pole, soft clip.
 * All functions are pure where possible. No globals.
 */

export function dbToLin(db) {
  return Math.pow(10, db / 20);
}

export function linToDb(lin) {
  return 20 * Math.log10(Math.max(lin, 1e-20));
}

export function onePoleSmoother(x, yPrev, tau, sr) {
  if (tau <= 0 || sr <= 0) return x;
  const a = 1 - Math.exp(-1 / (tau * sr));
  return a * x + (1 - a) * yPrev;
}

export function softClipTanh(x) {
  return Math.tanh(x);
}

export function softClipAsym(x) {
  return x / (1 + Math.abs(x));
}

export function denormalGuard(state) {
  return state + 1e-20;
}

export function guardedWrite(buf, index, value) {
  if (index < 0 || index >= buf.length) throw new RangeError('buffer index out of range');
  if (!Number.isFinite(value)) throw new Error('NaN/Inf rejected on write');
  // Internal clamp at ±4.0 as per spec
  const clamped = Math.max(-4, Math.min(4, value));
  buf[index] = clamped;
  return clamped;
}

export function createFloatBuffer(length, initial = 0) {
  const buf = new Float64Array(length);
  if (initial !== 0) buf.fill(initial);
  return buf;
}

// Simple ring buffer for delay lines (power-of-two preferred)
export class RingBuffer {
  constructor(size) {
    const n = 1 << Math.ceil(Math.log2(Math.max(2, size)));
    this.buf = new Float64Array(n);
    this.mask = n - 1;
    this.writeIdx = 0;
  }
  write(v) {
    this.buf[this.writeIdx & this.mask] = Number.isFinite(v) ? v : 0;
    this.writeIdx++;
  }
  read(delay) {
    const idx = (this.writeIdx - Math.max(1, Math.round(delay))) & this.mask;
    return this.buf[idx];
  }
}
