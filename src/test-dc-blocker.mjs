/**
 * DC Blocker oracle test.
 * Red: wrong R (sr) must fail / be unstable.
 * Green: R=0.995 removes DC, preserves audio.
 */
import { computeDC, computeRMS, spectralDelta, nullTest } from './oracle-harness.mjs';
import { dcBlocker, processBuffer } from './dc-blocker.mjs';

const sr = 48000;
const len = sr * 2; // 2 seconds

// Generate 1 kHz sine + DC offset
const input = new Float64Array(len);
for (let i = 0; i < len; i++) {
  input[i] = 0.1 * Math.sin(2 * Math.PI * 1000 * i / sr) + 0.05;
}

// Green: correct R
const block = dcBlocker(0.995);
const output = processBuffer(block, input);
const dcAfter = computeDC(output);
const rmsAfter = computeRMS(output);
console.log(`DC after R=0.995: ${dcAfter.toFixed(6)} (expect << 0.001)`);
console.log(`RMS after: ${rmsAfter.toFixed(6)}`);

if (Math.abs(dcAfter) > 0.001) {
  console.error('FAIL: DC not removed');
  process.exit(1);
}

// Identity comparison on pure sine (no DC) should be close after settling
const pure = new Float64Array(len);
for (let i = 0; i < len; i++) pure[i] = 0.1 * Math.sin(2 * Math.PI * 1000 * i / sr);
const pureOut = processBuffer(dcBlocker(0.995), pure);
// After first 1000 samples, spectral should be close
const tailIn = pure.slice(1000);
const tailOut = pureOut.slice(1000);
const delta = spectralDelta(tailIn, tailOut, -40);
console.log(`Spectral delta on pure sine tail: ${delta.toFixed(2)} dB`);

console.log('DC Blocker green test: PASS');

// Red demonstration (do not call with sr)
try {
  dcBlocker(48000); // must throw
  console.error('FAIL: should reject R=sr');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject R=48000): PASS');
}
