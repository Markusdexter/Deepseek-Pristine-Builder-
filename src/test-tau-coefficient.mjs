/**
 * τ ↔ Coefficient oracle tests — Item 24
 * Green: roundtrip exact within float, known values match standard formula, alpha = 1-coeff.
 * Red: non-finite, out-of-domain, and numerically unrepresentable inputs are rejected.
 */
import { coeffFromTau, alphaFromTau, tauFromCoeff, tauFromAlpha } from './tau-coefficient.mjs';

function expectThrow(name, fn) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  if (!threw) {
    console.error('FAIL: expected rejection:', name);
    process.exit(1);
  }
}

const sr = 48000;
const tau = 0.1;
const coeff = coeffFromTau(tau, sr);
const expected = Math.exp(-1 / (tau * sr));
if (Math.abs(coeff - expected) > 1e-15) throw new Error('coeffFromTau known-value mismatch');
const alpha = alphaFromTau(tau, sr);
if (Math.abs(alpha - (1 - coeff)) > 1e-15) throw new Error('alpha != 1-coeff');
if (Math.abs(tauFromCoeff(coeff, sr) - tau) > 1e-10) throw new Error('tau coefficient roundtrip mismatch');
if (Math.abs(tauFromAlpha(alpha, sr) - tau) > 1e-10) throw new Error('tau alpha roundtrip mismatch');

let rejected = 0;
for (const value of [NaN, Infinity, -Infinity, 0, -0.1]) {
  expectThrow('coeffFromTau tau', () => coeffFromTau(value, sr)); rejected++;
  expectThrow('alphaFromTau tau', () => alphaFromTau(value, sr)); rejected++;
  expectThrow('coeffFromTau sampleRate', () => coeffFromTau(tau, value)); rejected++;
  expectThrow('alphaFromTau sampleRate', () => alphaFromTau(tau, value)); rejected++;
}
for (const [t, fs] of [
  [Number.MAX_VALUE, Number.MAX_VALUE],
  [Number.MIN_VALUE, Number.MIN_VALUE],
  [Number.MAX_VALUE, 48000]
]) {
  expectThrow('unrepresentable coefficient', () => coeffFromTau(t, fs)); rejected++;
  expectThrow('unrepresentable alpha', () => alphaFromTau(t, fs)); rejected++;
}
// A representable tiny coefficient can still make 1 - coefficient round to exactly 1.
expectThrow('alpha rounds to one', () => alphaFromTau(1 / (46 * sr), sr)); rejected++;
expectThrow('inverse tau underflows to zero', () => tauFromCoeff(Number.MIN_VALUE, Number.MAX_VALUE)); rejected++;
expectThrow('inverse tau overflows to infinity', () => tauFromCoeff(1 - Number.EPSILON, Number.MIN_VALUE)); rejected++;

for (const value of [NaN, Infinity, -Infinity, 0, 1, -0.1, 1.1]) {
  expectThrow('tauFromCoeff coefficient', () => tauFromCoeff(value, sr)); rejected++;
  expectThrow('tauFromAlpha alpha', () => tauFromAlpha(value, sr)); rejected++;
}
for (const value of [NaN, Infinity, -Infinity, 0, -48000]) {
  expectThrow('tauFromCoeff sampleRate', () => tauFromCoeff(coeff, value)); rejected++;
  expectThrow('tauFromAlpha sampleRate', () => tauFromAlpha(alpha, value)); rejected++;
}

console.log(`τ ↔ coefficient oracles: ALL PASS (${rejected} rejection cases)`);
