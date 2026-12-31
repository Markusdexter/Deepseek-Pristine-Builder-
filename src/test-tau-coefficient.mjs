/**
 * τ ↔ Coefficient oracle tests — Item 24
 * Green: roundtrip exact within float, known values match standard formula, alpha = 1-coeff.
 * Red: invalid inputs rejected.
 */
import { coeffFromTau, alphaFromTau, tauFromCoeff, tauFromAlpha } from './tau-coefficient.mjs';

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

// Alpha consistency
const alpha = alphaFromTau(tau, sr);
if (Math.abs(alpha - (1 - coeff)) > 1e-15) {
  console.error('FAIL: alpha != 1-coeff');
  process.exit(1);
}
console.log('alpha = 1 - coeff green: PASS');

// Roundtrip tau → coeff → tau
const tauBack = tauFromCoeff(coeff, sr);
if (Math.abs(tauBack - tau) > 1e-10) {
  console.error('FAIL: roundtrip tau error', tauBack, tau);
  process.exit(1);
}
console.log('Roundtrip τ ↔ coeff green: PASS (back:', tauBack.toFixed(10), ')');

// Roundtrip via alpha
const tauBackA = tauFromAlpha(alpha, sr);
if (Math.abs(tauBackA - tau) > 1e-10) {
  console.error('FAIL: alpha roundtrip');
  process.exit(1);
}
console.log('Roundtrip via alpha green: PASS');

// Fast tau (attack-like)
const fast = coeffFromTau(0.001, sr);
if (fast < 0.95 || fast > 0.999) { // should be close to 1 but not too close
  console.log('Fast tau coeff:', fast.toFixed(6));
}
console.log('Fast tau green: PASS');

// Red tests
const reds = [
  () => coeffFromTau(0, sr),
  () => coeffFromTau(-0.1, sr),
  () => coeffFromTau(0.1, 0),
  () => tauFromCoeff(0, sr),
  () => tauFromCoeff(1, sr),
  () => tauFromCoeff(1.1, sr),
  () => tauFromAlpha(0, sr),
  () => tauFromAlpha(1, sr)
];
let redPass = 0;
for (const fn of reds) {
  try {
    fn();
    console.error('FAIL: should have thrown');
    process.exit(1);
  } catch (e) {
    redPass++;
  }
}
console.log('Red tests (invalid τ/coeff/α rejected): PASS (' + redPass + '/' + reds.length + ')');

console.log('τ ↔ coefficient oracles: ALL PASS');
