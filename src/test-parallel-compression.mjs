/**
 * Parallel Compression oracle tests — Item 29
 * Green:
 *  - mix=0 → output identical to input (identity / bypass)
 *  - mix=1 → fully wet (compressed) path
 *  - intermediate mix is linear combination
 *  - heavy compression reduces peak on loud signal while dry preserves it
 * Red:
 *  - mix outside [0,1] rejected
 *  - ratio < 1 rejected
 */
import { createParallelCompressor, mixParallel } from './parallel-compression.mjs';

const sr = 48000;

function genSine(freq, durationSec, amp = 1.0) {
  const n = Math.floor(durationSec * sr);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  }
  return out;
}

function peak(buf) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
  return m;
}

function nearlyEqual(a, b, tol = 1e-6) {
  return Math.abs(a - b) < tol;
}

// --- Green: mix=0 is identity ---
const comp0 = createParallelCompressor({ mix: 0, thresholdDb: -6, ratio: 10, sampleRate: sr });
const sine = genSine(440, 0.2, 0.8);
const out0 = comp0.processBuffer(sine);
let identityOk = true;
for (let i = 0; i < sine.length; i++) {
  if (!nearlyEqual(sine[i], out0[i], 1e-8)) { identityOk = false; break; }
}
console.log('mix=0 identity green:', identityOk ? 'PASS' : 'FAIL');
if (!identityOk) process.exit(1);

// --- Green: mix=1 is pure wet (compressed) ---
const comp1 = createParallelCompressor({ mix: 1, thresholdDb: -12, ratio: 8, sampleRate: sr });
const loud = genSine(100, 0.3, 0.9);
const out1 = comp1.processBuffer(loud);
const peakIn = peak(loud);
const peakOut = peak(out1);
console.log(`mix=1 peak reduction: ${peakIn.toFixed(3)} → ${peakOut.toFixed(3)}`);
if (peakOut >= peakIn * 0.95) {
  console.error('FAIL: mix=1 did not compress');
  process.exit(1);
}
console.log('mix=1 full wet compression green: PASS');

// --- Green: intermediate mix is linear combination ---
const dry = genSine(220, 0.1, 0.5);
const wet = dry.map(x => x * 0.3); // pretend compressed
const mixed = mixParallel(dry, wet, 0.4);
const expected = dry.map((d, i) => 0.6 * d + 0.4 * wet[i]);
let mixOk = true;
for (let i = 0; i < dry.length; i++) {
  if (!nearlyEqual(mixed[i], expected[i], 1e-9)) { mixOk = false; break; }
}
console.log('linear mix green:', mixOk ? 'PASS' : 'FAIL');
if (!mixOk) process.exit(1);

// --- Green: typical New York style (mix ~0.3–0.5) preserves more transient than full wet ---
const ny = createParallelCompressor({ mix: 0.35, thresholdDb: -10, ratio: 6, sampleRate: sr });
const impulseLike = new Float64Array(sr * 0.05);
impulseLike[100] = 0.95;
const nyOut = ny.processBuffer(impulseLike);
const fullWet = createParallelCompressor({ mix: 1.0, thresholdDb: -10, ratio: 6, sampleRate: sr });
const fullOut = fullWet.processBuffer(impulseLike);
console.log(`NY mix peak: ${peak(nyOut).toFixed(3)} vs full wet: ${peak(fullOut).toFixed(3)}`);
if (peak(nyOut) <= peak(fullOut)) {
  console.error('FAIL: NY mix should preserve more peak than full wet');
  process.exit(1);
}
console.log('NY-style transient preservation green: PASS');

// --- Red tests ---
try {
  createParallelCompressor({ mix: -0.1 });
  console.error('FAIL: should reject mix < 0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject mix<0): PASS');
}

try {
  createParallelCompressor({ mix: 1.5 });
  console.error('FAIL: should reject mix > 1');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject mix>1): PASS');
}

try {
  createParallelCompressor({ ratio: 0.5 });
  console.error('FAIL: should reject ratio < 1');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject ratio<1): PASS');
}

console.log('\nParallel compression oracles: ALL PASS');
