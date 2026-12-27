/**
 * RMS Detector oracle tests — Item 22
 * Green: smoother, approaches RMS of signal (~0.707 for unit sine), slower response.
 * Red: invalid tau rejected.
 */
import { createRMSDetector, processRMSBuffer } from './rms-detector.mjs';
import { computeRMS } from './oracle-harness.mjs';

const sr = 48000;
const tau = 0.05;
const det = createRMSDetector(tau, sr);
console.log('Smoothing a:', det.getA().toFixed(6));

// Unit amplitude sine: RMS should approach 1/sqrt(2) ≈ 0.707
const sine = new Float64Array(sr * 3);
for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(2 * Math.PI * 440 * i / sr);
det.reset();
const sineEnv = processRMSBuffer(det, sine);
const late = sineEnv[sineEnv.length - 1];
const expected = 1 / Math.sqrt(2);
if (Math.abs(late - expected) > 0.05) {
  console.error('FAIL: sine RMS not near', expected, 'got', late);
  process.exit(1);
}
console.log('Sine RMS tracking green: PASS (late:', late.toFixed(4), ')');

// Impulse: should rise slower than peak, then decay
const impulse = new Float64Array(sr);
impulse[0] = 1.0;
det.reset();
const impEnv = processRMSBuffer(det, impulse);
if (impEnv[0] > 0.5) { // not instant full
  console.error('FAIL: RMS rose too fast on impulse', impEnv[0]);
  process.exit(1);
}
console.log('Slower attack than peak green: PASS (impulse[0]:', impEnv[0].toFixed(4), ')');

// Steady DC: should approach |DC|
const dc = new Float64Array(sr);
for (let i = 0; i < sr; i++) dc[i] = 0.5;
det.reset();
const dcEnv = processRMSBuffer(det, dc);
const lateDc = dcEnv[dcEnv.length - 1];
if (Math.abs(lateDc - 0.5) > 0.05) {
  console.error('FAIL: DC not tracked, got', lateDc);
  process.exit(1);
}
console.log('DC tracking green: PASS');

// Red
try {
  createRMSDetector(-0.1, sr);
  console.error('FAIL: should reject negative tau');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject tau<=0): PASS');
}

console.log('RMS detector oracles: ALL PASS');
