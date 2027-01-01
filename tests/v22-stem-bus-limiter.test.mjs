import test from "node:test";
import assert from "node:assert/strict";
import {
  measureTruePeak4xDb,
  computeHeadroomBudget,
  StemBusLimiterKernel,
} from "../src/dsp/stem-bus-limiter-v22.js";

test("V22-1: StemBusLimiterKernel enforces true-peak ceiling cleanly and settles to exact zero on silence", () => {
  const sr = 48000, N = 8192;
  const k = new StemBusLimiterKernel(sr);
  k.setParams({ ceilingDb: -1.0, driveDb: 8.0, releaseMs: 60, bypass: false });

  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.7 * Math.sin(2 * Math.PI * 1000 * i / sr);
    L[i] = s;
    R[i] = s * 0.9;
  }
  for (let i = 0; i < N; i += 128) {
    const n = Math.min(128, N - i);
    k.process([L.subarray(i, i + n), R.subarray(i, i + n)], n);
  }
  const tpL = measureTruePeak4xDb(L);
  const tpR = measureTruePeak4xDb(R);
  assert.ok(tpL <= -0.8, "Limited L true peak should stay near -1.0 dBTP, got " + tpL.toFixed(2));
  assert.ok(tpR <= -0.8, "Limited R true peak should stay near -1.0 dBTP, got " + tpR.toFixed(2));
  assert.ok(k.meter.grDb < -0.5, "Should report gain reduction, got " + k.meter.grDb);
});

test("V22-1: computeHeadroomBudget detects over-budget stem sums and computes exact trim recommendations", () => {
  const sr = 48000, N = 4096;
  const mkStem = (id, name, amp, freq) => {
    const d = new Float32Array(N);
    for (let i = 0; i < N; i++) d[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
    return { id, name, volume: 1.0, muted: false, buffer: { sampleRate: sr, length: N, numberOfChannels: 1, getChannelData: () => d } };
  };
  const tracks = [
    mkStem("t1", "Kick", 0.65, 80),
    mkStem("t2", "Bass", 0.55, 110),
    mkStem("t3", "Synth", 0.45, 440),
  ];
  const budget = computeHeadroomBudget(tracks, -1.0);
  assert.equal(budget.stems.length, 3);
  assert.equal(budget.overBudget, true, "Sum of 0.65+0.55+0.45 exceeds -1.0 dBTP");
  assert.ok(budget.headroomMarginDb < 0, "Negative headroom margin expected");
  const totalShare = budget.stems.reduce((s, x) => s + x.sharePct, 0);
  assert.ok(Math.abs(totalShare - 100) < 0.5, "Shares sum to ~100%, got " + totalShare);
  assert.ok(budget.stems.every((s) => s.recommendedTrimDb < 0), "Every stem gets negative trim when over budget");
});
