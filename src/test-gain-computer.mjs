/**
 * Gain Computer oracle tests — Item 25
 * Green: correct reduction above threshold, unity below, soft knee smooth, ratio effect.
 * Red: invalid ratio/knee rejected.
 */
import { computeGainDb, computeGainLin, dbToLin, linToDb } from './gain-computer.mjs';

const thr = -18;
const ratio = 4;
const knee = 6;

// Below threshold: 0 dB gain
const below = computeGainDb(-30, thr, ratio, 0);
if (Math.abs(below) > 1e-6) {
  console.error('FAIL: gain below threshold not 0, got', below);
  process.exit(1);
}
console.log('Below threshold unity green: PASS');

// Above: for 6 dB over, ratio 4 → reduction of 6*(1-1/4)=4.5 dB
const over6 = computeGainDb(thr + 6, thr, ratio, 0);
const expected = 6 * (1/ratio - 1);
if (Math.abs(over6 - expected) > 0.01) {
  console.error('FAIL: hard knee gain wrong, got', over6, 'expected', expected);
  process.exit(1);
}
console.log('Hard knee reduction green: PASS (6dB over:', over6.toFixed(2), 'dB)');

// Soft knee at threshold should be partial
const atThr = computeGainDb(thr, thr, ratio, knee);
if (atThr >= 0 || atThr < expected * 0.5) {
  console.error('FAIL: soft knee at thr unexpected', atThr);
  process.exit(1);
}
console.log('Soft knee partial green: PASS (at thr:', atThr.toFixed(2), 'dB)');

// Higher ratio more reduction
const highRatio = computeGainDb(thr + 6, thr, 10, 0);
if (highRatio >= over6) {
  console.error('FAIL: higher ratio not more reduction');
  process.exit(1);
}
console.log('Ratio effect green: PASS');

// Linear conversion
const linGain = computeGainLin(dbToLin(thr + 6), thr, ratio, 0);
const expectedLin = dbToLin(expected);
if (Math.abs(linGain - expectedLin) > 0.001) {
  console.error('FAIL: lin gain mismatch', linGain, expectedLin);
  process.exit(1);
}
console.log('dB/lin roundtrip green: PASS');

// Red: bad ratio
try {
  computeGainDb(0, 0, 0.5, 0);
  console.error('FAIL: should reject ratio < 1');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject ratio<1): PASS');
}

console.log('Gain computer oracles: ALL PASS');