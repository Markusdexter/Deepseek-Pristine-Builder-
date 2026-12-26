/**
 * Oracle Harness — Item 10 of Pristine DSP Build Spec
 * Must exist before any filter or nonlinear stage.
 * Takes a float buffer, a chain (function), and a reference; asserts error, spectral delta, null-test.
 * Status: GREEN for identity; RED for mutation.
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

export function spectralDelta(a, b, maxDb = -60) {
  // RMS difference in dB as proxy for spectral delta (full FFT later)
  let sumSq = 0;
  const n = Math.min(a.length, b.length);
  if (n === 0) return -Infinity;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sumSq += d * d;
  }
  const rms = Math.sqrt(sumSq / n);
  const db = 20 * Math.log10(rms + 1e-20);
  if (db > maxDb) {
    throw new Error(`Spectral delta too large: ${db.toFixed(2)} dB > ${maxDb} dB`);
  }
  return db;
}

export function errorMetric(actual, expected, tol = 1e-5) {
  let maxErr = 0;
  const n = Math.min(actual.length, expected.length);
  for (let i = 0; i < n; i++) {
    maxErr = Math.max(maxErr, Math.abs(actual[i] - expected[i]));
  }
  if (maxErr > tol) {
    throw new Error(`Error metric fail: max |actual-expected| = ${maxErr} > ${tol}`);
  }
  return maxErr;
}

/**
 * Run full oracle: null-test (identity), error, spectral delta.
 * For red/green: pass a mutating chain to expect fail.
 */
export function runOracle(input, chain, reference = null) {
  const ref = reference || input;
  nullTest(input, chain); // fails if not identity
  const out = chain(input.slice());
  errorMetric(out, ref);
  spectralDelta(out, ref);
  return { pass: true, null: true };
}

// Red/green demo
export function runOracleHarnessDemo() {
  const input = new Float64Array(4800);
  for (let i = 0; i < input.length; i++) input[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 48000);
  const identity = (buf) => buf;
  const mutator = (buf) => {
    const out = buf.slice();
    out[0] += 0.001; // mutation
    return out;
  };

  // Green: identity
  try {
    runOracle(input, identity);
    console.log('Oracle GREEN: identity passes null-test, error, spectral');
  } catch (e) {
    console.error('Unexpected fail on identity:', e.message);
    return false;
  }

  // Red: mutator must fail
  try {
    runOracle(input, mutator);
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
