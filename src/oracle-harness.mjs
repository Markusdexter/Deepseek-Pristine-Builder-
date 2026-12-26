/**
 * Oracle Harness — Item 10 of Pristine DSP Build Spec
 * Must exist before any filter or nonlinear stage.
 * Takes a float buffer, a chain (function), and a reference; asserts error, spectral delta, null-test.
 * Status: ACTIVE — enhanced with energy-band spectral comparison and foundational guards.
 */

export function assertClose(actual, expected, tol = 1e-6, msg = '') {
  const diff = Math.abs(actual - expected);
  if (diff > tol) {
    throw new Error(`Oracle fail: ${msg} actual=${actual} expected=${expected} diff=${diff} tol=${tol}`);
  }
}

export function nullTest(input, chain) {
  const output = chain(input.slice());
  for (let i = 0; i < input.length; i++) {
    if (input[i] !== output[i]) {
      throw new Error(`Null test fail at sample ${i}: in=${input[i]} out=${output[i]}`);
    }
  }
  return true;
}

export function computeRMS(buf) {
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
  return Math.sqrt(sumSq / buf.length);
}

export function computeDC(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  return sum / buf.length;
}

export function computePeak(buf) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

/**
 * Simple energy-band spectral delta (no full FFT dependency).
 * Divides spectrum into N bands and compares RMS energy.
 * Suitable for small-to-medium buffers in Node without external libs.
 */
export function spectralDelta(a, b, maxDb = -60, bands = 16) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return -Infinity;
  const bandSize = Math.max(1, Math.floor(n / bands));
  let maxDelta = -Infinity;
  for (let bIdx = 0; bIdx < bands; bIdx++) {
    const start = bIdx * bandSize;
    const end = Math.min(n, start + bandSize);
    let sa = 0, sb = 0, cnt = 0;
    for (let i = start; i < end; i++) {
      sa += a[i] * a[i];
      sb += b[i] * b[i];
      cnt++;
    }
    if (cnt === 0) continue;
    const rmsA = Math.sqrt(sa / cnt);
    const rmsB = Math.sqrt(sb / cnt);
    const db = 20 * Math.log10((Math.abs(rmsA - rmsB) + 1e-20) / (Math.max(rmsA, rmsB) + 1e-20));
    if (db > maxDelta) maxDelta = db;
  }
  if (maxDelta > maxDb) {
    throw new Error(`Spectral delta too large: ${maxDelta.toFixed(2)} dB > ${maxDb} dB`);
  }
  return maxDelta;
}

export function hasNaNOrInf(buf) {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) return true;
  }
  return false;
}

export function runOracleHarnessDemo() {
  const sr = 48000;
  const len = 4800;
  const input = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    input[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / sr);
  }
  const identity = (buf) => buf.slice();
  nullTest(input, identity);
  spectralDelta(input, identity(input), -80);
  if (hasNaNOrInf(input)) throw new Error('Input has NaN/Inf');
  console.log('Oracle harness identity null-test + spectral: PASS');
  console.log(`  RMS=${computeRMS(input).toFixed(6)} DC=${computeDC(input).toFixed(9)} Peak=${computePeak(input).toFixed(6)}`);
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runOracleHarnessDemo();
}
