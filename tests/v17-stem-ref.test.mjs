/**
 * AetherMix Pro v1.7 Milestone 4 (V17-4) — Multi-Track Stem Batch ZIP Export &
 * Loudness-Matched A/B Reference Auditioning Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  crc32,
  buildStoreZip,
  sanitizeStemFilename,
  measureBufferLufs,
  LoudnessMatchedABController,
} from "../src/stem-batch-export.js";

test("v1.7 M4 (V17-4): crc32 & buildStoreZip create a valid PKZIP archive with exact payloads", () => {
  // Standard IEEE 802.3 CRC-32 test vector: crc32("123456789") === 0xcbf43926
  const tv = new TextEncoder().encode("123456789");
  assert.equal(crc32(tv), 0xcbf43926);

  const f1 = { name: "01_Drums.wav", data: new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]) };
  const f2 = { name: "manifest.json", data: new TextEncoder().encode(JSON.stringify({ stems: 1 })) };
  const zip = buildStoreZip([f1, f2]);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

  // Local file header signature PK
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  // End of Central Directory signature PK at tail (22 bytes from end with 0 comment)
  const eocdOff = zip.length - 22;
  assert.equal(dv.getUint32(eocdOff, true), 0x06054b50);
  assert.equal(dv.getUint16(eocdOff + 8, true), 2, "EOCD entry count must be 2");
  assert.equal(dv.getUint16(eocdOff + 10, true), 2);

  // Verify filename & payload of first file
  const nameLen = dv.getUint16(26, true);
  const name = new TextDecoder().decode(zip.subarray(30, 30 + nameLen));
  assert.equal(name, "01_Drums.wav");
  const payload = zip.subarray(30 + nameLen, 30 + nameLen + f1.data.length);
  assert.deepEqual([...payload], [...f1.data]);
});

test("v1.7 M4 (V17-4): sanitizeStemFilename produces clean numbered WAV filenames", () => {
  assert.equal(sanitizeStemFilename(0, "Lead Vox / Main!"), "01_Lead_Vox_Main.wav");
  assert.equal(sanitizeStemFilename(9, "  Bass (Sub)  ", "-14LUFS"), "10_Bass_Sub_-14LUFS.wav");
});

test("v1.7 M4 (V17-4): LoudnessMatchedABController computes exact LUFS gain match for A/B auditioning", () => {
  const sr = 48000;
  const N = sr * 2; // 2 s stereo
  const mkTone = (amp) => {
    const L = new Float32Array(N), R = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const s = amp * Math.sin((2 * Math.PI * 1000 * i) / sr);
      L[i] = s; R[i] = s;
    }
    return { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
  };

  // Mix at -12 dB relative to Ref (Ref is 2x amplitude -> +6.02 dB louder than Mix)
  const mixBuf = mkTone(0.25);
  const refBuf = mkTone(0.50);

  const lMix = measureBufferLufs(mixBuf);
  const lRef = measureBufferLufs(refBuf);
  assert.ok(Math.abs((lRef - lMix) - 6.02) < 0.25, `expected ~6.02 dB difference, got ${(lRef - lMix).toFixed(2)}`);

  const ab = new LoudnessMatchedABController();
  const stats = ab.analyze(mixBuf, refBuf);
  assert.ok(Math.abs(stats.matchGainDb - (-6.02)) < 0.25, `expected matchGainDb ~ -6.02 dB, got ${stats.matchGainDb}`);

  // Mix mode -> unity gain; Ref mode (matched) -> ~0.5x linear gain; Ref mode (unmatched) -> 1.0x
  ab.setMode("mix");
  assert.equal(ab.getRefGainLinear(), 1.0);
  ab.setMode("ref");
  assert.ok(Math.abs(ab.getRefGainLinear() - 0.5) < 0.02);
  ab.setMatchEnabled(false);
  assert.equal(ab.getRefGainLinear(), 1.0);
  assert.equal(ab.toggle(), "mix");
});
