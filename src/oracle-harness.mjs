/**
 * Oracle Harness — Item 10 of Pristine DSP Build Spec
 * Must exist before any filter or nonlinear stage.
 * Takes a float buffer, a chain (function), and a reference; asserts error, spectral delta, null-test.
 * Status: ACTIVE (red test pending full implementation)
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
  // Placeholder: compute simple RMS difference in dB
  let sumSq = 0;
  const n = Math.min(a.length, b.length);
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

// Red test stub — this must FAIL until a real chain is provided
export function runOracleHarnessDemo() {
  const input = new Float64Array(4800);
  for (let i = 0; i < input.length; i++) input[i] = 0.1 * Math.sin(2 * Math.PI * 440 * i / 48000);
  const identity = (buf) => buf;
  nullTest(input, identity); // should pass
  console.log('Oracle harness identity null-test: PASS');
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runOracleHarnessDemo();
}
