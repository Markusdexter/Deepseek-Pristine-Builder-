import test from "node:test";
import assert from "node:assert/strict";
import {
  PartitionedConvolver,
  generateSyntheticRoomIR,
  loadWavImpulseResponse
} from "../src/dsp/convolution-reverb.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";

test("V29-1: PartitionedConvolver matches exact direct linear convolution within 1e-5 across multiple partitions", () => {
  const ir = new Float32Array(1300); // spans 3 partitions of size 512
  ir[0] = 0.8;
  ir[17] = -0.35;
  ir[600] = 0.25;
  ir[1250] = -0.15;

  const x = new Float32Array(1800);
  for (let i = 0; i < x.length; i++) x[i] = 0.4 * Math.sin(2 * Math.PI * 330 * i / 48000) + 0.2 * Math.cos(2 * Math.PI * 910 * i / 48000);

  const conv = new PartitionedConvolver(ir, 512);
  const y = conv.convolve(x, { dryWet: 1.0 });
  assert.equal(y.length, x.length);

  // Reference direct convolution
  let maxErr = 0;
  for (let n = 0; n < x.length; n++) {
    let acc = 0;
    const kMax = Math.min(n, ir.length - 1);
    for (let k = 0; k <= kMax; k++) acc += x[n - k] * ir[k];
    maxErr = Math.max(maxErr, Math.abs(y[n] - acc));
  }
  assert.ok(maxErr < 1e-5, `Partitioned FFT convolution max error ${maxErr} >= 1e-5`);
});

test("V29-1: generateSyntheticRoomIR & loadWavImpulseResponse produce valid normalized IRs", () => {
  const ir = generateSyntheticRoomIR(48000, { rt60Sec: 0.6, predelayMs: 10 });
  assert.ok(ir.length >= 24000);
  assert.equal(ir[0], 0); // 10ms predelay starts silent

  const wav = encodeWavArrayBuffer({ numberOfChannels: 1, sampleRate: 48000, length: 256, getChannelData: () => ir.subarray(0, 256) }, 24, "none");
  const loaded = loadWavImpulseResponse(wav);
  assert.equal(loaded.sampleRate, 48000);
  assert.equal(loaded.channels[0].length, 256);
});
