/**
 * Ballistics oracle tests — Item 26
 * Green: attack responds faster than release; independent coeffs; follows target.
 * Red: non-finite and out-of-domain parameters rejected without state poisoning.
 */
import { createBallistics, processBallisticsBuffer } from './ballistics.mjs';
import { coeffFromTau } from './tau-coefficient.mjs';

function expectThrow(name, fn) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  if (!threw) {
    console.error('FAIL: expected rejection:', name);
    process.exit(1);
  }
}

const sr = 48000;
const attackTau = 0.005;  // 5 ms
const releaseTau = 0.150; // 150 ms
const bal = createBallistics(attackTau, releaseTau, sr);

const aCoeff = bal.getAttackCoeff();
const rCoeff = bal.getReleaseCoeff();
if (Math.abs(aCoeff - coeffFromTau(attackTau, sr)) > 1e-12 || Math.abs(rCoeff - coeffFromTau(releaseTau, sr)) > 1e-12) {
  console.error('FAIL: coeffs not matching');
  process.exit(1);
}
if (Math.abs(aCoeff - rCoeff) < 0.001) {
  console.error('FAIL: attack and release coeffs too similar');
  process.exit(1);
}
console.log('Independent attack/release coeffs green: PASS (a:', aCoeff.toFixed(6), 'r:', rCoeff.toFixed(6), ')');

function timeTo50(ballistics, target) {
  ballistics.reset();
  const targets = new Float64Array(sr).fill(target);
  const env = processBallisticsBuffer(ballistics, targets);
  const half = target * 0.5;
  for (let i = 0; i < env.length; i++) {
    if ((target < 0 && env[i] <= half) || (target > 0 && env[i] >= half)) return i / sr * 1000;
  }
  return Infinity;
}

const attackTime = timeTo50(bal, -12);
console.log('Attack to 50% of -12dB:', attackTime.toFixed(1), 'ms (expect ~3.5ms for 5ms tau)');

bal.reset();
for (let i = 0; i < 1000; i++) bal.process(-12);
const start = bal.getGainDb();
const relEnv = processBallisticsBuffer(bal, new Float64Array(sr).fill(0));
let releaseMs = Infinity;
for (let i = 0; i < relEnv.length; i++) {
  if (relEnv[i] >= start * 0.5) {
    releaseMs = i / sr * 1000;
    break;
  }
}
console.log('Release to 50% recovery:', releaseMs.toFixed(1), 'ms (expect ~100ms for 150ms tau)');

if (attackTime > 20 || releaseMs < 50 || attackTime >= releaseMs) {
  console.error('FAIL: attack not faster than release or times unexpected', attackTime, releaseMs);
  process.exit(1);
}
console.log('Attack faster than release green: PASS');

// Constructor inputs: both taus and sample rate must be finite and positive.
for (const value of [NaN, Infinity, -Infinity, 0, -0.01]) {
  expectThrow(`attackTau=${value}`, () => createBallistics(value, releaseTau, sr));
  expectThrow(`releaseTau=${value}`, () => createBallistics(attackTau, value, sr));
  expectThrow(`sampleRate=${value}`, () => createBallistics(attackTau, releaseTau, value));
}
console.log('Constructor finite-positive rejection matrix: PASS (15 cases)');

// A rejected scalar target must not alter the current envelope state.
bal.reset();
bal.process(-12);
const beforeInvalid = bal.getGainDb();
for (const value of [NaN, Infinity, -Infinity]) {
  expectThrow(`process target=${value}`, () => bal.process(value));
  if (bal.getGainDb() !== beforeInvalid) {
    console.error('FAIL: invalid target mutated envelope state');
    process.exit(1);
  }
}
console.log('Invalid target rejection preserves scalar state: PASS (3 cases)');

// A bad later block sample must be rejected before any sample is processed.
bal.reset();
const beforeBlock = bal.getGainDb();
expectThrow('buffer with NaN after valid prefix', () => processBallisticsBuffer(bal, [ -6, -3, NaN, 0 ]));
if (bal.getGainDb() !== beforeBlock) {
  console.error('FAIL: invalid block partially advanced envelope state');
  process.exit(1);
}
console.log('Invalid block preflight preserves envelope state: PASS');

console.log('Ballistics oracles: ALL PASS');
