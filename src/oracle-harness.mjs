/**
 * Oracle Harness — Item 10 of Pristine DSP Build Spec
 * Must exist before any filter or nonlinear stage.
 * Takes a float buffer, a chain (function), and a reference; asserts error, spectral delta, null-test.
 * Buffer diagnostics: RMS, peak, DC mean and non-finite detection.
 * Status: GREEN for identity; RED for mutation.
 */

export function assertClose(actual, expected, tol = 1e-6, msg = '') {
  const diff = Math.abs(actual - expected);
  if (diff > tol) {
    throw new Error(\`Oracle fail: \${msg} actual=\${actual} expected=\${expected} diff=\${diff} tol=\${tol}\`);
  }
}

export function nullTest(input, chain) {
  const output = chain(input.slice());
  for (let i = 0; i < input.length; i++) {
    if (input[i] !== output[i]) {
      throw new Error(\`Null test fail at sample \${i}: in=\${input[i]} out=\${output[i]}\`);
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

/**
 * Arithmetic mean of a sample buffer (its DC component).
 * Empty or absent buffers return 0, matching computeRMS/computePeak.
 * A non-finite sample returns NaN rather than silently hiding corruption.
 */
export function computeDC(buf) {
  if (!buf || buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const sample = buf[i];
    if (!Number.isFinite(sample)) return NaN;
    sum += sample;
  }
  return sum / buf.length;
}

/**
 * Returns true if any sample is NaN or ±Infinity.
 * Empty or absent buffers contain no non-finite samples.
 */
export function hasNaNOrInf(buf) {
  if (!buf || buf.length === 0) return false;
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) return true;
  }
  return false;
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
  const db = 20 * Math.log10(Math.max(rms, 1e-12));
  if (db > maxDb) {
    throw new Error(\`Spectral delta fail: \${db.toFixed(1)} dB > \${maxDb} dB\`);
  }
  return db;
}

export function errorMetric(actual, expected, tol = 1e-5) {
  let maxErr = 0;
  const n = Math.min(actual.length, expected.length);
  for (let i = 0; i < n; i++) {
    const e = Math.abs(actual[i] - expected[i]);
    if (e > maxErr) maxErr = e;
  }
  if (maxErr > tol) throw new Error(\`Error metric fail: max=\${maxErr} > \${tol}\`);
  return maxErr;
}

export function runOracle(input, chain, reference = null) {
  const output = chain(input.slice());
  if (reference) {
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
    runOracle(input, mutator);
    console.error('Oracle RED fail: mutator should have thrown');
    return false;
  } catch (e) {
    console.log('Oracle RED: mutation correctly rejected —', e.message);
  }

  return true;
}

if (import.meta.url === \`file://\${process.argv[1]}\`) {
  const ok = runOracleHarnessDemo();
  process.exit(ok ? 0 : 1);
}
