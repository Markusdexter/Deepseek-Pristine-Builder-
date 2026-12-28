/**
 * τ ↔ Coefficient oracle tests — Item 24
 * Green: roundtrip, known values and alpha consistency.
 * Red: non-finite, out-of-domain and unrepresentable values rejected.
 */
import {
  coeffFromTau, alphaFromTau, tauFromCoeff, tauFromAlpha, timeConstantSeconds
} from './tau-coefficient.mjs';

const sr = 48000;
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
};
const throws = (fn, message) => {
  let didThrow = false;
  try { fn(); } catch { didThrow = true; }
  assert(didThrow, message);
};

const tau = 0.1;
const coeff = coeffFromTau(tau, sr);
const expected = Math.exp(-1 / (tau * sr));
assert(Math.abs(coeff - expected) <= 1e-15, 'coeffFromTau known value');
console.log('coeffFromTau known value green: PASS');

const alpha = alphaFromTau(tau, sr);
assert(Math.abs(alpha - (1 - coeff)) <= 1e-15, 'alpha = 1 - coeff');
console.log('alpha consistency green: PASS');

const tauBack = tauFromCoeff(coeff, sr);
assert(Math.abs(tauBack - tau) <= 1e-10, 'tau ↔ coefficient roundtrip');
assert(Math.abs(tauFromAlpha(alpha, sr) - tau) <= 1e-10, 'tau ↔ alpha roundtrip');
assert(Math.abs(timeConstantSeconds(coeff, sr) - tau) <= 1e-10, 'timeConstantSeconds delegates correctly');
console.log('roundtrip and convenience conversion green: PASS');

const nonFinite = [NaN, Infinity, -Infinity];
let rejected = 0;
for (const value of nonFinite) {
  throws(() => coeffFromTau(value, sr), `coeffFromTau rejects tau ${value}`); rejected++;
  throws(() => coeffFromTau(tau, value), `coeffFromTau rejects sampleRate ${value}`); rejected++;
  throws(() => tauFromCoeff(value, sr), `tauFromCoeff rejects coefficient ${value}`); rejected++;
  throws(() => tauFromCoeff(coeff, value), `tauFromCoeff rejects sampleRate ${value}`); rejected++;
  throws(() => tauFromAlpha(value, sr), `tauFromAlpha rejects alpha ${value}`); rejected++;
  throws(() => tauFromAlpha(alpha, value), `tauFromAlpha rejects sampleRate ${value}`); rejected++;
}
for (const value of [0, -1]) {
  throws(() => coeffFromTau(value, sr), `coeffFromTau rejects tau ${value}`); rejected++;
  throws(() => coeffFromTau(tau, value), `coeffFromTau rejects sampleRate ${value}`); rejected++;
  throws(() => tauFromCoeff(value, sr), `tauFromCoeff rejects coefficient ${value}`); rejected++;
  throws(() => tauFromCoeff(coeff, value), `tauFromCoeff rejects sampleRate ${value}`); rejected++;
  throws(() => tauFromAlpha(value, sr), `tauFromAlpha rejects alpha ${value}`); rejected++;
}
for (const value of [1, 1.1]) {
  throws(() => tauFromCoeff(value, sr), `tauFromCoeff rejects coefficient ${value}`); rejected++;
  throws(() => tauFromAlpha(value, sr), `tauFromAlpha rejects alpha ${value}`); rejected++;
}
throws(() => coeffFromTau(Number.MIN_VALUE, sr), 'rejects coefficient underflow to zero'); rejected++;
throws(() => coeffFromTau(Number.MAX_VALUE, sr), 'rejects tau/sample product overflow'); rejected++;
throws(() => alphaFromTau(5e-7, sr), 'rejects alpha rounded to one'); rejected++;
throws(() => tauFromCoeff(1e-300, Number.MAX_VALUE), 'rejects unrepresentable inverse result'); rejected++;
console.log(`finite-domain red tests green: PASS (${rejected} invalid cases rejected)`);
console.log('τ ↔ coefficient oracles: ALL PASS');
