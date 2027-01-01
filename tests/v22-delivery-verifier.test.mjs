import test from "node:test";
import assert from "node:assert/strict";
import {
  exportStreamingFlacBytes,
  verifyWavBwfMetadata,
  verifyFlacDelivery,
  verifyDdpDelivery,
  verifyDeliveryArtifact,
} from "../src/delivery-verifier.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { compileAlbumMaster, buildDdpImageSet } from "../src/album-sequencer.js";

function makeStereoBuf(sr = 48000, dur = 0.25) {
  const N = Math.round(sr * dur);
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr);
    L[i] = s; R[i] = s * 0.9;
  }
  return { sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V22-4: exportStreamingFlacBytes streams valid 24-bit FLAC and verifyFlacDelivery confirms MD5", () => {
  const buf = makeStereoBuf(48000, 0.25);
  let progressCalls = 0;
  const { flacBytes, chunkCount } = exportStreamingFlacBytes(buf, 24, {
    blockSize: 2048,
    onProgress: () => { progressCalls++; },
  });
  assert.ok(chunkCount >= 6, "Expected header + multiple frames, got " + chunkCount);
  assert.ok(progressCalls >= 5, "Progress callback fired per frame");

  const rep = verifyDeliveryArtifact(flacBytes);
  assert.equal(rep.ok, true);
  assert.equal(rep.format, "FLAC");
  assert.equal(rep.bitsPerSample, 24);
  assert.equal(rep.md5Verified, true);
});

test("V22-4: verifyWavBwfMetadata detects BWF bext + iXML chunks and rejects corrupted bytes", () => {
  const buf = makeStereoBuf(48000, 0.2);
  const wav = encodeWavArrayBuffer(buf, 32, { dither: "none", includeBwf: true, description: "V22 Master" });
  const rep = verifyDeliveryArtifact(new Uint8Array(wav));
  assert.equal(rep.ok, true);
  assert.equal(rep.format, "WAV/BWF");
  assert.equal(rep.bitDepth, 32);
  assert.equal(rep.hasBext, true);
  assert.equal(rep.hasIxml, true);

  const bad = verifyWavBwfMetadata(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  assert.equal(bad.ok, false);
});

test("V22-4: verifyDdpDelivery validates DDP 2.00 ZIP package", () => {
  const buf = makeStereoBuf(44100, 0.5);
  const compiled = compileAlbumMaster([{ title: "T1", performer: "Artist", buffer: buf, gapSec: 0 }], { title: "LP" });
  const ddp = buildDdpImageSet(compiled, { title: "LP", performer: "Artist" });
  const rep = verifyDeliveryArtifact(ddp.zipBytes);
  assert.equal(rep.ok, true);
  assert.equal(rep.format, "DDP 2.00");
  assert.ok(rep.sectors > 0);
});
