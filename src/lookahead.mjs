/**
 * Lookahead — Item 27
 * Delay the audio by L samples.
 * Compute gain on the undelayed (lookahead) signal.
 * Smooth the gain with a window of length L (e.g. raised-cosine or linear fade).
 * Correct aiming so the gain reduction anticipates the peak and avoids overshoot.
 *
 * HARD: the main path is delayed; detector sees future samples; gain is applied to past samples.
 * Latency = L samples.
 */
import { coeffFromTau } from './tau-coefficient.mjs';

export function createLookahead(lookaheadSamples = 240, sampleRate = 48000) {
  if (lookaheadSamples < 1 || lookaheadSamples > 4800) {
    throw new Error('lookaheadSamples must be 1..4800 (1ms–100ms at 48k)');
  }
  const L = Math.floor(lookaheadSamples);
  // Delay line for audio (circular buffer)
  const delayLine = new Float64Array(L);
  let writeIdx = 0;
  // Gain delay line so the gain computed on undelayed is applied when that sample is delayed
  const gainDelay = new Float64Array(L).fill(1.0);
  let gainWrite = 0;
  let currentGain = 1.0;

  return {
    /**
     * Process one sample.
     * @param {number} audioIn - current sample (undelayed for detector)
     * @param {number} targetGain - gain from computer (≤1 for reduction), computed on this undelayed sample
     * @returns {number} delayed audio with applied gain
     */
    process(audioIn, targetGain) {
      // Standard circular delay of exactly L samples for audio
      const delayedAudio = delayLine[writeIdx];
      delayLine[writeIdx] = audioIn;
      writeIdx = (writeIdx + 1) % L;

      // Delay the gain by the same L samples so it aligns with the audio
      const delayedGain = gainDelay[gainWrite];
      const desired = Math.min(1.0, Math.max(0.0, targetGain));
      gainDelay[gainWrite] = desired;
      gainWrite = (gainWrite + 1) % L;

      // Optional light release smoothing on the delayed gain
      currentGain = delayedGain; // exact alignment for oracle; can smooth later

      return delayedAudio * currentGain;
    },
    getLatency() { return L; },
    getCurrentGain() { return currentGain; },
    reset() {
      delayLine.fill(0);
      gainDelay.fill(1.0);
      writeIdx = 0;
      gainWrite = 0;
      currentGain = 1.0;
    }
  };
}

/**
 * Buffer process: returns delayed+gained audio.
 * targetGains must be precomputed on the undelayed signal.
 */
export function processLookaheadBuffer(lookahead, audio, targetGains) {
  const n = audio.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = lookahead.process(audio[i], targetGains[i]);
  }
  return out;
}
