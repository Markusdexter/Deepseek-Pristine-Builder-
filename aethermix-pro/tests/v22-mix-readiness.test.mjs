import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMixReadiness, applyMixReadinessFix } from "../src/analysis/mix-readiness.js";

test("V22-5: evaluateMixReadiness passes a clean pre-master and flags clipping, DC offset & inverted phase", () => {
  const sr = 48000, N = 16384;
  // Clean pre-master: -6 dB peak, balanced multi-band, mono-safe, zero DC
  const cL = new Float32Array(N), cR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const env = 0.4 + 0.6 * Math.pow(Math.sin(2 * Math.PI * 3 * i / sr), 2);
    const s = env * (
      0.18 * Math.sin(2 * Math.PI * 80 * i / sr)
      + 0.14 * Math.sin(2 * Math.PI * 1200 * i / sr)
      + 0.10 * Math.sin(2 * Math.PI * 4500 * i / sr)
    );
    cL[i] = s; cR[i] = s;
  }
  const clean = evaluateMixReadiness({ sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? cL : cR) });
  assert.equal(clean.checks.length, 6);
  assert.ok(clean.score >= 70, "Clean mix score should be >= 70, got " + clean.score);

  // Problematic mix: hard-clipped, large DC offset (+0.15), inverted R channel
  const bL = new Float32Array(N), bR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = Math.max(-1, Math.min(1, 1.4 * Math.sin(2 * Math.PI * 120 * i / sr))) + 0.15;
    bL[i] = Math.min(1, s);
    bR[i] = Math.max(-1, -s);
  }
  const bad = evaluateMixReadiness({ sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? bL : bR) });
  const clipChk = bad.checks.find((c) => c.id === "clipping");
  const phaseChk = bad.checks.find((c) => c.id === "phase");
  const dcChk = bad.checks.find((c) => c.id === "dc");
  assert.equal(clipChk.status, "FAIL");
  assert.equal(phaseChk.status, "FAIL");
  assert.equal(dcChk.status, "FAIL");
  assert.ok(bad.score < clean.score);
});

test("V22-5: applyMixReadinessFix applies targeted 1-click fixes cleanly", () => {
  let applied = null;
  const fakeLive = { applyChain: (c) => { applied = c; } };
  const fakeTrack = { id: "t1", name: "Bass", volume: 1.0, muted: false, inserts: [], addInsert: (t) => ({ id: "i1", type: t, processor: { setParams: () => {} } }) };
  const fakeEngine = { tracks: [fakeTrack] };

  const r1 = applyMixReadinessFix("trim-headroom", fakeEngine, fakeLive);
  assert.equal(r1.ok, true);
  assert.ok(fakeTrack.volume < 1.0, "trim-headroom attenuates track volume");

  const r2 = applyMixReadinessFix("cut-mud", fakeEngine, fakeLive);
  assert.equal(r2.ok, true);
  assert.ok(applied && applied.lowMidDb < 0, "cut-mud reduces lowMidDb");

  const r3 = applyMixReadinessFix("mono-sub", fakeEngine, fakeLive);
  assert.equal(r3.ok, true);
});
