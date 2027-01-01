import test from "node:test";
import assert from "node:assert/strict";
import {
  measureMasterState,
  runClosedLoopMaster
} from "../src/analysis/closed-loop-master.js";

/** Synthetic demo-like mix: rich bass + mid synth chords, almost no >6kHz energy, ~-11.8 LUFS hot with dynamic drums. */
function makeDemoLikeMix(sr = 48000, durSec = 2.0) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const beat = (t * 2) % 1;
    const kickEnv = Math.exp(-beat * 18);
    const kick = 0.55 * kickEnv * Math.sin(2 * Math.PI * (55 + 60 * kickEnv) * t);
    const bass = 0.22 * Math.sin(2 * Math.PI * 110 * t);
    const padL = 0.16 * Math.sin(2 * Math.PI * 440 * t) + 0.12 * Math.sin(2 * Math.PI * 660 * t);
    const padR = 0.16 * Math.sin(2 * Math.PI * 440 * t + 0.5) + 0.12 * Math.sin(2 * Math.PI * 554.37 * t);
    L[i] = kick + bass + padL;
    R[i] = kick + bass + padR;
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, duration: durSec, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V29-M0: measureMasterState bounds bandOffsetsDb to sane physical range (no -67 dB air artifact)", () => {
  const demo = makeDemoLikeMix();
  const m = measureMasterState(demo);
  for (let b = 0; b < 5; b++) {
    assert.ok(Math.abs(m.bandOffsetsDb[b]) <= 18.01,
      `Band ${b} offset ${m.bandOffsetsDb[b].toFixed(2)} dB exceeds sane ±18 dB bound`);
  }
});

test("V29-M0: Closed-Loop Master converges demo mix monotonically to -14.0 ± 0.5 LUFS, TP <= -1.0 dBTP", () => {
  const demo = makeDemoLikeMix();
  const res = runClosedLoopMaster(demo, { target: "spotify", maxIterations: 6 });

  // 1. Converged to target loudness & true peak ceiling
  assert.equal(res.converged, true, `Expected converged=true, got false (finalErr=${res.finalErrorScore.toFixed(2)})`);
  assert.ok(Math.abs(res.finalMetrics.lufs - (-14.0)) <= 0.5,
    `Expected final LUFS within -14.0 ± 0.5, got ${res.finalMetrics.lufs.toFixed(2)} LUFS`);
  assert.ok(res.finalMetrics.truePeakDb <= -1.0 + 0.05,
    `Expected TP <= -1.0 dBTP, got ${res.finalMetrics.truePeakDb.toFixed(2)} dBTP`);

  // 2. Monotonic error reduction across every accepted iteration (never increases!)
  for (const it of res.iterations) {
    assert.ok(it.afterError <= it.beforeError + 1e-6,
      `Iteration #${it.iteration} (${it.specialist}) increased error: ${it.beforeError.toFixed(2)} -> ${it.afterError.toFixed(2)}`);
  }
  assert.ok(res.finalErrorScore < res.initialErrorScore,
    `Final error (${res.finalErrorScore.toFixed(2)}) must be strictly less than initial (${res.initialErrorScore.toFixed(2)})`);

  // 3. Loudness must run after Dynamics (no Dynamics pass after Loudness causing oscillation)
  const lastDyn = res.iterations.map((x) => x.specialist).lastIndexOf("Dynamics");
  const firstLoud = res.iterations.map((x) => x.specialist).indexOf("Loudness");
  if (lastDyn >= 0 && firstLoud >= 0) {
    assert.ok(lastDyn < firstLoud, `Dynamics (idx ${lastDyn}) ran after Loudness (idx ${firstLoud})`);
  }
});
