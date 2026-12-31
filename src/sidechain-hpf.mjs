/**
 * Sidechain HPF — Item 28
 * High-pass filter applied to the detector path before the gain computer.
 * Prevents low-frequency energy (kick, bass) from triggering compression/pumping.
 * Typical cutoff: 100–200 Hz, Q ≈ 0.707 (Butterworth).
 * HARD: this filter is ONLY on the sidechain/detector; main audio path is untouched.
 */
import { rbjHighpass } from './rbj-biquad.mjs';

export function createSidechainHPF(fc = 150, Q = 0.707, sampleRate = 48000) {
  if (fc <= 0 || Q <= 0 || sampleRate <= 0) {
    throw new Error('fc, Q, sampleRate must be > 0');
  }
  if (fc < 20 || fc > 500) {
    console.warn(`Sidechain HPF fc=${fc}Hz outside typical 100-200 range`);
  }
  const coeffs = rbjHighpass(fc, Q, sampleRate);
  // Direct Form I state
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const { b0, b1, b2, a1, a2 } = coeffs; // a0 normalized to 1

  return {
    process(x) {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      return y;
    },
    processBuffer(input) {
      const out = new Float64Array(input.length);
      for (let i = 0; i < input.length; i++) {
        out[i] = this.process(input[i]);
      }
      return out;
    },
    reset() {
      x1 = x2 = y1 = y2 = 0;
    },
    getFc() { return fc; },
    getQ() { return Q; },
    getSampleRate() { return sampleRate; }
  };
}

/**
 * Convenience: apply HPF to a buffer (creates temporary instance).
 */
export function applySidechainHPF(input, fc = 150, Q = 0.707, sampleRate = 48000) {
  const hpf = createSidechainHPF(fc, Q, sampleRate);
  return hpf.processBuffer(input);
}
