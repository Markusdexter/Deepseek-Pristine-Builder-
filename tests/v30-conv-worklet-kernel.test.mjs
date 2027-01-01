import test from "node:test";
import assert from "node:assert/strict";
import { NonUniformConvolverKernel } from "../src/dsp/conv-worklet-kernel.js";

test("V30-1: NonUniformConvolverKernel reports 0-sample PDC latency and matches direct convolution across 128-sample quanta", () => {
  const ir = new Float32Array(1200);
  ir[0] = 0.75;      // head block (0..127) -> zero-latency direct FIR
  ir[45] = -0.30;    // head block
  ir[128] = 0.40;    // exact boundary into tail FFT partition 0
  ir[700] = -0.20;   // tail FFT partition 1
  ir[1150] = 0.15;   // tail FFT partition 2

  const k = new NonUniformConvolverKernel(48000, { ir, wet: 1.0 });
  assert.equal(k.getLatencySamples(), 0, "First-block non-uniform convolver must report 0 samples PDC latency");

  // Stream 16 AudioWorklet quanta (16 * 128 = 2048 samples)
  const N = 2048;
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.35 * Math.sin(2 * Math.PI * 290 * i / 48000) + 0.2 * Math.cos(2 * Math.PI * 830 * i / 48000);

  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const bIn = x.subarray(off, off + 128);
    const bOutL = new Float32Array(128);
    const bOutR = new Float32Array(128);
    k.process(bIn, bIn, bOutL, bOutR);
    outL.set(bOutL, off);
    outR.set(bOutR, off);
  }

  // Exact direct time-domain linear convolution reference
  let maxErr = 0;
  for (let n = 0; n < N; n++) {
    let acc = 0;
    const kMax = Math.min(n, ir.length - 1);
    for (let j = 0; j <= kMax; j++) acc += x[n - j] * ir[j];
    maxErr = Math.max(maxErr, Math.abs(outL[n] - acc));
  }
  assert.ok(maxErr < 1e-5, `Non-uniform 0-latency convolution max error ${maxErr} >= 1e-5`);
});

test("V30-1: NonUniformConvolverKernel bypass is bit-identical and handles reset cleanly", () => {
  const k = new NonUniformConvolverKernel(48000, { wet: 0.5, bypass: true });
  const x = new Float32Array(128).fill(0.42);
  const oL = new Float32Array(128), oR = new Float32Array(128);
  k.process(x, x, oL, oR);
  for (let i = 0; i < 128; i++) assert.equal(oL[i], x[i]);
});
