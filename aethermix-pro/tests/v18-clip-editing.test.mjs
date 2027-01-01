/**
 * AetherMix Pro v1.8 Milestone 4 (V18-4) — Non-Destructive Clip Fades, Equal-Power Crossfades
 * & BPM Beat-Grid Snapping Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  evalFadeCurve,
  applyClipFades,
  crossfadeClipChannels,
  snapTimeToBeatGrid,
  generateBeatGridLines,
  ClipFadeController,
} from "../src/clip-editing.js";

test("v1.8 M4 (V18-4): evalFadeCurve satisfies boundary & equal-power energy laws", () => {
  for (const curve of ["linear", "equal_power", "exponential", "logarithmic", "scurve"]) {
    assert.ok(Math.abs(evalFadeCurve(0, curve) - 0) < 1e-9);
    assert.ok(Math.abs(evalFadeCurve(1, curve) - 1) < 1e-9);
  }
  // Equal-power law: f(t)^2 + f(1-t)^2 === 1 for all t in [0, 1]
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const a = evalFadeCurve(t, "equal_power");
    const b = evalFadeCurve(1 - t, "equal_power");
    assert.ok(Math.abs(a * a + b * b - 1.0) < 1e-9, `equal power violated at t=${t}`);
  }
});

test("v1.8 M4 (V18-4): applyClipFades & crossfadeClipChannels shape envelopes cleanly without mutating inputs", () => {
  const sr = 48000;
  const N = 4800; // 100 ms
  const ones = new Float32Array(N).fill(1.0);
  const faded = applyClipFades([ones], sr, {
    fadeInSec: 0.02,
    fadeOutSec: 0.02,
    fadeInCurve: "equal_power",
    fadeOutCurve: "scurve",
  });

  // Original untouched
  assert.equal(ones[0], 1.0);
  // Start and end smoothly fade to 0, center stays 1.0
  assert.ok(Math.abs(faded[0][0]) < 1e-6);
  assert.ok(Math.abs(faded[0][N - 1]) < 0.01);
  assert.ok(Math.abs(faded[0][N >>> 1] - 1.0) < 1e-6);

  // Equal-power crossfade of two 100 ms clips with 20 ms overlap -> 180 ms (8640 samples)
  const joined = crossfadeClipChannels([ones], [ones], sr, 0.02, "equal_power");
  assert.equal(joined[0].length, N * 2 - Math.round(0.02 * sr));
  // Midpoint of equal-power crossfade of correlated 1.0 signals = sqrt(2) * 1.0
  const midIdx = N - Math.round(0.01 * sr);
  assert.ok(Math.abs(joined[0][midIdx] - Math.SQRT2) < 0.02);
});

test("v1.8 M4 (V18-4): snapTimeToBeatGrid & generateBeatGridLines quantize accurately at 120 BPM", () => {
  // At 120 BPM, 1 beat = 0.5 s, 1/16th (subdivision=4) = 0.125 s
  assert.ok(Math.abs(snapTimeToBeatGrid(0.48, 120, 1) - 0.5) < 1e-9);
  assert.ok(Math.abs(snapTimeToBeatGrid(0.39, 120, 4) - 0.375) < 1e-9);
  assert.ok(Math.abs(snapTimeToBeatGrid(1.9, 120, 0.25) - 2.0) < 1e-9); // bar snap

  const lines = generateBeatGridLines(4.0, 120, 1); // 4 s at 120 BPM -> 9 beat lines (0..4.0)
  assert.equal(lines.length, 9);
  assert.equal(lines[0].isBar, true);
  assert.equal(lines[4].isBar, true);
  assert.equal(lines[1].isBar, false);
});

test("v1.8 M4 (V18-4): ClipFadeController applies non-destructive fades and reverts original buffer", () => {
  const sr = 48000;
  const N = 4800;
  const mkBuf = () => {
    const ch = [new Float32Array(N).fill(0.5), new Float32Array(N).fill(0.5)];
    return { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => ch[c] };
  };
  const orig = mkBuf();
  const track = { id: "t1", name: "Pad", buffer: orig };
  const engine = { tracks: [track], ctx: { createBuffer: () => mkBuf() }, _notify() {} };

  const ctrl = new ClipFadeController(engine);
  const res = ctrl.apply("t1", { fadeInSec: 0.02, fadeOutSec: 0.02 });
  assert.equal(res.ok, true);
  assert.equal(ctrl.hasOriginal("t1"), true);
  assert.ok(Math.abs(track.buffer.getChannelData(0)[0]) < 1e-6);

  assert.equal(ctrl.revert("t1"), true);
  assert.equal(track.buffer, orig);
  assert.equal(track.buffer.getChannelData(0)[0], 0.5);
});
