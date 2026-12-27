/**
 * Deterministic lookahead delay oracles — DSP item 27.
 * Run: node src/test-lookahead.mjs
 */
import { createLookahead } from './lookahead.mjs';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function close(actual, expected, message, tolerance = 1e-12) {
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
    throw new Error(`${message}: expected ${expected}, received ${actual}`);
  }
}
function throws(fn, message) {
  let didThrow = false;
  try { fn(); } catch { didThrow = true; }
  assert(didThrow, message);
}

// Exact impulse latency: a three-sample delay produces three leading zeros.
{
  const stage = createLookahead(48000, 3 / 48); // exactly 3 samples
  const input = new Float64Array([1, 0, 0, 0, 0, 0]);
  const output = new Float64Array(input.length);
  stage.processBlock(input, 1, output);
  assert(stage.getDelaySamples() === 3, 'delay sample count must be exact');
  assert(output[0] === 0 && output[1] === 0 && output[2] === 0, 'delay must emit leading zeros');
  close(output[3], 1, 'impulse must emerge at sample index 3');
  assert(output[4] === 0 && output[5] === 0, 'impulse tail must remain zero');
  assert(stage.getInvalidCount() === 0, 'valid impulse must not increment invalid counter');
  console.log('Exact impulse latency: PASS (3 samples)');
}

// Undelayed gain control at t=2 applies to the audio sample from t=0.
{
  const stage = createLookahead(48000, 2 / 48);
  close(stage.processSample(1, 1), 0, 'first delayed output');
  close(stage.processSample(0, 1), 0, 'second delayed output');
  close(stage.processSample(0, 0.25), 0.25, 'lookahead gain must control prior delayed impulse');
  console.log('Undelayed control / delayed audio alignment: PASS');
}

// Ring wraparound preserves exact ordering over repeated cycles.
{
  const stage = createLookahead(48000, 2 / 48);
  const input = new Float64Array([1, 2, 3, 4, 5, 6, 7]);
  const output = new Float64Array(input.length);
  stage.processBlock(input, 1, output);
  const expected = [0, 0, 1, 2, 3, 4, 5];
  for (let i = 0; i < expected.length; i++) close(output[i], expected[i], `ring wrap sample ${i}`);
  console.log('Ring-buffer wraparound: PASS');
}

// Reset clears all queued audio and resets the ring pointer.
{
  const stage = createLookahead(48000, 2 / 48);
  stage.processSample(10, 1);
  stage.processSample(20, 1);
  stage.reset();
  close(stage.processSample(30, 1), 0, 'reset first sample');
  close(stage.processSample(40, 1), 0, 'reset second sample');
  close(stage.processSample(50, 1), 30, 'post-reset delay ordering');
  console.log('Reset / deterministic restart: PASS');
}

// Zero lookahead is a transparent immediate gain stage.
{
  const stage = createLookahead(48000, 0);
  close(stage.processSample(0.75, 0.5), 0.375, 'zero-delay gain');
  assert(stage.getDelaySamples() === 0, 'zero lookahead must allocate no delay samples');
  console.log('Zero-lookahead behavior: PASS');
}

// Invalid constructor parameters are rejected before allocating delay state.
{
  throws(() => createLookahead(0, 5), 'zero sample rate must reject');
  throws(() => createLookahead(48000, -1), 'negative lookahead must reject');
  throws(() => createLookahead(48000, 250.001), 'lookahead above cap must reject');
  throws(() => createLookahead(Infinity, 5), 'infinite sample rate must reject');
  console.log('Invalid configuration rejection: PASS');
}

// Non-finite input is replaced by silence without poisoning later ring output.
{
  const stage = createLookahead(48000, 1 / 48);
  close(stage.processSample(Number.NaN, 1), 0, 'NaN input must fail closed');
  close(stage.processSample(4, 1), 0, 'invalid input slot must contain silence');
  close(stage.processSample(5, 1), 4, 'later valid input must remain aligned');
  assert(stage.getInvalidCount() === 1, 'NaN input must increment invalid counter');
  console.log('Non-finite input rejection / recovery: PASS');
}

// Invalid gain silences the current output but still stores the current audio sample.
{
  const stage = createLookahead(48000, 1 / 48);
  close(stage.processSample(2, -1), 0, 'negative gain must fail closed');
  close(stage.processSample(3, 1), 0, 'invalid gain must not shift timeline');
  close(stage.processSample(4, 1), 3, 'valid sample after invalid gain must emerge aligned');
  assert(stage.getInvalidCount() === 1, 'invalid gain must increment counter');
  console.log('Invalid gain rejection / timeline preservation: PASS');
}

// Block processing uses caller-owned buffers and leaves source input unchanged.
{
  const stage = createLookahead(48000, 1 / 48);
  const input = new Float32Array([1, 2, 3, 4]);
  const original = Array.from(input);
  const gains = new Float32Array([1, 0.5, 0.25, 0.125]);
  const output = new Float32Array(input.length);
  const returned = stage.processBlock(input, gains, output);
  assert(returned === output, 'processBlock must return caller output buffer');
  assert(Array.from(input).every((value, i) => value === original[i]), 'input buffer must not be mutated');
  close(output[0], 0, 'block output 0');
  close(output[1], 0.5, 'block output 1');
  close(output[2], 0.5, 'block output 2');
  close(output[3], 0.375, 'block output 3');
  throws(() => stage.processBlock(input, gains, new Float32Array(2)), 'mismatched output length must reject');
  throws(() => stage.processBlock(input, new Float32Array(2), output), 'mismatched gain length must reject');
  throws(() => stage.processBlock([1, 2], 1, output), 'ordinary arrays must reject');
  console.log('Caller-owned block buffers / no input mutation: PASS');
}

// Overflow from finite operands is also rejected rather than leaking Infinity.
{
  const stage = createLookahead(48000, 0);
  close(stage.processSample(Number.MAX_VALUE, Number.MAX_VALUE), 0, 'overflowed product must fail closed');
  assert(stage.getInvalidCount() === 1, 'overflow must increment invalid counter');
  console.log('Non-finite output guard: PASS');
}

console.log('Lookahead DSP oracles: ALL PASS');
