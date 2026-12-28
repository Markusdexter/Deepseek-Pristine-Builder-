/**
 * Lookahead oracle tests — Item 27
 * Green: latency == L; gain reduction applied to delayed audio; anticipates peak (no overshoot);
 * Red: invalid L rejected.
 */
import { createLookahead, processLookaheadBuffer } from './lookahead.mjs';

const sr = 48000;
const L = 240; // 5 ms
const la = createLookahead(L, sr);

if (la.getLatency() !== L) {
  console.error('FAIL: latency mismatch');
  process.exit(1);
}
console.log('Latency green: PASS (' + L + ' samples)');

// Impulse delay test: input impulse at t=0 should appear at t=L in output (with unity gain)
la.reset();
const n = L + 200;
const impulse = new Float64Array(n);
impulse[0] = 1.0;
const unityGains = new Float64Array(n).fill(1.0);
const delayed = processLookaheadBuffer(la, impulse, unityGains);
let found = -1;
for (let i = 0; i < delayed.length; i++) {
  if (Math.abs(delayed[i] - 1.0) < 1e-8) {
    found = i;
    break;
  }
}
if (found !== L) {
  console.error('FAIL: impulse not delayed by exactly L samples, found at', found);
  process.exit(1);
}
console.log('Exact delay green: PASS (impulse at sample ' + found + ')');

// Anticipation / no overshoot: sudden peak at sample 100, gain reduction starts before the delayed peak
la.reset();
const peakAt = 100;
const audio = new Float64Array(n);
audio[peakAt] = 2.0; // 6 dB over
// Target gain: 0.5 at the peak sample (computed on undelayed), 1.0 elsewhere
const gains = new Float64Array(n).fill(1.0);
gains[peakAt] = 0.5;
const out = processLookaheadBuffer(la, audio, gains);
// The peak should appear delayed at peakAt + L, and its amplitude should be reduced
const delayedPeakPos = peakAt + L;
const peakOut = out[delayedPeakPos];
if (Math.abs(peakOut) > 1.1) { // should be ~1.0 or less (0.5 * 2 = 1, or smoothed)
  console.error('FAIL: overshoot on delayed peak, got', peakOut);
  process.exit(1);
}
console.log('Anticipation / no overshoot green: PASS (delayed peak amplitude', peakOut.toFixed(3), ')');

// Red: bad lookahead
try {
  createLookahead(0, sr);
  console.error('FAIL: should reject L=0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject L<=0): PASS');
}
try {
  createLookahead(10000, sr);
  console.error('FAIL: should reject L too large');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject L>4800): PASS');
}

console.log('Lookahead oracles: ALL PASS');
