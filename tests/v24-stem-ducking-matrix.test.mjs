import test from "node:test";
import assert from "node:assert/strict";
import {
  filterSidechainKey,
  processDuckingRoute,
  StemDuckingMatrix
} from "../src/dsp/stem-ducking-matrix.js";

function sine(freq, amp, n, sr = 48000) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  return a;
}

test("V24-2: filterSidechainKey attenuates out-of-band frequencies (HP/LP/BP)", () => {
  const sr = 48000;
  const n = 4800;
  const low60 = sine(60, 0.8, n, sr);
  const hi4k = sine(4000, 0.8, n, sr);
  const hpLow = filterSidechainKey(low60, sr, { type: "hp", freqHz: 500, q: 0.707 });
  const hpHi = filterSidechainKey(hi4k, sr, { type: "hp", freqHz: 500, q: 0.707 });
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  assert.ok(rms(hpHi) > rms(hpLow) * 5, "HP 500Hz should pass 4kHz and strongly reject 60Hz");
});

test("V24-2: processDuckingRoute ducks target bus when detector exceeds threshold and respects auditionSidechain", () => {
  const sr = 48000;
  const n = 4800;
  const kickKey = sine(80, 0.9, n, sr);
  const bassBus = sine(110, 0.5, n, sr);
  const res = processDuckingRoute(bassBus, kickKey, sr, {
    thresholdDb: -18,
    ratio: 6,
    attackMs: 2,
    releaseMs: 40,
    depthDb: 12,
    scFilterType: "lp",
    scFilterFreqHz: 250
  });
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  assert.ok(res.maxGrDb > 3, `Expected significant ducking GR > 3 dB, got ${res.maxGrDb}`);
  assert.ok(rms(res.output) < rms(bassBus) * 0.8, "Ducked bass bus should be quieter than dry bus");

  const aud = processDuckingRoute(bassBus, kickKey, sr, {
    thresholdDb: -18,
    ratio: 6,
    scFilterType: "lp",
    scFilterFreqHz: 250,
    auditionSidechain: true
  });
  // Audition output equals the filtered sidechain key
  let maxDiff = 0;
  for (let i = 0; i < n; i++) maxDiff = Math.max(maxDiff, Math.abs(aud.output[i] - aud.sidechainKey[i]));
  assert.ok(maxDiff < 1e-6);
});

test("V24-2: StemDuckingMatrix rejects self-loops and processes multi-route stem buses", () => {
  const matrix = new StemDuckingMatrix();
  assert.throws(() => matrix.addRoute({ sourceId: "kick", targetId: "kick" }), RangeError);
  const r1 = matrix.addRoute({ sourceId: "kick", targetId: "bass", thresholdDb: -20, ratio: 4, depthDb: 9 });
  const r2 = matrix.addRoute({ sourceId: "vocal", targetId: "music", thresholdDb: -22, ratio: 3, scFilterType: "bp", scFilterFreqHz: 1800 });
  assert.equal(matrix.listRoutes().length, 2);

  const sr = 48000, n = 4800;
  const stems = {
    kick: sine(65, 0.85, n, sr),
    bass: sine(55, 0.5, n, sr),
    vocal: sine(1800, 0.7, n, sr),
    music: sine(440, 0.5, n, sr)
  };
  const out = matrix.processStemBuffers(stems, sr);
  assert.ok(out.gainReductionDbByRoute[r1.id] > 2);
  assert.ok(out.gainReductionDbByRoute[r2.id] > 2);
  assert.equal(out.outputs.bass.length, n);
  assert.equal(out.outputs.music.length, n);
  matrix.removeRoute(r1.id);
  assert.equal(matrix.listRoutes().length, 1);
});
