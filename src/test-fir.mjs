/**
 * Linear-Phase FIR oracle tests — Item 20
 * Green: constant group delay, DC gain ~1, high-freq attenuation, symmetric coeffs.
 * Red: invalid params rejected.
 */
import { designLinearPhaseLowpass, createFIR, processFIRBuffer, groupDelaySamples } from './fir.mjs';
import { computeRMS } from './oracle-harness.mjs';

const sr = 48000;
const fc = 1000;
const order = 65; // odd

const h = designLinearPhaseLowpass(fc, sr, order);
console.log('Coeffs length:', h.length, 'group delay samples:', groupDelaySamples(order));

// Symmetric
let symOk = true;
for (let i = 0; i < h.length; i++) {
  if (Math.abs(h[i] - h[h.length - 1 - i]) > 1e-12) symOk = false;
}
if (!symOk) {
  console.error('FAIL: coeffs not symmetric');
  process.exit(1);
}
console.log('Symmetric coeffs green: PASS');

// DC gain
let dcSum = 0;
for (const c of h) dcSum += c;
if (Math.abs(dcSum - 1) > 1e-6) {
  console.error('FAIL: DC gain not 1, got', dcSum);
  process.exit(1);
}
console.log('DC gain unity green: PASS');

// Impulse response delay
const impulse = new Float64Array(sr);
impulse[0] = 1;
const fir = createFIR(h);
const impOut = processFIRBuffer(fir, impulse);
let peakIdx = 0;
let peakVal = 0;
for (let i = 0; i < impOut.length; i++) {
  if (Math.abs(impOut[i]) > peakVal) {
    peakVal = Math.abs(impOut[i]);
    peakIdx = i;
  }
}
const expectedDelay = groupDelaySamples(order);
if (Math.abs(peakIdx - expectedDelay) > 1) {
  console.error('FAIL: peak not at expected group delay', peakIdx, 'vs', expectedDelay);
  process.exit(1);
}
console.log('Impulse peak at group delay green: PASS (idx', peakIdx, ')');

// Low freq passes, high attenuates
const lowSine = new Float64Array(sr);
const highSine = new Float64Array(sr);
for (let i = 0; i < sr; i++) {
  lowSine[i] = 0.1 * Math.sin(2 * Math.PI * 100 * i / sr);
  highSine[i] = 0.1 * Math.sin(2 * Math.PI * 10000 * i / sr);
}
const lowOut = processFIRBuffer(createFIR(h), lowSine);
const highOut = processFIRBuffer(createFIR(h), highSine);
const lowInRms = computeRMS(lowSine.slice(2000));
const lowOutRms = computeRMS(lowOut.slice(2000 + expectedDelay));
const highInRms = computeRMS(highSine.slice(2000));
const highOutRms = computeRMS(highOut.slice(2000 + expectedDelay));
const lowGainDb = 20 * Math.log10(lowOutRms / lowInRms);
const highGainDb = 20 * Math.log10(highOutRms / highInRms);
console.log(`Low (100Hz) gain: ${lowGainDb.toFixed(2)} dB`);
console.log(`High (10kHz) gain: ${highGainDb.toFixed(2)} dB`);
if (Math.abs(lowGainDb) > 0.5) {
  console.error('FAIL: low freq not passed flat');
  process.exit(1);
}
if (highGainDb > -20) {
  console.error('FAIL: high freq not attenuated enough');
  process.exit(1);
}
console.log('Frequency response green: PASS');

// Red: even order
try {
  designLinearPhaseLowpass(fc, sr, 64);
  console.error('FAIL: should reject even order');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject even order): PASS');
}

console.log('FIR linear-phase oracles: ALL PASS');
