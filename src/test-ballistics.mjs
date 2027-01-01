/**
 * Ballistics oracle tests — Item 26
 * Green: independent attack/release response and stable state handling.
 * Red: invalid parameters and non-finite target gains rejected before state mutation.
 */
import { createBallistics, processBallisticsBuffer } from './ballistics.mjs';
import { coeffFromTau } from './tau-coefficient.mjs';

const sr = 48000;
const attackTau = 0.005;
const releaseTau = 0.150;
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
};
const throws = (fn, message) => {
  let didThrow = false;
  try { fn(); } catch { didThrow = true; }
  assert(didThrow, message);
};

const bal = createBallistics(attackTau, releaseTau, sr);
assert(Math.abs(bal.getAttackCoeff() - coeffFromTau(attackTau, sr)) <= 1e-12, 'attack coefficient');
assert(Math.abs(bal.getReleaseCoeff() - coeffFromTau(releaseTau, sr)) <= 1e-12, 'release coefficient');
assert(Math.abs(bal.getAttackCoeff() - bal.getReleaseCoeff()) >= 0.001, 'attack/release are independent');
console.log('Independent attack/release coefficients green: PASS');

bal.reset();
const attackTargets = new Float64Array(sr).fill(-12);
const attackEnv = processBallisticsBuffer(bal, attackTargets);
let attackMs = Infinity;
for (let i = 0; i < attackEnv.length; i++) {
  if (attackEnv[i] <= -6) { attackMs = i / sr * 1000; break; }
}
assert(attackMs < 20, `attack timing (${attackMs} ms)`);

bal.reset();
for (let i = 0; i < 1000; i++) bal.process(-12);
const start = bal.getGainDb();
const releaseEnv = processBallisticsBuffer(bal, new Float64Array(sr));
let releaseMs = Infinity;
for (let i = 0; i < releaseEnv.length; i++) {
  if (releaseEnv[i] >= start * 0.5) { releaseMs = i / sr * 1000; break; }
}
assert(releaseMs > 50 && attackMs < releaseMs, `attack ${attackMs} ms must be faster than release ${releaseMs} ms`);
console.log(`Attack/release response green: PASS (attack ${attackMs.toFixed(2)} ms; release ${releaseMs.toFixed(2)} ms)`);

let rejected = 0;
const invalid = [NaN, Infinity, -Infinity, 0, -1];
for (const value of invalid) {
  throws(() => createBallistics(value, releaseTau, sr), `reject attackTau ${value}`); rejected++;
  throws(() => createBallistics(attackTau, value, sr), `reject releaseTau ${value}`); rejected++;
  throws(() => createBallistics(attackTau, releaseTau, value), `reject sampleRate ${value}`); rejected++;
}
console.log(`finite parameter red tests green: PASS (${rejected} invalid parameter cases rejected)`);

const stateGuard = createBallistics();
stateGuard.process(-6);
const before = stateGuard.getGainDb();
for (const value of [NaN, Infinity, -Infinity]) {
  throws(() => stateGuard.process(value), `reject targetGainDb ${value}`);
  assert(Object.is(stateGuard.getGainDb(), before), `state unchanged after targetGainDb ${value}`);
  rejected++;
}
console.log('non-finite target/state-preservation red tests green: PASS');

stateGuard.reset();
assert(stateGuard.getGainDb() === 0, 'reset returns envelope to unity');
assert(Number.isFinite(stateGuard.process(-3)), 'finite target still processes');
console.log('reset and finite recovery green: PASS');
console.log('Ballistics oracles: ALL PASS');
