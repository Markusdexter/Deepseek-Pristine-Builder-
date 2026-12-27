/**
 * LR4 Crossover oracle tests — Item 19
 * Green: at fc each band ~ -6 dB, sum magnitude flat (RMS of sum ≈ RMS of input for broadband or sine).
 * Red: invalid params rejected.
 */
import { createLR4, processLR4Buffer } from './lr4.mjs';
import { computeRMS, computePeak } from './oracle-harness.mjs';

const sr = 48000;
const fc = 1000;
const len = sr; // 1s

// Sine at fc
const atFc = new Float64Array(len);
for (let i = 0; i < len; i++) {
  atFc[i] = 0.1 * Math.sin(2 * Math.PI * fc * i / sr);
}
const inRms = computeRMS(atFc.slice(2000));

const lr4 = createLR4(sr, fc);
const out = processLR4Buffer(lr4, atFc);
const lowRms = computeRMS(out.low.slice(2000));
const highRms = computeRMS(out.high.slice(2000));
const sumRms = computeRMS(out.sum.slice(2000));

const lowDb = 20 * Math.log10(lowRms / inRms);
const highDb = 20 * Math.log10(highRms / inRms);
const sumDb = 20 * Math.log10(sumRms / inRms);

console.log(`At fc: low=${lowDb.toFixed(2)} dB high=${highDb.toFixed(2)} dB sum=${sumDb.toFixed(2)} dB`);

if (Math.abs(lowDb + 6) > 1.5 || Math.abs(highDb + 6) > 1.5) {
  console.error('FAIL: bands not ~ -6 dB at fc');
  process.exit(1);
}
if (Math.abs(sumDb) > 0.5) {
  console.error('FAIL: sum not flat (unity) at fc');
  process.exit(1);
}
console.log('LR4 at-fc -6dB + flat sum green: PASS');

// Broadband-ish: low frequency should be mostly low band
const lowFreq = new Float64Array(len);
for (let i = 0; i < len; i++) lowFreq[i] = 0.1 * Math.sin(2 * Math.PI * 100 * i / sr);
const lowOut = processLR4Buffer(createLR4(sr, fc), lowFreq);
const lowBandRms = computeRMS(lowOut.low.slice(2000));
const highBandRms = computeRMS(lowOut.high.slice(2000));
console.log(`Low freq (100Hz): lowBand=${lowBandRms.toFixed(6)} highBand=${highBandRms.toFixed(6)}`);
if (highBandRms > lowBandRms * 0.05) {
  console.error('FAIL: low frequency leaked to high band');
  process.exit(1);
}
console.log('LR4 band separation green: PASS');

// Sum flat on broadband noise-like (or just sum RMS close)
const noise = new Float64Array(len);
for (let i = 0; i < len; i++) noise[i] = 0.1 * (Math.random() * 2 - 1);
const noiseOut = processLR4Buffer(createLR4(sr, fc), noise);
const noiseInRms = computeRMS(noise.slice(2000));
const noiseSumRms = computeRMS(noiseOut.sum.slice(2000));
const noiseSumDb = 20 * Math.log10(noiseSumRms / noiseInRms);
console.log(`Noise sum gain: ${noiseSumDb.toFixed(2)} dB`);
if (Math.abs(noiseSumDb) > 1.0) {
  console.error('FAIL: sum not approximately flat on noise');
  process.exit(1);
}
console.log('LR4 sum flatness green: PASS');

// Red: invalid fc
try {
  createLR4(sr, 0);
  console.error('FAIL: should reject fc<=0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject fc=0): PASS');
}

console.log('LR4 oracles: ALL PASS');
