/**
 * AetherMix Pro v3.1 (V31-2) — Memory & Resource Leak Unit Tests
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DebugRegistry, debugRegistry } from "../src/debug-registry.js";
import { runClosedLoopMaster } from "../src/analysis/closed-loop-master.js";

test("V31-2: DebugRegistry tracks and cleans up AudioNodes, worklets, tracks, inserts & listeners", () => {
  const reg = new DebugRegistry();
  const base = reg.snapshot();
  assert.deepEqual(base, { audioNodes: 0, worklets: 0, tracks: 0, inserts: 0, listeners: 0 });

  const nodes = [];
  const target = {};
  for (let i = 0; i < 50; i++) {
    const n = { id: i };
    const fn = () => {};
    nodes.push({ n, fn });
    reg.trackAudioNode(n);
    reg.trackWorklet(n);
    reg.trackTrack(n);
    reg.trackInsert(n);
    reg.trackListener(target, "click", fn, false);
  }
  assert.equal(reg.snapshot().audioNodes, 50);
  assert.equal(reg.snapshot().listeners, 50);

  for (const { n, fn } of nodes) {
    reg.untrackAudioNode(n);
    reg.untrackWorklet(n);
    reg.untrackTrack(n);
    reg.untrackInsert(n);
    reg.untrackListener(target, "click", fn, false);
  }
  assert.deepEqual(reg.snapshot(), base, "All resource counts must return to exact baseline");
  assert.ok(debugRegistry instanceof DebugRegistry);
});

test("V31-2: 10 consecutive Closed-Loop Master passes keep heap growth bounded", () => {
  const sr = 48000, N = sr * 1;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    L[i] = Math.sin(2 * Math.PI * 220 * t) * 0.25 + Math.sin(2 * Math.PI * 1000 * t) * 0.1;
    R[i] = Math.sin(2 * Math.PI * 220 * t) * 0.25 + Math.sin(2 * Math.PI * 1005 * t) * 0.1;
  }
  const buf = { sampleRate: sr, length: N, duration: 1, numberOfChannels: 2, getChannelData: (c) => c === 0 ? L : R };

  // Warmup pass
  runClosedLoopMaster(buf, { targetId: "spotify" });
  const heapStart = process.memoryUsage().heapUsed;
  for (let pass = 0; pass < 10; pass++) {
    const res = runClosedLoopMaster(buf, { targetId: "spotify" });
    assert.ok(res.renderedBuffer && res.renderedBuffer.length === N);
  }
  const heapEnd = process.memoryUsage().heapUsed;
  const growthMb = (heapEnd - heapStart) / (1024 * 1024);
  assert.ok(growthMb < 60, `Heap growth over 10 closed-loop passes should stay bounded (<60 MB), got ${growthMb.toFixed(1)} MB`);
});
