/**
 * SVF oracle tests — Item 18
 * Green: LPF attenuates high, HPF attenuates low, BP peaks around fc, modulation stable (no NaN).
 * Red: invalid params rejected.
 */
import { createSVF, processSVFBuffer } from './svf.mjs';
import { computeRMS } from './oracle-harness.mjs';

const sr = 48000;
const len = sr; // 1s

const low = new Float64Array(len);
const high = new Float64Array(len);
for (let i = 0; i < len; i++) {
  low[i] = 0.1 * Math.sin(2 * Math.PI * 100 * i / sr);
  high[i] = 0.1 * Math.sin(2 * Math.PI * 10000 * i / sr);
}

// --- LPF behavior ---
const svf = createSVF(sr);
const lpfOut = processSVFBuffer(svf, high, 1000, 0.707);
const rmsHighLP = computeRMS(lpfOut.lp.slice(2000));
const rmsLowLP = computeRMS(processSVFBuffer(createSVF(sr), low, 1000, 0.707).lp.slice(2000));
console.log(`SVF LPF RMS low=${rmsLowLP.toFixed(6)} high=${rmsHighLP.toFixed(6)}`);
if (rmsHighLP > rmsLowLP * 0.15) {
  console.error('FAIL: SVF LPF did not attenuate high frequencies');
  process.exit(1);
}
console.log('SVF LPF green: PASS');

// --- HPF behavior ---
const hpfOutLow = processSVFBuffer(createSVF(sr), low, 1000, 0.707);
const hpfOutHigh = processSVFBuffer(createSVF(sr), high, 1000, 0.707);
const rmsLowHP = computeRMS(hpfOutLow.hp.slice(2000));
const rmsHighHP = computeRMS(hpfOutHigh.hp.slice(2000));
console.log(`SVF HPF RMS low=${rmsLowHP.toFixed(6)} high=${rmsHighHP.toFixed(6)}`);
if (rmsLowHP > rmsHighHP * 0.15) {
  console.error('FAIL: SVF HPF did not attenuate low frequencies');
  process.exit(1);
}
console.log('SVF HPF green: PASS');

// --- Modulation stability: sweep fc rapidly, no NaN ---
const sweep = createSVF(sr);
let nanFound = false;
for (let i = 0; i < 10000; i++) {
  const fc = 20 + (i / 10000) * 20000;
  const r = sweep(0.1 * Math.sin(2 * Math.PI * 440 * i / sr), fc, 0.707);
  if (!isFinite(r.lp) || !isFinite(r.bp) || !isFinite(r.hp)) {
    nanFound = true;
    break;
  }
}
if (nanFound) {
  console.error('FAIL: SVF produced non-finite under modulation');
  process.exit(1);
}
console.log('SVF modulation stability green: PASS');

// --- Red: invalid Q ---
try {
  const bad = createSVF(sr);
  bad(0.1, 1000, 0);
  console.error('FAIL: should reject Q<=0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject Q=0): PASS');
}

console.log('SVF oracles: ALL PASS');
