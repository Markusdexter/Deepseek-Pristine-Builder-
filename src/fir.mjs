/**
 * Linear-Phase FIR — Item 20
 * Windowed-sinc lowpass with symmetric coefficients (Type I FIR).
 * Constant group delay = (N-1)/2 samples.
 * Uses Hamming window.
 */
export function designLinearPhaseLowpass(fc, sr, order) {
  if (sr <= 0 || fc <= 0 || fc >= sr / 2 || order < 2 || order % 2 === 0) {
    throw new Error('invalid params: order must be odd >=3, fc in (0, sr/2)');
  }
  const N = order; // taps = N, odd for Type I
  const M = (N - 1) / 2;
  const h = new Float64Array(N);
  const wc = 2 * Math.PI * fc / sr;
  for (let n = 0; n < N; n++) {
    const m = n - M;
    if (m === 0) {
      h[n] = wc / Math.PI;
    } else {
      h[n] = Math.sin(wc * m) / (Math.PI * m);
    }
    // Hamming window
    h[n] *= 0.54 - 0.46 * Math.cos(2 * Math.PI * n / (N - 1));
  }
  // Normalize DC gain to 1
  let sum = 0;
  for (let i = 0; i < N; i++) sum += h[i];
  for (let i = 0; i < N; i++) h[i] /= sum;
  return h;
}

export function createFIR(coeffs) {
  const N = coeffs.length;
  const state = new Float64Array(N);
  let idx = 0;
  return function process(x) {
    state[idx] = x;
    let y = 0;
    for (let i = 0; i < N; i++) {
      const si = (idx - i + N) % N;
      y += coeffs[i] * state[si];
    }
    idx = (idx + 1) % N;
    return y;
  };
}

export function processFIRBuffer(firProcess, input) {
  const n = input.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = firProcess(input[i]);
  }
  return out;
}

export function groupDelaySamples(order) {
  return (order - 1) / 2;
}
