/**
 * Ballistics oracle tests — Item 26
 * Green: attack responds faster than release; independent coeffs; follows target.
 * Red: invalid τ rejected.
 */
import { createBallistics, processBallisticsBuffer } from './ballistics.mjs';
import { coeffFromTau } from './tau-coefficient.mjs';

const sr = 48000;
const attackTau = 0.005;  // 5 ms
const releaseTau = 0.150; // 150 ms
const bal = createBallistics(attackTau, releaseTau, sr);

// Coeffs must differ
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

// Attack faster than release: measure time to reach 50% of target
function timeTo50(bal, target, isAttack) {
  bal.reset();
  const steps = sr; // 1s max
  const targets = new Float64Array(steps).fill(target);
  const env = processBallisticsBuffer(bal, targets);
  const half = target * 0.5;
  for (let i = 0; i < steps; i++) {
    if ((target < 0 && env[i] <= half) || (target > 0 && env[i] >= half)) {
      return i / sr * 1000; // ms
    }
  }
  return Infinity;
}

const attackTime = timeTo50(bal, -12, true);
const releaseTime = timeTo50(bal, 0, false); // after setting to -12 first? better separate
console.log('Attack to 50% of -12dB:', attackTime.toFixed(1), 'ms (expect ~3.5ms for 5ms tau)');

// For release, set to deep reduction then release to 0
bal.reset();
// force to -12 quickly by feeding many -12
for (let i = 0; i < 1000; i++) bal.process(-12);
const start = bal.getGainDb();
const releaseTargets = new Float64Array(sr).fill(0);
const relEnv = processBallisticsBuffer(bal, releaseTargets);
let releaseMs = Infinity;
for (let i = 0; i < relEnv.length; i++) {
  if (relEnv[i] >= start * 0.5) { // recovered halfway toward 0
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

// Red: bad tau
try {
  createBallistics(-0.01, 0.1, sr);
  console.error('FAIL: should reject negative tau');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject tau<=0): PASS');
}

console.log('Ballistics oracles: ALL PASS');
