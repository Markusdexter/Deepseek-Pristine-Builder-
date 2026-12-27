/**
 * LR4 Crossover — Item 19
 * Linkwitz-Riley 4th order: two cascaded Butterworth 2nd-order sections.
 * Low and high bands each -6 dB at fc; sum is flat magnitude (all-pass phase).
 * Uses RBJ biquads with Q = 1/sqrt(2).
 * fc clamped via underlying RBJ.
 */
import { rbjLowpass, rbjHighpass, createBiquad } from './rbj-biquad.mjs';

const BUTTER_Q = 1 / Math.SQRT2;

export function createLR4(sr, fc) {
  if (sr <= 0 || fc <= 0) throw new Error('invalid sr/fc');
  // Two stages for LR4
  const lp1 = createBiquad(rbjLowpass(fc, BUTTER_Q, sr));
  const lp2 = createBiquad(rbjLowpass(fc, BUTTER_Q, sr));
  const hp1 = createBiquad(rbjHighpass(fc, BUTTER_Q, sr));
  const hp2 = createBiquad(rbjHighpass(fc, BUTTER_Q, sr));

  return function process(x) {
    // Cascade for low
    const low = lp2(lp1(x));
    // Cascade for high
    const high = hp2(hp1(x));
    return { low, high, sum: low + high };
  };
}

export function processLR4Buffer(lr4Process, input) {
  const n = input.length;
  const low = new Float64Array(n);
  const high = new Float64Array(n);
  const sum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = lr4Process(input[i]);
    low[i] = r.low;
    high[i] = r.high;
    sum[i] = r.sum;
  }
  return { low, high, sum };
}
