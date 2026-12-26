/**
 * RBJ Biquad Core — Item 11
 * Coefficient generation and Direct Form I processing for LPF, HPF, peaking, etc.
 * Coefficients per Audio-EQ-Cookbook (Bristow-Johnson).
 * All functions pure; process is stateful per instance.
 */

export function rbjLowpass(f0, Q, sr) {
  if (f0 <= 0 || Q <= 0 || sr <= 0) throw new Error('invalid params');
  const w0 = 2 * Math.PI * f0 / sr;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Q);
  const b0 = (1 - cosw0) / 2;
  const b1 = 1 - cosw0;
  const b2 = (1 - cosw0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosw0;
  const a2 = 1 - alpha;
  return normalize([b0, b1, b2, a0, a1, a2]);
}

export function rbjHighpass(f0, Q, sr) {
  if (f0 <= 0 || Q <= 0 || sr <= 0) throw new Error('invalid params');
  const w0 = 2 * Math.PI * f0 / sr;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Q);
  const b0 = (1 + cosw0) / 2;
  const b1 = -(1 + cosw0);
  const b2 = (1 + cosw0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosw0;
  const a2 = 1 - alpha;
  return normalize([b0, b1, b2, a0, a1, a2]);
}

export function rbjPeaking(f0, Q, gainDb, sr) {
  if (f0 <= 0 || Q <= 0 || sr <= 0) throw new Error('invalid params');
  const A = Math.pow(10, gainDb / 40);
  const w0 = 2 * Math.PI * f0 / sr;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Q);
  const b0 = 1 + alpha * A;
  const b1 = -2 * cosw0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosw0;
  const a2 = 1 - alpha / A;
  return normalize([b0, b1, b2, a0, a1, a2]);
}

function normalize(coeffs) {
  const [b0, b1, b2, a0, a1, a2] = coeffs;
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0
  };
}

export function createBiquad(coeffs) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return function process(x) {
    const y = coeffs.b0 * x + coeffs.b1 * x1 + coeffs.b2 * x2
            - coeffs.a1 * y1 - coeffs.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

export function processBuffer(processFn, input) {
  const out = new Float64Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = processFn(input[i]);
  return out;
}
