/**
 * RMS Detector — Item 22
 * env = sqrt(a * x² + (1-a) * env²)
 * a = 1 - exp(-1/(τ·sr)) or from coeffFromTau.
 * Smoother than peak; ~3 dB lower on sine.
 */
import { coeffFromTau } from './peak-detector.mjs';

export function createRMSDetector(tau = 0.1, sampleRate = 48000) {
  if (tau <= 0) throw new Error('tau must be > 0');
  const a = 1 - coeffFromTau(tau, sampleRate); // smoothing factor
  let env2 = 0; // squared envelope for stability
  return {
    process(x) {
      const x2 = x * x;
      env2 = a * x2 + (1 - a) * env2;
      return Math.sqrt(Math.max(env2, 0));
    },
    getEnv() { return Math.sqrt(Math.max(env2, 0)); },
    reset() { env2 = 0; },
    getA() { return a; }
  };
}

export function processRMSBuffer(detector, input) {
  const n = input.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = detector.process(input[i]);
  }
  return out;
}
