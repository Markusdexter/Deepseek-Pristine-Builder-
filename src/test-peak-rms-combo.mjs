/**
 * Peak+RMS Combo oracle tests — Item 23
 * Green: max of peak and RMS; peak catches impulse faster, RMS smoother on sustain.
 * Red: invalid tau rejected.
 */
import { createPeakRMSCombo, processComboBuffer } from './peak-rms-combo.mjs';

const sr = 48000;
const peakTau = 0.05;
const rmsTau = 0.3;
const det = createPeakRMSCombo(peakTau, rmsTau, sr);

// Impulse: peak should dominate immediately
const impulse = new Float64Array(sr);
impulse[0] = 1.0;
det.reset();
const impEnv = processComboBuffer(det, impulse);
if (Math.abs(impEnv[0] - 1.0) > 1e-6) {
  console.error('FAIL: combo did not catch impulse instantly, got', impEnv[0]);
  process.exit(1);
}
console.log('Impulse instant via peak green: PASS');

// After short time, still high due to peak release, then RMS takes over lower
const samplesShort = Math.floor(0.1 * sr);
const afterShort = impEnv[samplesShort];
if (afterShort < 0.1) {
  console.error('FAIL: too much decay too soon', afterShort);
  process.exit(1);
}
console.log('Peak dominates early release green: PASS (after 0.1s:', afterShort.toFixed(4), ')');

// Sine: should track near peak (~1) or RMS (~0.707), but max so near 1 eventually via peak
const sine = new Float64Array(sr * 2);
for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(2 * Math.PI * 440 * i / sr);
det.reset();
const sineEnv = processComboBuffer(det, sine);
const late = sineEnv[sineEnv.length - 1];
if (late < 0.95) {
  console.error('FAIL: sine not near peak via combo, got', late);
  process.exit(1);
}
console.log('Sine max tracking green: PASS (late:', late.toFixed(4), ')');

// Transient higher than steady: peak catches it
const burst = new Float64Array(sr);
for (let i = 0; i < 500; i++) burst[i] = 0.5;
for (let i = 2000; i < 2100; i++) burst[i] = 1.0;
det.reset();
const burstEnv = processComboBuffer(det, burst);
const maxSteady = Math.max(...burstEnv.slice(0, 1500));
const maxBurst = Math.max(...burstEnv.slice(2000, 2200));
if (maxBurst < maxSteady * 1.4) {
  console.error('FAIL: did not catch higher transient with peak');
  process.exit(1);
}
console.log('Transient catch via peak green: PASS');

// Red: invalid
try {
  createPeakRMSCombo(0, 0.1, sr);
  console.error('FAIL: should reject peakTau <= 0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject tau<=0): PASS');
}

console.log('Peak+RMS combo oracles: ALL PASS');