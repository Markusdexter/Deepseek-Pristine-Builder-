import test from "node:test";
import assert from "node:assert/strict";
import { encodeFlacInt, encodeFlacStream, decodeFlac } from "../src/flac-codec.js";

test("V21-3: Adaptive multi-order LPC (4/8/12) + partitioned Rice2 is bit-exact and compresses better on dynamic audio", () => {
  const sr = 48000, N = 8192;
  const L = new Int32Array(N);
  const R = new Int32Array(N);
  // Dynamic signal: loud multi-harmonic burst in first half, quiet tail in second half
  // Partitioned Rice2 excels because quiet partitions use small Rice params while loud ones use larger params.
  for (let i = 0; i < N; i++) {
    const env = i < 2048 ? 1.0 : (i < 4096 ? 0.05 : (i < 6144 ? 0.85 : 0.02));
    const s = env * (
      0.40 * Math.sin(2 * Math.PI * 196 * i / sr)
      + 0.25 * Math.sin(2 * Math.PI * 588 * i / sr + 0.4)
      + 0.15 * Math.sin(2 * Math.PI * 1176 * i / sr + 1.1)
      + 0.08 * Math.sin(2 * Math.PI * 2352 * i / sr + 1.7)
    );
    L[i] = Math.round(s * 30000);
    R[i] = Math.round(s * 0.92 * 30000);
  }

  const singlePart = encodeFlacInt([L, R], sr, 16, { lpcOrders: [8], maxPartitionOrder: 0 });
  const adaptivePart = encodeFlacInt([L, R], sr, 16, { lpcOrders: [4, 8, 12], maxPartitionOrder: 4 });
  assert.ok(adaptivePart.length < singlePart.length,
    "Adaptive LPC + partitioned Rice (" + adaptivePart.length + " B) should beat single-partition LPC-8 (" + singlePart.length + " B)");

  const dec = decodeFlac(adaptivePart);
  for (let i = 0; i < N; i++) {
    assert.equal(dec.intChannels[0][i], L[i], "L mismatch at " + i);
    assert.equal(dec.intChannels[1][i], R[i], "R mismatch at " + i);
  }
});

test("V21-3: encodeFlacStream yields incremental chunks that concatenate to a bit-exact valid FLAC file", () => {
  const sr = 48000, N = 10000;
  const ch0 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    ch0[i] = Math.round(0.4 * Math.sin(2 * Math.PI * 440 * i / sr) * 7000000);
  }
  const chunks = [];
  for (const chunk of encodeFlacStream([ch0], sr, 24, { blockSize: 2048 })) {
    assert.ok(chunk instanceof Uint8Array && chunk.length > 0);
    chunks.push(chunk);
  }
  // Header + 5 frames (ceil(10000 / 2048))
  assert.ok(chunks.length >= 6, "Expected header + >=5 frame chunks, got " + chunks.length);
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const combined = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) { combined.set(c, off); off += c.length; }

  const dec = decodeFlac(combined);
  assert.equal(dec.intChannels[0].length, N);
  assert.equal(dec.bitsPerSample, 24);
  for (let i = 0; i < N; i++) {
    assert.equal(dec.intChannels[0][i], ch0[i], "Streamed 24-bit mismatch at " + i);
  }
});
