import test from "node:test";
import assert from "node:assert/strict";
import {
  ClipFadeController,
  computeFadeHandleGeometry,
  hitTestFadeHandle,
  dragFadeHandleToSec,
} from "../src/clip-editing.js";

test("V19-3: computeFadeHandleGeometry and hitTestFadeHandle locate fade-in and fade-out handles accurately", () => {
  const g = computeFadeHandleGeometry(600, 92, 10.0, 1.0, 2.0);
  assert.ok(Math.abs(g.inX - 60) < 1e-6);
  assert.ok(Math.abs(g.outX - 480) < 1e-6);

  assert.equal(hitTestFadeHandle(62, g.inY + 2, 600, 92, 10.0, 1.0, 2.0), "in");
  assert.equal(hitTestFadeHandle(478, g.outY - 1, 600, 92, 10.0, 1.0, 2.0), "out");
  assert.equal(hitTestFadeHandle(300, 50, 600, 92, 10.0, 1.0, 2.0), null);
});

test("V19-3: dragFadeHandleToSec maps drag x to seconds and prevents fade-in / fade-out overlap", () => {
  const dur = 4.0;
  // Drag fade-in to 1.0s (x=150 of 600)
  const inSec = dragFadeHandleToSec("in", 150, 600, dur, 1.0);
  assert.ok(Math.abs(inSec - 1.0) < 1e-6);

  // Drag fade-in past remaining non-faded region (dur=4, otherFade=2.5 -> max 1.5s)
  const clampedIn = dragFadeHandleToSec("in", 500, 600, dur, 2.5);
  assert.ok(Math.abs(clampedIn - 1.5) < 1e-6);

  // Drag fade-out to 0.5s (x=525 of 600 on 4s clip -> 75/600 * 4 = 0.5s)
  const outSec = dragFadeHandleToSec("out", 525, 600, dur, 1.0);
  assert.ok(Math.abs(outSec - 0.5) < 1e-6);

  // Drag fade-out past right edge -> 0s
  assert.equal(dragFadeHandleToSec("out", 620, 600, dur, 1.0), 0);
});

test("V19-3: ClipFadeController tracks per-track fade state and resets on revert", () => {
  const sr = 48000, N = 48000;
  const ch0 = new Float32Array(N).fill(0.5);
  const buf = { numberOfChannels: 1, length: N, sampleRate: sr, duration: 1.0, getChannelData: () => ch0.slice() };
  const engine = {
    ctx: {
      createBuffer: (nc, len, s) => {
        const arrs = Array.from({ length: nc }, () => new Float32Array(len));
        return { numberOfChannels: nc, length: len, sampleRate: s, duration: len / s, getChannelData: (c) => arrs[c] };
      }
    },
    tracks: [{ id: "trk_1", name: "Pad", buffer: buf }],
    _notify() {},
  };
  const ctrl = new ClipFadeController(engine);
  assert.equal(ctrl.getFadeState("trk_1").fadeInSec, 0);
  ctrl.apply("trk_1", { fadeInSec: 0.2, fadeOutSec: 0.3, fadeInCurve: "scurve", fadeOutCurve: "linear" });
  const st = ctrl.getFadeState("trk_1");
  assert.equal(st.fadeInSec, 0.2);
  assert.equal(st.fadeOutSec, 0.3);
  assert.equal(st.fadeInCurve, "scurve");
  assert.equal(st.fadeOutCurve, "linear");

  ctrl.revert("trk_1");
  assert.equal(ctrl.getFadeState("trk_1").fadeInSec, 0);
  assert.equal(ctrl.getFadeState("trk_1").fadeOutSec, 0);
});
