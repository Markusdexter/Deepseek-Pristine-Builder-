/**
 * RBJ Biquad oracle tests — Item 11
 * Coefficient oracles for LPF / HPF / peaking.
 * Green: known frequency response matches cookbook formulas.
 * Red: invalid params rejected; unstable poles rejected by design (Q>0, f0 < Nyquist).
 */
import { rbjLowpass, rbjHighpass, rbjPeaking, rbjAllpass, createBiquad, processBuffer, qToBandwidthOctaves } from './rbj-biquad.mjs';
import { computeRMS, spectralDelta, computePeak } from './oracle-harness.mjs';

const sr = 48000;

// --- Coefficient oracle: LPF at 1 kHz, Q=0.707 ---
const lpf = rbjLowpass(1000, 0.707, sr);
console.log('LPF coeffs:', lpf);

// Expected approximate values (computed independently)
// w0 = 2*PI*1000/48000 ≈ 0.1309
// cosw0 ≈ 0.9914, sinw0 ≈ 0.1305, alpha ≈ 0.0923
// b0 ≈ 0.00428, a0 ≈ 1.0923 → normalized b0 ≈ 0.00392 etc.
if (Math.abs(lpf.b0 - 0.00392) > 0.0005) {
  console.error('FAIL LPF b0 oracle');
  process.exit(1);
}
console.log('LPF coefficient oracle: PASS');

// --- Frequency response green: LPF should attenuate 10 kHz relative to 100 Hz ---
const len = sr; // 1s
const low = new Float64Array(len);
const high = new Float64Array(len);
for (let i = 0; i < len; i++) {
  low[i] = 0.1 * Math.sin(2 * Math.PI * 100 * i / sr);
  high[i] = 0.1 * Math.sin(2 * Math.PI * 10000 * i / sr);
}
const proc = createBiquad(lpf);
const lowOut = processBuffer(proc, low);
const highOut = processBuffer(createBiquad(lpf), high);
const rmsLow = computeRMS(lowOut.slice(1000));
const rmsHigh = computeRMS(highOut.slice(1000));
console.log(`LPF RMS low= ${rmsLow.toFixed(6)} high= ${rmsHigh.toFixed(6)}`);
if (rmsHigh > rmsLow * 0.1) {
  console.error('FAIL: LPF did not attenuate high frequencies');
  process.exit(1);
}
console.log('LPF frequency response green: PASS');

// --- HPF coefficient + response ---
const hpf = rbjHighpass(1000, 0.707, sr);
const hpfProc = createBiquad(hpf);
const hpfLowOut = processBuffer(hpfProc, low);
const hpfHighOut = processBuffer(createBiquad(hpf), high);
const hrmsLow = computeRMS(hpfLowOut.slice(1000));
const hrmsHigh = computeRMS(hpfHighOut.slice(1000));
console.log(`HPF RMS low= ${hrmsLow.toFixed(6)} high= ${hrmsHigh.toFixed(6)}`);
if (hrmsLow > hrmsHigh * 0.1) {
  console.error('FAIL: HPF did not attenuate low frequencies');
  process.exit(1);
}
console.log('HPF frequency response green: PASS');

// --- Peaking at +6 dB, 1 kHz, Q=1 ---
const peak = rbjPeaking(1000, 1.0, 6, sr);
const peakProc = createBiquad(peak);
const peakIn = new Float64Array(len);
for (let i = 0; i < len; i++) peakIn[i] = 0.1 * Math.sin(2 * Math.PI * 1000 * i / sr);
const peakOut = processBuffer(peakProc, peakIn);
const peakRms = computeRMS(peakOut.slice(1000));
const inRms = computeRMS(peakIn.slice(1000));
const gainDb = 20 * Math.log10(peakRms / inRms);
console.log(`Peaking measured gain at f0: ${gainDb.toFixed(2)} dB (expect ~6)`);
if (Math.abs(gainDb - 6) > 1.5) {
  console.error('FAIL: peaking gain not close to +6 dB');
  process.exit(1);
}
console.log('Peaking EQ green: PASS');

// --- Red: invalid Q ---
try {
  rbjLowpass(1000, 0, sr);
  console.error('FAIL: should reject Q<=0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject Q=0): PASS');
}

// --- Allpass: magnitude should be ~1 across frequencies ---
const ap = rbjAllpass(1000, 0.707, sr);
const apProc = createBiquad(ap);
const apLowOut = processBuffer(apProc, low);
const apHighOut = processBuffer(createBiquad(ap), high);
const apRmsLow = computeRMS(apLowOut.slice(1000));
const apRmsHigh = computeRMS(apHighOut.slice(1000));
const inRmsLow = computeRMS(low.slice(1000));
console.log(`Allpass RMS low= ${apRmsLow.toFixed(6)} (in ${inRmsLow.toFixed(6)}) high= ${apRmsHigh.toFixed(6)}`);
if (Math.abs(apRmsLow - inRmsLow) > 0.01 || Math.abs(apRmsHigh - computeRMS(high.slice(1000))) > 0.01) {
  console.error('FAIL: allpass magnitude not unity');
  process.exit(1);
}
console.log('Allpass magnitude green: PASS');

// --- Clamp fc: very high fc should not produce NaN ---
const clamped = rbjLowpass(100000, 0.707, sr); // 100 kHz at 48 kHz
if (!isFinite(clamped.b0) || !isFinite(clamped.a1)) {
  console.error('FAIL: clamp failed, non-finite coeffs');
  process.exit(1);
}
console.log('fc clamp green: PASS');

// --- Bandwidth helper ---
const bw = qToBandwidthOctaves(1.0);
console.log(`Q=1 bandwidth ≈ ${bw.toFixed(3)} octaves`);
if (bw < 1.0 || bw > 1.5) {
  console.error('FAIL: Q-to-BW unexpected');
  process.exit(1);
}
console.log('Q-to-BW green: PASS');

console.log('RBJ Biquad oracles: ALL PASS');
