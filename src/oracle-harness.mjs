/**
 * Oracle Harness — Item 10 of Pristine DSP Build Spec
 * Must exist before any filter or nonlinear stage.
 * Takes a float buffer, a chain (function), and a reference; asserts error, spectral delta, null-test.
 * Status: GREEN for identity; RED for mutation.
 */

function assertFiniteScalar(value, label) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`Oracle input ${label} must be a finite number; received ${value}`);
  }
}

function assertTolerance(tol, label = 'tolerance') {
  if (!Number.isFinite(tol) || tol < 0) {
    throw new RangeError(`Oracle ${label} must be a finite non-negative number; received ${tol}`);
  }
}

function assertFiniteNonEmptyBuffer(buffer, label) {
  const isArray = Array.isArray(buffer);
  const isTypedArray = ArrayBuffer.isView(buffer) && !(buffer instanceof DataView);
  if (!isArray && !isTypedArray) {
    throw new TypeError(`Oracle ${label} must be an Array or typed array`);
  }
  if (buffer.length === 0) {
    throw new RangeError(`Oracle ${label} must not be empty`);
  }
  for (let i = 0; i < buffer.length; i++) {
    if (!Number.isFinite(buffer[i])) {
      throw new TypeError(`Oracle ${label} sample ${i} must be finite; received ${buffer[i]}`);
    }
  }
}

function assertComparableBuffers(actual, expected) {
  assertFiniteNonEmptyBuffer(actual, 'actual buffer');
  assertFiniteNonEmptyBuffer(expected, 'expected buffer');
  if (actual.length !== expected.length) {
    throw new RangeError(`Oracle buffers must have equal lengths; actual=${actual.length} expected=${expected.length}`);
  }
}

export function assertClose(actual, expected, tol = 1e-6, msg = '') {
  assertFiniteScalar(actual, 'actual');
  assertFiniteScalar(expected, 'expected');
  assertTolerance(tol);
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
  if (!buf || buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

export function computePeak(buf) {
  if (!buf || buf.length === 0) return 0;
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

export function spectralDelta(a, b, maxDb = -60) {
  // RMS difference in dB as proxy for spectral delta (full FFT later).
  assertComparableBuffers(a, b);
  assertFiniteScalar(maxDb, 'maximum dB threshold');
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  const rms = Math.sqrt(sumSq / a.length);
  const db = 20 * Math.log10(Math.max(rms, 1e-12));
  if (!Number.isFinite(db)) {
    throw new RangeError('Oracle spectral delta is not finite');
  }
  if (db > maxDb) {
    throw new Error(`Spectral delta fail: ${db.toFixed(1)} dB > ${maxDb} dB`);
  }
  return db;
}

export function errorMetric(actual, expected, tol = 1e-5) {
  assertComparableBuffers(actual, expected);
  assertTolerance(tol);
  let maxErr = 0;
  for (let i = 0; i < actual.length; i++) {
    const e = Math.abs(actual[i] - expected[i]);
    if (e > maxErr) maxErr = e;
  }
  if (maxErr > tol) throw new Error(`Error metric fail: max=${maxErr} > ${tol}`);
  return maxErr;
}

export function runOracle(input, chain, reference = null) {
  const output = chain(input.slice());
  if (reference !== null && reference !== undefined) {
    errorMetric(output, reference);
    spectralDelta(output, reference);
  }
  return output;
}

export function runOracleHarnessDemo() {
  const input = new Float64Array(48000);
  for (let i = 0; i < input.length; i++) input[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 48000);
  const identity = x => x.slice();
  const mutator = x => x.map(v => v * 1.01);

  try {
    nullTest(input, identity);
    console.log('Oracle GREEN: identity null-test PASS');
  } catch (e) {
    console.error('Unexpected fail on identity:', e.message);
    return false;
  }

  // Red: mutator must fail
  try {
    runOracle(input, mutator, input);
    console.error('Oracle RED fail: mutator should have thrown');
    return false;
  } catch (e) {
    console.log('Oracle RED: mutation correctly rejected —', e.message);
  }

  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ok = runOracleHarnessDemo();
  process.exit(ok ? 0 : 1);
}
