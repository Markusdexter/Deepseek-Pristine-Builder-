import test from "node:test";
import assert from "node:assert/strict";
import {
  SPEAKER_LAYOUTS,
  computeWoodworthItdSec,
  renderBinauralMonitor
} from "../src/dsp/binaural-hrtf-v26.js";

function mkBuf(chs, sr = 48000) {
  return { sampleRate: sr, numberOfChannels: chs.length, length: chs[0].length, getChannelData: (c) => chs[c] };
}

test("V26-1: SPEAKER_LAYOUTS defines 5.1 (6ch) and 7.1.4 (12ch) with accurate Woodworth ITD", () => {
  assert.equal(SPEAKER_LAYOUTS["5.1"].length, 6);
  assert.equal(SPEAKER_LAYOUTS["7.1.4"].length, 12);
  assert.equal(computeWoodworthItdSec(0, 0), 0);
  const itd90 = computeWoodworthItdSec(90, 0);
  // Woodworth at 90 deg: (0.0875/343)*(pi/2 + 1) ≈ 0.000656 s (~0.66 ms)
  assert.ok(itd90 > 0.00055 && itd90 < 0.00075, `Unexpected 90° ITD: ${itd90}`);
  assert.ok(Math.abs(computeWoodworthItdSec(-90, 0) + itd90) < 1e-9);
});

test("V26-1: Left-only 5.1 source produces louder left ear & head-tracking yaw=90 centers it", () => {
  const sr = 48000, n = 4800;
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) tone[i] = 0.5 * Math.sin(2 * Math.PI * 1500 * i / sr);
  const zero = new Float32Array(n);
  // 5.1 with signal only in Ls (-110 deg)
  const buf51 = mkBuf([zero, zero, zero, zero, tone, zero], sr);

  const straight = renderBinauralMonitor(buf51, { layout: "5.1", yawDeg: 0, roomMix: 0 });
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const rmsL0 = rms(straight.buffer.getChannelData(0));
  const rmsR0 = rms(straight.buffer.getChannelData(1));
  assert.ok(rmsL0 > rmsR0 * 1.15, `Expected left ear louder for Ls (-110°): L=${rmsL0} R=${rmsR0}`);

  // Turn head left toward -110° (yawDeg = -110) => Ls is now straight ahead (0°), ears balanced
  const turned = renderBinauralMonitor(buf51, { layout: "5.1", yawDeg: -110, roomMix: 0 });
  const rmsL1 = rms(turned.buffer.getChannelData(0));
  const rmsR1 = rms(turned.buffer.getChannelData(1));
  assert.ok(Math.abs(rmsL1 - rmsR1) < 0.01, `Expected balanced ears when facing Ls: L=${rmsL1} R=${rmsR1}`);
});

test("V26-1: 7.1.4 binaural renderer processes all 12 channels including height speakers cleanly", () => {
  const sr = 48000, n = 2400;
  const chs = Array.from({ length: 12 }, (_, c) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = 0.1 * Math.sin(2 * Math.PI * (200 + c * 150) * i / sr);
    return a;
  });
  const res = renderBinauralMonitor(mkBuf(chs, sr), { layout: "7.1.4", yawDeg: 15, pitchDeg: 10, roomMix: 0.2 });
  assert.equal(res.buffer.numberOfChannels, 2);
  assert.equal(res.buffer.length, n);
  assert.ok(res.buffer.getChannelData(0).every(Number.isFinite));
  assert.ok(res.buffer.getChannelData(1).every(Number.isFinite));
});
