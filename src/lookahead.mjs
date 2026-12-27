/**
 * Lookahead delay stage — DSP item 27.
 *
 * The detector/control path remains undelayed. Pass its current smoothed
 * linear gain into processSample/processBlock; that gain is applied to the
 * audio sample delayed by exactly delaySamples. This makes the control lead
 * the audio by the configured lookahead interval.
 *
 * Realtime contract:
 * - Delay storage is allocated once by createLookahead().
 * - processSample() performs no allocation.
 * - processBlock() requires caller-owned output storage and performs no allocation.
 * - Invalid runtime samples/controls fail closed to zero and increment a counter.
 *
 * The stage intentionally does not own a detector or smoother. Compose it with
 * the existing detector, gain-computer and ballistics modules.
 */

const MAX_SAMPLE_RATE = 384000;
const MAX_LOOKAHEAD_MS = 250;

function isTypedArray(value) {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

/**
 * @param {number} sampleRate Samples per second, in (0, 384000].
 * @param {number} lookaheadMs Delay in milliseconds, in [0, 250].
 */
export function createLookahead(sampleRate = 48000, lookaheadMs = 5) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleRate > MAX_SAMPLE_RATE) {
    throw new RangeError('sampleRate must be finite and in (0, 384000]');
  }
  if (!Number.isFinite(lookaheadMs) || lookaheadMs < 0 || lookaheadMs > MAX_LOOKAHEAD_MS) {
    throw new RangeError('lookaheadMs must be finite and in [0, 250]');
  }

  const delaySamples = Math.round(sampleRate * lookaheadMs / 1000);
  const delay = new Float64Array(delaySamples);
  let writeIndex = 0;
  let invalidCount = 0;

  function processSample(inputSample, smoothedGain = 1) {
    const validInput = Number.isFinite(inputSample);
    const validGain = Number.isFinite(smoothedGain) && smoothedGain >= 0;

    let delayedSample;
    if (delaySamples === 0) {
      delayedSample = validInput ? inputSample : 0;
    } else {
      delayedSample = delay[writeIndex];
      delay[writeIndex] = validInput ? inputSample : 0;
      writeIndex++;
      if (writeIndex === delaySamples) writeIndex = 0;
    }

    if (!validInput || !validGain) {
      invalidCount++;
      return 0;
    }

    const output = delayedSample * smoothedGain;
    if (!Number.isFinite(output)) {
      invalidCount++;
      return 0;
    }
    return output;
  }

  /**
   * Process a block into caller-owned output memory.
   * gains may be one scalar or a typed array with one gain per input sample.
   */
  function processBlock(input, gains, output) {
    if (!isTypedArray(input) || !isTypedArray(output)) {
      throw new TypeError('input and output must be typed arrays');
    }
    if (input.length !== output.length) {
      throw new RangeError('input and output lengths must match');
    }
    if (typeof gains !== 'number' && !isTypedArray(gains)) {
      throw new TypeError('gains must be a finite scalar or typed array');
    }
    if (typeof gains !== 'number' && gains.length !== input.length) {
      throw new RangeError('gain array length must match input length');
    }

    for (let i = 0; i < input.length; i++) {
      output[i] = processSample(input[i], typeof gains === 'number' ? gains : gains[i]);
    }
    return output;
  }

  function reset() {
    delay.fill(0);
    writeIndex = 0;
  }

  return {
    processSample,
    processBlock,
    reset,
    getDelaySamples() { return delaySamples; },
    getLookaheadMs() { return delaySamples / sampleRate * 1000; },
    getSampleRate() { return sampleRate; },
    getInvalidCount() { return invalidCount; }
  };
}
