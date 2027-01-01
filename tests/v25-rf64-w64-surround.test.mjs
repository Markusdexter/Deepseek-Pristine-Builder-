import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRf64Header,
  buildW64Header,
  createStreamingRf64Writer,
  createStreamingW64Writer,
  encodeSurround51Wav,
  CHANNEL_MASK_5_1
} from "../src/rf64-wav.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";

test("V25-2: buildRf64Header encodes exact 64-bit ds64 sizes for > 4 GB (4.8 GB) audio", () => {
  const numFrames = 800_000_000; // 800M * 2ch * 3B = 4,800,000,000 bytes (> 4 GB)
  const hdr = buildRf64Header({ numChannels: 2, sampleRate: 96000, bitDepth: 24, numFrames });
  const dv = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
  const str = (o, n) => String.fromCharCode(...hdr.slice(o, o + n));
  assert.equal(str(0, 4), "RF64");
  assert.equal(dv.getUint32(4, true), 0xffffffff);
  assert.equal(str(8, 4), "WAVE");
  assert.equal(str(12, 4), "ds64");
  assert.equal(dv.getUint32(16, true), 28);
  const dataSize = BigInt(numFrames) * 6n;
  assert.equal(dv.getBigUint64(28, true), dataSize);
  assert.equal(dv.getBigUint64(36, true), BigInt(numFrames));
});

test("V25-2: createStreamingRf64Writer & createStreamingW64Writer stream chunks with exact sizes", () => {
  const rf = createStreamingRf64Writer({ numChannels: 2, sampleRate: 48000, bitDepth: 16 });
  const c1 = rf.writeChunk([new Float32Array([0, 0.5, -0.5]), new Float32Array([0.25, -0.25, 0])]);
  const c2 = rf.writeChunk([new Float32Array([0.1, -0.1]), new Float32Array([0.2, -0.2])]);
  const finalHdr = rf.finalizeHeader();
  const dv = new DataView(finalHdr.buffer, finalHdr.byteOffset, finalHdr.byteLength);
  assert.equal(c1.byteLength, 3 * 4);
  assert.equal(c2.byteLength, 2 * 4);
  assert.equal(dv.getBigUint64(36, true), 5n);

  const w64 = createStreamingW64Writer({ numChannels: 2, sampleRate: 48000, bitDepth: 24 });
  w64.writeChunk([new Float32Array([0, 0.5]), new Float32Array([0, -0.5])]);
  const w64Hdr = w64.finalizeHeader();
  assert.equal(w64Hdr.byteLength % 8, 0, "W64 header must be 8-byte aligned");
  const wdv = new DataView(w64Hdr.buffer, w64Hdr.byteOffset, w64Hdr.byteLength);
  assert.equal(wdv.getBigUint64(16, true), BigInt(w64Hdr.byteLength) + 12n);
});

test("V25-2: encodeSurround51Wav produces WAVE_FORMAT_EXTENSIBLE with 5.1 channel mask 0x3F", () => {
  const n = 16;
  const chs = Array.from({ length: 6 }, (_, c) => new Float32Array(n).fill((c + 1) * 0.05));
  const buf51 = { sampleRate: 48000, numberOfChannels: 6, length: n, getChannelData: (c) => chs[c] };
  const ab = encodeSurround51Wav(buf51, 24, { format: "rf64" });
  const bytes = new Uint8Array(ab);
  const dv = new DataView(ab);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "RF64");
  // fmt chunk starts at offset 48 (12 + 36 ds64)
  assert.equal(String.fromCharCode(...bytes.slice(48, 52)), "fmt ");
  assert.equal(dv.getUint32(52, true), 40); // WAVE_FORMAT_EXTENSIBLE
  assert.equal(dv.getUint16(56, true), 0xfffe);
  assert.equal(dv.getUint16(58, true), 6);
  assert.equal(dv.getUint32(76, true), CHANNEL_MASK_5_1);
});

test("V25-2: encodeWavArrayBuffer automatically falls back to RF64 above 4 GB instead of throwing", () => {
  const res = encodeWavArrayBuffer({
    sampleRate: 96000,
    numberOfChannels: 2,
    length: 800_000_000, // 4.8 GB
    getChannelData: () => new Float32Array(0)
  }, 24, "none");
  assert.equal(res.format, "rf64");
  assert.equal(res.streamingFallback, true);
  assert.equal(String.fromCharCode(...res.header.slice(0, 4)), "RF64");
  assert.equal(res.dataSize, 4_800_000_000n);
});
