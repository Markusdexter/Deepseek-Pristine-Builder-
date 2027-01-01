import test from "node:test";
import assert from "node:assert/strict";
import { CompingLaneManager } from "../src/comping-lanes.js";

function constBuf(val, n = 4800, sr = 48000) {
  const a = new Float32Array(n).fill(val);
  return { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: () => a };
}

test("V26-4: swipeSelect maintains sorted non-overlapping comp regions across takes", () => {
  const mgr = new CompingLaneManager();
  mgr.addTake("t1", "Take 1", constBuf(0.2, 4800));
  mgr.addTake("t2", "Take 2", constBuf(0.8, 4800));
  mgr.addTake("t3", "Take 3", constBuf(-0.4, 4800));

  mgr.swipeSelect("t1", 0, 4800);
  mgr.swipeSelect("t2", 1200, 3600);
  mgr.swipeSelect("t3", 2400, 4800);

  const regs = mgr.getRegions();
  assert.deepEqual(regs, [
    { takeId: "t1", startSample: 0, endSample: 1200 },
    { takeId: "t2", startSample: 1200, endSample: 2400 },
    { takeId: "t3", startSample: 2400, endSample: 4800 }
  ]);
});

test("V26-4: renderCompBuffer applies smooth equal-power crossfades at splice boundaries with zero clicks", () => {
  const mgr = new CompingLaneManager();
  mgr.addTake("t1", "Take 1", constBuf(0.5, 4800));
  mgr.addTake("t2", "Take 2", constBuf(-0.5, 4800));
  mgr.swipeSelect("t1", 0, 2400);
  mgr.swipeSelect("t2", 2400, 4800);

  const out = mgr.renderCompBuffer({ crossfadeMs: 10 }); // 480 samples fade
  const ch0 = out.buffer.getChannelData(0);
  assert.equal(ch0.length, 4800);
  assert.ok(Math.abs(ch0[100] - 0.5) < 1e-6);
  assert.ok(Math.abs(ch0[4700] - (-0.5)) < 1e-6);
  // Check maximum sample-to-sample jump across splice is smooth (< 0.02, NOT 1.0 click!)
  let maxStep = 0;
  for (let i = 2000; i < 2800; i++) {
    maxStep = Math.max(maxStep, Math.abs(ch0[i] - ch0[i - 1]));
  }
  assert.ok(maxStep < 0.02, `Expected smooth crossfade step < 0.02, got ${maxStep}`);
  assert.equal(out.spliceCount, 1);
});
