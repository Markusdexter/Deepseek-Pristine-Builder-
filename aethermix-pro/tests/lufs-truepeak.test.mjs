import { test } from "node:test";
import assert from "node:assert/strict";
import { LUFSMeter, computeKWeightingCoefficients, computeTruePeak4x } from "../src/metering.js";
import { makeBuffer, sine } from "./helpers.mjs";

for (const sr of [44100, 48000]) {
  test("BS.1770: full-scale mono 1 kHz sine reads about -3.01 LUFS at " + sr + " Hz", () => {
    const L = sine(1000, sr, 5, 1.0);
    const R = new Float32Array(L.length); // silent right channel => mono programme
    const res = new LUFSMeter(sr).analyzeBuffer(makeBuffer([L, R], sr));
    assert.ok(Math.abs(res.integratedLUFS - -3.01) <= 0.1,
      "integrated " + res.integratedLUFS.toFixed(3) + " LUFS not within 0.1 LU of -3.01");
  });

  test("BS.1770: full-scale stereo 1 kHz sine reads about 0 LUFS at " + sr + " Hz", () => {
    const L = sine(1000, sr, 5, 1.0);
    const res = new LUFSMeter(sr).analyzeBuffer(makeBuffer([L, L.slice()], sr));
    assert.ok(Math.abs(res.integratedLUFS - 0.0) <= 0.1, "integrated " + res.integratedLUFS.toFixed(3));
  });
}

test("BS.1770: level scaling is linear in LU (-20 dBFS sine reads ~ -23.01 LUFS mono)", () => {
  const sr = 48000;
  const L = sine(1000, sr, 5, 0.1);
  const R = new Float32Array(L.length);
  const res = new LUFSMeter(sr).analyzeBuffer(makeBuffer([L, R], sr));
  assert.ok(Math.abs(res.integratedLUFS - -23.01) <= 0.1, "got " + res.integratedLUFS);
});

test("BS.1770: relative gating ignores silent passages", () => {
  const sr = 48000;
  const tone = sine(1000, sr, 4, 0.5);
  const L = new Float32Array(tone.length * 2);
  L.set(tone, 0); // second half silence
  const R = new Float32Array(L.length);
  const res = new LUFSMeter(sr).analyzeBuffer(makeBuffer([L, R], sr));
  const ref = new LUFSMeter(sr).analyzeBuffer(makeBuffer([tone, new Float32Array(tone.length)], sr));
  assert.ok(Math.abs(res.integratedLUFS - ref.integratedLUFS) < 0.5,
    "gated " + res.integratedLUFS + " vs tone-only " + ref.integratedLUFS);
});

test("K-weighting coefficients match the BS.1770-4 48 kHz reference table", () => {
  const { stage1, stage2 } = computeKWeightingCoefficients(48000);
  const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + " vs " + b);
  near(stage1.b0, 1.53512485958697);
  near(stage1.b1, -2.69169618940638);
  near(stage1.b2, 1.19839281085285);
  near(stage1.a1, -1.69065929318241);
  near(stage1.a2, 0.73248077421585);
  near(stage2.a1, -1.99004745483398);
  near(stage2.a2, 0.99007225036621);
});

test("True peak exceeds sample peak on an intersample-peak test signal (fs/4, 45 degree phase)", () => {
  const sr = 48000;
  const x = sine(sr / 4, sr, 0.1, 1.0, Math.PI / 4); // samples at +/-0.7071, peaks at 1.0 between samples
  const tp = computeTruePeak4x(x);
  assert.ok(tp.samplePeakDb < -2.9 && tp.samplePeakDb > -3.1, "sample peak " + tp.samplePeakDb);
  assert.ok(tp.dbTP > tp.samplePeakDb + 2.5, "true peak " + tp.dbTP + " should exceed sample peak " + tp.samplePeakDb);
  assert.ok(Math.abs(tp.dbTP) < 0.2, "true peak should be near 0 dBTP, got " + tp.dbTP);
});

test("True peak equals sample peak for a signal whose peaks land on samples", () => {
  const sr = 48000;
  const x = sine(sr / 4, sr, 0.1, 0.8, 0);
  const tp = computeTruePeak4x(x);
  assert.ok(Math.abs(tp.dbTP - tp.samplePeakDb) < 0.1);
});
