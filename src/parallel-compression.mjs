/**
 * Parallel Compression — Item 29
 * y = (1 - mix) * dry + mix * compressed
 * Dry path preserves transients; wet path adds density from heavy compression.
 * Mix ∈ [0, 1]. mix=0 → identity (bypass); mix=1 → full wet.
 * Uses peak detector + gain computer + ballistics for the wet path.
 * HARD: main (dry) path is never filtered or delayed beyond the compressor's internal state;
 * invalid mix/threshold/ratio rejected.
 */
import { createPeakDetector } from './peak-detector.mjs';
import { computeGainDb, dbToLin, linToDb } from './gain-computer.mjs';
import { createBallistics } from './ballistics.mjs';

export function createParallelCompressor({
  mix = 0.5,
  thresholdDb = -18,
  ratio = 4,
  attackTau = 0.005,
  releaseTau = 0.1,
  sampleRate = 48000
} = {}) {
  if (mix < 0 || mix > 1) throw new Error('mix must be in [0, 1]');
  if (ratio < 1) throw new Error('ratio must be >= 1');
  if (attackTau <= 0 || releaseTau <= 0 || sampleRate <= 0) {
    throw new Error('taus and sampleRate must be > 0');
  }

  const detector = createPeakDetector(releaseTau, sampleRate);
  const ballistics = createBallistics(attackTau, releaseTau, sampleRate);

  return {
    process(x) {
      // Dry is the original sample
      const dry = x;

      // Detector on absolute peak
      const env = detector.process(x);
      const levelDb = linToDb(env + 1e-12);
      const targetGainDb = computeGainDb(levelDb, thresholdDb, ratio, 0);
      const smoothedGainDb = ballistics.process(targetGainDb);
      const gainLin = dbToLin(smoothedGainDb);
      const wet = x * gainLin;

      return (1 - mix) * dry + mix * wet;
    },

    processBuffer(input) {
      const out = new Float64Array(input.length);
      for (let i = 0; i < input.length; i++) {
        out[i] = this.process(input[i]);
      }
      return out;
    },

    reset() {
      detector.reset();
      ballistics.reset();
    },

    getMix() { return mix; },
    setMix(m) {
      if (m < 0 || m > 1) throw new Error('mix must be in [0, 1]');
      mix = m;
    },
    getThresholdDb() { return thresholdDb; },
    getRatio() { return ratio; },
    getSampleRate() { return sampleRate; }
  };
}

/**
 * Convenience static mix function for already-compressed buffer.
 */
export function mixParallel(dry, compressed, mix) {
  if (mix < 0 || mix > 1) throw new Error('mix must be in [0, 1]');
  if (dry.length !== compressed.length) throw new Error('buffers must be same length');
  const out = new Float64Array(dry.length);
  for (let i = 0; i < dry.length; i++) {
    out[i] = (1 - mix) * dry[i] + mix * compressed[i];
  }
  return out;
}
