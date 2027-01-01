/**
 * Peak+RMS Combo oracle tests — Item 23
 * Green: max of both; peak dominates impulse/attack, RMS on sustained sine (~0.707 vs 1.0).
 * Red: invalid tau rejected.
 */
import { createPeakDetector, processPeakBuffer } from './peak-detector.mjs';
import { createRMSDetector, processRMSBuffer } from './rms-detector.mjs';
import { createPeakRMSCombo, processPeakRMSBuffer } from './peak-rms-combo.mjs';

const sr = 48000;
const peakTau = 0.02;
const rmsTau = 0.1;
const det = createPeakRMSCombo(peakTau, rmsTau, sr);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function assertComboDominatesIndividuals(comboEnv, peakEnv, rmsEnv, label) {
  if (comboEnv.length !== peakEnv.length || comboEnv.length !== rmsEnv.length) {
    fail(`FAIL: ${label} length mismatch combo=${comboEnv.length} peak=${peakEnv.length} rms=${rmsEnv.length}`);
  }
  let minMargin = Infinity;
  let worstIndex = -1;
  for (let i = 0; i < comboEnv.length; i++) {
    const floor = Math.max(peakEnv[i], rmsEnv[i]);
    const margin = comboEnv[i] - floor;
    if (margin < minMargin) {
      minMargin = margin;
      worstIndex = i;
    }
    if (comboEnv[i] < floor) {
      fail(
        `FAIL: ${label} combo envelope fell below an individual detector at sample ${i}: ` +
          `combo=${comboEnv[i]} peak=${peakEnv[i]} rms=${rmsEnv[i]}`
      );
    }
  }
  return { minMargin, worstIndex };
}

// Impulse: should jump near 1 instantly (peak), not slow like pure RMS
const impulse = new Float64Array(sr);
impulse[0] = 1.0;
det.reset();
const impEnv = processPeakRMSBuffer(det, impulse);
if (impEnv[0] < 0.95) {
  fail(`FAIL: no peak-dominated instant attack on impulse, got ${impEnv[0]}`);
}
console.log('Peak dominates impulse attack green: PASS (imp[0]:', impEnv[0].toFixed(4), ')');

// Sustained sine: late envelope should be near 1 (peak) not 0.707 (RMS), because max
const sine = new Float64Array(sr * 2);
for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(2 * Math.PI * 440 * i / sr);
det.reset();
const sineEnv = processPeakRMSBuffer(det, sine);
const late = sineEnv[sineEnv.length - 1];
if (late < 0.95) {
  fail(`FAIL: sine not near peak via max, got ${late}`);
}
console.log('Max envelope on sine green: PASS (late:', late.toFixed(4), ')');

// Combo envelope is the sample-wise max of the independent peak and RMS envelopes.
const probe = new Float64Array(sr);
for (let i = 0; i < probe.length; i++) {
  const t = i / sr;
  probe[i] = 0.7 * Math.sin(2 * Math.PI * 220 * t) + (i === 1000 ? 0.9 : 0) + (i === 8000 ? -0.6 : 0);
}
const peakDet = createPeakDetector(peakTau, sr);
const rmsDet = createRMSDetector(rmsTau, sr);
const comboDet = createPeakRMSCombo(peakTau, rmsTau, sr);
const peakEnv = processPeakBuffer(peakDet, probe);
const rmsEnv = processRMSBuffer(rmsDet, probe);
const comboEnv = processPeakRMSBuffer(comboDet, probe);
const measured = assertComboDominatesIndividuals(comboEnv, peakEnv, rmsEnv, 'combo>=max(peak,rms)');
console.log(
  'Combo always >= individual green: PASS (min margin:',
  measured.minMargin.toExponential(3),
  'at sample',
  measured.worstIndex,
  ')'
);

// Mutation: a min-combiner must fail the same property the green assertion checks.
const brokenCombo = new Float64Array(probe.length);
for (let i = 0; i < probe.length; i++) {
  brokenCombo[i] = Math.min(peakEnv[i], rmsEnv[i]);
}
let mutationFailed = false;
try {
  for (let i = 0; i < probe.length; i++) {
    const floor = Math.max(peakEnv[i], rmsEnv[i]);
    if (brokenCombo[i] < floor) {
      mutationFailed = true;
      break;
    }
  }
} catch (e) {
  mutationFailed = true;
}
if (!mutationFailed) {
  fail('FAIL: mutation check did not catch a min-combiner pretending to be the combo envelope');
}
console.log('Mutation (min instead of max) caught: PASS');

// Red test
try {
  createPeakRMSCombo(-0.1, 0.1, sr);
  fail('FAIL: should reject negative peakTau');
} catch (e) {
  console.log('Red test (reject tau<=0): PASS');
}

console.log('Peak+RMS combo oracles: ALL PASS');
