import test from "node:test";
import assert from "node:assert/strict";
import {
  SchroederReverbKernel,
  MoorerReverbKernel,
  computeChainLatencySamples,
  LatencyCompensator,
  estimateSubsampleDelay,
  alignBufferFractionalDelay,
} from "../src/dsp/reverbs-alignment-v15.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

test("Algo #44: SchroederReverbKernel (4 parallel combs + 2 series allpasses) decays smoothly & passes bypass null-test", () => {
  const sr = 48000;
  const rev = new SchroederReverbKernel(sr);
  rev.setParams({ bypass: false, decay: 0.78, wet: 1.0, dry: 0.0 });
  const n = sr; // 1 s impulse response
  const L = new Float32Array(n), R = new Float32Array(n);
  L[0] = 1.0; R[0] = 1.0;
  rev.process([L, R], n);
  let early = 0, late = 0;
  for (let i = 1000; i < 12000; i++) early += L[i] * L[i];
  for (let i = 36000; i < 48000; i++) late += L[i] * L[i];
  assert.ok(early > 1e-4, "Schroeder reverb must generate dense early energy");
  assert.ok(early > late * 4, "Schroeder reverb tail must decay over time");

  // Bypass null-test
  rev.reset();
  rev.setParams({ bypass: true });
  const bL = new Float32Array(128), bR = new Float32Array(128);
  for (let i = 0; i < 128; i++) { bL[i] = Math.sin(0.1 * i); bR[i] = Math.cos(0.1 * i); }
  const bL0 = bL.slice(), bR0 = bR.slice();
  rev.process([bL, bR], 128);
  for (let i = 0; i < 128; i++) { assert.equal(bL[i], bL0[i]); assert.equal(bR[i], bR0[i]); }
});

test("Algo #45: MoorerReverbKernel has early reflections < 80 ms, pre-delay >= 20 ms & HF-damped comb tail", () => {
  const sr = 48000;
  const moorer = new MoorerReverbKernel(sr);
  moorer.setParams({ bypass: false, predelayMs: 22, decay: 0.82, damping: 0.55, wet: 1.0, dry: 0.0 });
  const n = sr;
  const L = new Float32Array(n), R = new Float32Array(n);
  L[0] = 1.0; R[0] = 1.0;
  moorer.process([L, R], n);

  // Zero energy in first 20 ms (Rule 5.2)
  let preE = 0;
  for (let i = 0; i < Math.floor(0.020 * sr); i++) preE += L[i] * L[i];
  assert.equal(preE, 0, "Moorer pre-delay must keep first 20 ms silent");

  // Early reflections arrive between 22 ms and 80 ms (Rule 5.1)
  let erE = 0;
  for (let i = Math.floor(0.022 * sr); i < Math.floor(0.080 * sr); i++) erE += L[i] * L[i];
  assert.ok(erE > 1e-3, "Moorer early reflections must arrive < 80 ms");

  // Damped combs: low-frequency energy persists longer than high-frequency energy in late tail
  let diffSq = 0, sumSq = 0;
  for (let i = Math.floor(0.3 * sr); i < Math.floor(0.6 * sr); i++) {
    const d = L[i] - L[i - 1];
    diffSq += d * d;
    sumSq += L[i] * L[i];
  }
  const hfRatio = diffSq / (sumSq + 1e-24);
  assert.ok(hfRatio < 0.8, `damped comb tail should be low-pass dark (hfRatio < 0.8), got ${hfRatio.toFixed(3)}`);
});

test("Algo #89: computeChainLatencySamples & LatencyCompensator align parallel tracks to exact sample", () => {
  const kLin = createKernel("tptsvf", 48000);
  kLin.setParams({ mode: "linphase_lp", cutoffHz: 2000 });
  const kZero = createKernel("tilteq", 48000);
  assert.equal(computeChainLatencySamples([kLin, kZero]), 64);

  const comp = new LatencyCompensator([64, 0]);
  assert.deepEqual(comp.getTrackDelays(), [0, 64]);
  const t0 = new Float32Array(256); t0[80] = 1.0; // already delayed by 64 (impulse at 16 + 64 = 80)
  const t1 = new Float32Array(256); t1[16] = 1.0; // zero-latency track (impulse at 16)
  comp.alignTracks([t0, t1]);
  assert.equal(t0[80], 1.0);
  assert.equal(t1[80], 1.0, "zero-latency track must be aligned to sample 80");
});

test("Algo #100: Universal bypass null-test across EVERY registered processor in DSP_INSERT_TYPES", () => {
  const sr = 48000;
  assert.ok(DSP_INSERT_TYPES.length >= 18, `expected >= 18 registered DSP types, got ${DSP_INSERT_TYPES.length}`);
  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, sr);
    k.setBypass(true);
    k.snapBypass();
    const lat = k.latencySamples || 0;
    const L = new Float32Array(128), R = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      L[i] = 0.5 * Math.sin(0.11 * i) + 0.25 * Math.cos(0.37 * i);
      R[i] = 0.4 * Math.cos(0.17 * i) - 0.3 * Math.sin(0.29 * i);
    }
    const L0 = L.slice(), R0 = R.slice();
    k.process([L, R], 128);
    for (let i = lat; i < 128; i++) {
      assert.equal(L[i], L0[i - lat], `Algo #100 null-test failed on ${type} L[${i}] (lat=${lat})`);
      assert.equal(R[i], R0[i - lat], `Algo #100 null-test failed on ${type} R[${i}] (lat=${lat})`);
    }
  }
});

test("BP-2: Cross-correlation & 4-point Lagrange fractional delay align signals to < 0.1 sample accuracy", () => {
  const sr = 48000;
  const n = 4096;
  const ref = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Band-limited pulse burst centered near sample 1000
    const env = Math.exp(-Math.pow((i - 1000) / 120, 2));
    ref[i] = env * (0.6 * Math.sin((2 * Math.PI * 500 * i) / sr) + 0.4 * Math.sin((2 * Math.PI * 1700 * i) / sr));
  }
  const trueShift = 17.35; // fractional sample shift
  const shifted = alignBufferFractionalDelay(ref, trueShift);
  const est = estimateSubsampleDelay(ref, shifted, 64);
  assert.ok(Math.abs(est.delaySamples - trueShift) < 0.1,
    `expected subsample delay within 0.1 samples of ${trueShift}, got ${est.delaySamples.toFixed(4)}`);
  assert.ok(est.correlation > 0.99, `expected correlation > 0.99, got ${est.correlation.toFixed(4)}`);
});
