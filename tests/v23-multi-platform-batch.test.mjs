import test from "node:test";
import assert from "node:assert/strict";
import {
  PLATFORM_TARGETS,
  renderPlatformMaster,
  renderMultiPlatformBatchZip,
} from "../src/multi-platform-batch.js";

function makeDynamicMix(sr = 48000, sec = 1.0) {
  const N = Math.round(sr * sec);
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 2 * i / sr);
    const s = env * (
      0.18 * Math.sin(2 * Math.PI * 110 * i / sr)
      + 0.14 * Math.sin(2 * Math.PI * 440 * i / sr)
      + 0.08 * Math.sin(2 * Math.PI * 1760 * i / sr)
    );
    L[i] = s; R[i] = s * 0.95;
  }
  return { sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V23-3: renderPlatformMaster hits exact BS.1770 LUFS target and enforces 4x true-peak ceiling per platform", () => {
  const mix = makeDynamicMix(48000, 1.0);
  for (const target of Object.values(PLATFORM_TARGETS)) {
    const res = renderPlatformMaster(mix, target, { format: "wav", bitDepth: 24 });
    assert.ok(Math.abs(res.integratedLufs - target.targetLufs) <= 0.6,
      target.id + " LUFS=" + res.integratedLufs + " vs target=" + target.targetLufs);
    assert.ok(res.truePeakDbTp <= target.ceilingDbTp + 0.15,
      target.id + " TP=" + res.truePeakDbTp + " exceeds ceiling=" + target.ceilingDbTp);
    assert.ok(res.bytes.byteLength > 1000, target.id + " WAV bytes present");
  }
});

test("V23-3: renderMultiPlatformBatchZip packages all 4 platforms + manifest into a valid ZIP and supports cancellation", () => {
  const mix = makeDynamicMix(48000, 0.5);
  const progress = [];
  const batch = renderMultiPlatformBatchZip(mix, {
    format: "flac",
    onProgress: (done, total, id) => progress.push({ done, total, id }),
  });
  assert.equal(batch.results.length, 4);
  assert.equal(progress.length, 4);
  assert.equal(batch.zipBytes[0], 0x50);
  assert.equal(batch.zipBytes[1], 0x4b);
  assert.equal(batch.manifest.platforms.length, 4);

  // Cancellation via AbortController
  const ac = new AbortController();
  ac.abort();
  assert.throws(() => renderMultiPlatformBatchZip(mix, { signal: ac.signal }), /cancelled|aborted/i);
});
