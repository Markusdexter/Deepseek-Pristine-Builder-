/**
 * Peak Detector oracle tests — Item 21
 * Green: follows peaks with instant attack, exponential release; catches impulse.
 * Red: invalid tau rejected.
 */
import { createPeakDetector, processPeakBuffer, coeffFromTau } from './peak-detector.mjs';
import { computePeak, computeRMS } from './oracle-harness.mjs';

const sr = 48000;
const releaseTau = 0.05; // 50 ms
const det = createPeakDetector(releaseTau, sr);
console.log('Release coeff:', det.getReleaseCoeff().toFixed(6));

// Impulse: should jump to 1 instantly, then decay
const impulse = new Float64Array(sr);
impulse[0] = 1.0;
det.reset();
const impEnv = processPeakBuffer(det, impulse);
if (Math.abs(impEnv[0] - 1.0) > 1e-6) {
  console.error('FAIL: no instant attack on impulse, got', impEnv[0]);
  process.exit(1);
}
console.log('Instant attack on impulse green: PASS');

// After release time, should have decayed significantly
const samplesRelease = Math.floor(releaseTau * sr);
const after = impEnv[samplesRelease];
const expectedDecay = Math.pow(det.getReleaseCoeff(), samplesRelease);
if (Math.abs(after - expectedDecay) > 0.01) {
  console.error('FAIL: release decay wrong, got', after, 'expected ~', expectedDecay);
  process.exit(1);
}
console.log('Exponential release green: PASS (after', samplesRelease, 'samples:', after.toFixed(4), ')');

// Sine wave: envelope should approach the peak (1)
const sine = new Float64Array(sr * 2);
for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(2 * Math.PI * 440 * i / sr);
det.reset();
const sineEnv = processPeakBuffer(det, sine);
const lateEnv = sineEnv[sineEnv.length - 1];
if (lateEnv < 0.95) {
  console.error('FAIL: sine envelope not near peak, got', lateEnv);
  process.exit(1);
}
console.log('Sine peak tracking green: PASS (late env:', lateEnv.toFixed(4), ')');

// Transient catch: short burst higher than steady
const burst = new Float64Array(sr);
for (let i = 0; i < 100; i++) burst[i] = 0.5;
for (let i = 1000; i < 1100; i++) burst[i] = 1.0;
det.reset();
const burstEnv = processPeakBuffer(det, burst);
const maxBefore = Math.max(...burstEnv.slice(0, 900));
const maxDuring = Math.max(...burstEnv.slice(1000, 1200));
if (maxDuring < maxBefore * 1.5) {
  console.error('FAIL: did not catch higher transient');
  process.exit(1);
}
console.log('Transient catch green: PASS');

// Red: invalid tau
try {
  createPeakDetector(0, sr);
  console.error('FAIL: should reject tau <= 0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject tau<=0): PASS');
}

console.log('Peak detector oracles: ALL PASS');
