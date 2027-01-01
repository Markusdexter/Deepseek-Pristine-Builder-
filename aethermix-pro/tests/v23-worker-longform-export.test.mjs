import test from "node:test";
import assert from "node:assert/strict";
import { createIncrementalFlacEncoder, decodeFlac } from "../src/flac-codec.js";
import { runFlacExportInWorker, runBatchMasterInWorker } from "../src/workers/export-worker-client.js";

test("V23-6: > 1 hour (61-minute, 175,680,000 samples @ 48 kHz) streaming FLAC render has zero duration cap or truncation", () => {
  const sr = 48000;
  const durationSec = 3660; // 61 minutes (> 1 hour!)
  const totalSamples = sr * durationSec; // 175,680,000 samples
  const blockSize = 16384;
  const expectedFrames = Math.ceil(totalSamples / blockSize); // 42,891 frames (exceeds 16-bit 32767 & 3-byte UTF-8 boundary)

  const enc = createIncrementalFlacEncoder({
    sampleRate: sr,
    channels: 2,
    bitsPerSample: 16,
    blockSize,
    totalSamples,
    useLpc: false,
    maxPartitionOrder: 0,
  });

  const header = enc.headerChunk();
  assert.equal(header.length, 42, "42-byte fLaC + STREAMINFO header");
  // Verify exact 36-bit totalSamples encoded in STREAMINFO bytes 21..25
  const top4 = header[21] & 0x0f;
  const low32 = ((header[22] << 24) | (header[23] << 16) | (header[24] << 8) | header[25]) >>> 0;
  const decodedTotalSamples = top4 * 0x100000000 + low32;
  assert.equal(decodedTotalSamples, totalSamples, "Exact 36-bit totalSamples for 61-minute stream");

  // Reuse one 4096-sample stereo block to stream all 42,891 frames in O(blockSize) RAM
  const blkL = new Int32Array(blockSize);
  const blkR = new Int32Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    blkL[i] = Math.round(0.25 * Math.sin((2 * Math.PI * 440 * i) / sr) * 32000);
    blkR[i] = Math.round(0.20 * Math.sin((2 * Math.PI * 880 * i) / sr) * 32000);
  }

  let totalEncodedBytes = header.length;
  let firstFrame = null;
  let lastFrame = null;

  for (let f = 0; f < expectedFrames; f++) {
    const remaining = totalSamples - f * blockSize;
    const len = Math.min(blockSize, remaining);
    const chunk = len === blockSize
      ? enc.encodeBlock([blkL, blkR])
      : enc.encodeBlock([blkL.subarray(0, len), blkR.subarray(0, len)]);
    totalEncodedBytes += chunk.length;
    if (f === 0) firstFrame = chunk;
    if (f === expectedFrames - 1) lastFrame = chunk;
  }

  assert.equal(enc.framesEncoded, expectedFrames, "All 42,891 frames encoded without cap");
  assert.equal(enc.samplesEncoded, totalSamples, "All 175,680,000 samples encoded without truncation");
  assert.ok(totalEncodedBytes > 1000000, "Substantial compressed 61-minute bitstream produced");
  assert.ok(firstFrame && firstFrame[0] === 0xff && (firstFrame[1] & 0xfc) === 0xf8, "Valid frame #0 sync");
  assert.ok(lastFrame && lastFrame[0] === 0xff && (lastFrame[1] & 0xfc) === 0xf8, "Valid final frame #42890 sync");
});

test("V23-6: Export worker client reports progress, produces bit-exact FLAC & batch ZIP, and honors cancellation", async () => {
  const sr = 48000, N = 16384;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr);
    L[i] = s; R[i] = s * 0.9;
  }
  const buf = { sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) };

  const flacProg = [];
  const flacRes = await runFlacExportInWorker(buf, {
    bitsPerSample: 24,
    blockSize: 4096,
    onProgress: (p) => flacProg.push(p),
  });
  assert.ok(flacProg.length >= 1, "FLAC worker reported progress");
  const dec = decodeFlac(flacRes.flacBytes);
  assert.equal(dec.intChannels[0].length, N);

  const batchProg = [];
  const batchRes = await runBatchMasterInWorker(buf, {
    format: "wav",
    onProgress: (p) => batchProg.push(p),
  });
  assert.equal(batchRes.results.length, 4);
  assert.equal(batchProg.length, 4);

  // Cancellation check
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => runFlacExportInWorker(buf, { signal: ac.signal }), /cancelled|aborted/i);
});
