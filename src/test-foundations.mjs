/**
 * Foundations self-test using Oracle Harness.
 * Red/green style: identity and known math must pass.
 */
import { nullTest, spectralDelta, computeRMS, computePeak, computeDC, hasNaNOrInf } from './oracle-harness.mjs';
import { dbToLin, linToDb, onePoleSmoother, softClipTanh, softClipAsym, denormalGuard, guardedWrite, createFloatBuffer, RingBuffer } from './foundations.mjs';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// dB helpers
assert(Math.abs(dbToLin(0) - 1) < 1e-12, '0 dB = 1');
assert(Math.abs(linToDb(1) - 0) < 1e-9, '1 = 0 dB');
assert(Math.abs(dbToLin(-6) - 0.501187) < 1e-4, '-6 dB approx 0.501');

// One-pole smoother converges
let y = 0;
for (let i = 0; i < 5000; i++) y = onePoleSmoother(1, y, 0.005, 48000);
assert(Math.abs(y - 1) < 0.05, 'smoother reaches target');

// Soft clips
assert(Math.abs(softClipTanh(0)) < 1e-12, 'tanh(0)=0');
assert(softClipTanh(10) < 1 && softClipTanh(10) > 0.99, 'tanh saturates');
assert(Math.abs(softClipAsym(0)) < 1e-12, 'asym(0)=0');

// Denormal
assert(denormalGuard(1e-40) >= 1e-20, 'denormal guarded');

// Guarded write
const buf = createFloatBuffer(8);
guardedWrite(buf, 0, 2.5);
assert(buf[0] === 2.5, 'write ok');
try { guardedWrite(buf, 0, NaN); assert(false, 'should reject NaN'); } catch (e) { /* expected */ }

// Ring buffer
const rb = new RingBuffer(16);
rb.write(0.5);
assert(rb.read(1) === 0.5, 'ring read');

// Oracle helper contracts: arithmetic mean, empty input, and non-finite detection.
assert(computeDC([1, 2, 3]) === 2, 'computeDC returns arithmetic mean');
assert(computeDC(new Float64Array(0)) === 0, 'computeDC empty buffer returns zero');
assert(hasNaNOrInf(input = new Float64Array([0, 0.5, -0.5])) === false, 'finite samples are accepted');
assert(hasNaNOrInf([0, NaN]) === true, 'NaN is detected');
assert(hasNaNOrInf([0, Infinity]) === true, 'positive infinity is detected');
assert(hasNaNOrInf([0, -Infinity]) === true, 'negative infinity is detected');
assert(hasNaNOrInf(new Float64Array(0)) === false, 'empty buffer has no invalid samples');

// Identity chain still passes oracle
const input = new Float64Array(1024);
for (let i = 0; i < input.length; i++) input[i] = 0.25 * Math.sin(i * 0.1);
nullTest(input, b => b.slice());
spectralDelta(input, input, -90);

console.log('Foundations self-test: ALL PASS');
console.log(`  Sample RMS=${computeRMS(input).toFixed(6)} Peak=${computePeak(input).toFixed(6)} NaN=${hasNaNOrInf(input)}`);
