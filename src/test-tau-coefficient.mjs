/**
 * τ ↔ Coefficient oracle tests — Item 24
 * Green: roundtrip exact within float, known values match standard formula, alpha = 1-coeff.
 * Red: non-finite and out-of-domain inputs are rejected.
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

// Known value: τ=0.1 s → coeff = exp(-1/(0.1*48000)) = exp(-1/4800) ≈ 0.9997917
const tau = 0.1;
const coeff = coeffFromTau(tau, sr);
const expected = Math.exp(-1 / (tau * sr));
if (Math.abs(coeff - expected) > 1e-15) {
  console.error('FAIL: coeffFromTau mismatch', coeff, expected);
  process.exit(1);
}
console.log('coeffFromTau known value green: PASS (', coeff.toFixed(8), ')');

const alpha = alphaFromTau(tau, sr);
if (Math.abs(alpha - (1 - coeff)) > 1e-15) {
  console.error('FAIL: alpha != 1-coeff');
  process.exit(1);
}
console.log('alpha = 1 - coeff green: PASS');

const tauBack = tauFromCoeff(coeff, sr);
if (Math.abs(tauBack - tau) > 1e-10) {
  console.error('FAIL: roundtrip tau error', tauBack, tau);
  process.exit(1);
}
console.log('Roundtrip τ ↔ coeff green: PASS (back:', tauBack.toFixed(10), ')');

const tauBackA = tauFromAlpha(alpha, sr);
if (Math.abs(tauBackA - tau) > 1e-10) {
  console.error('FAIL: alpha roundtrip');
  process.exit(1);
}
console.log('Roundtrip via alpha green: PASS');

const fast = coeffFromTau(0.001, sr);
if (fast <= 0 || fast >= 1) {
  console.error('FAIL: fast tau coefficient outside (0,1):', fast);
  process.exit(1);
}
console.log('Fast tau green: PASS');

// Non-finite, zero and negative τ / sample-rate domains.
for (const value of [NaN, Infinity, -Infinity, 0, -0.1]) {
  expectThrow(`coeffFromTau tau=${value}`, () => coeffFromTau(value, sr));
  expectThrow(`alphaFromTau tau=${value}`, () => alphaFromTau(value, sr));
  expectThrow(`coeffFromTau sampleRate=${value}`, () => coeffFromTau(tau, value));
  expectThrow(`alphaFromTau sampleRate=${value}`, () => alphaFromTau(tau, value));
}
console.log('Finite positive τ and sample-rate rejection matrix: PASS (20 cases)');

// Finite extremes that overflow, underflow or round to an invalid coefficient/tau are rejected.
expectThrow('overflowing tau/sampleRate product', () => coeffFromTau(Number.MAX_VALUE, Number.MAX_VALUE));
expectThrow('underflowing tau/sampleRate product', () => coeffFromTau(Number.MIN_VALUE, Number.MIN_VALUE));
expectThrow('coefficient rounds to one', () => coeffFromTau(Number.MAX_VALUE, 48000));
expectThrow('inverse tau underflows to zero', () => tauFromCoeff(Number.MIN_VALUE, Number.MAX_VALUE));
expectThrow('inverse tau overflows to infinity', () => tauFromCoeff(1 - Number.EPSILON, Number.MIN_VALUE));
console.log('Finite extreme representability guards: PASS (5 cases)');

// Inverse domains and sample rate.
for (const value of [NaN, Infinity, -Infinity, 0, 1, -0.1, 1.1]) {
  expectThrow(`tauFromCoeff coeff=${value}`, () => tauFromCoeff(value, sr));
  expectThrow(`tauFromAlpha alpha=${value}`, () => tauFromAlpha(value, sr));
}
for (const value of [NaN, Infinity, -Infinity, 0, -48000]) {
  expectThrow(`tauFromCoeff sampleRate=${value}`, () => tauFromCoeff(coeff, value));
  expectThrow(`tauFromAlpha sampleRate=${value}`, () => tauFromAlpha(alpha, value));
}
console.log('Finite inverse-domain rejection matrix: PASS (24 cases)');

console.log('τ ↔ coefficient oracles: ALL PASS');
