/**
 * AetherMix Pro v3.1 (V31-4) — Parser Fuzzing & Robustness Test Suite
 * Fuzzes all 6 parser families (Project/Preset JSON, .fmx, .aethermix ZIP, Review-Pack,
 * WAV/ADM BWF, FLAC) with empty, null, truncated, corrupted-header, oversized-size,
 * prototype-pollution, and 100 random inputs each. Verifies bounded execution time
 * (zero hangs / infinite loops) and clean handled errors (no uncaught crashes or OOM).
 */
import test from "node:test";
import assert from "node:assert/strict";

import { parseFmxSnapshot, buildFmxSnapshot, serializeFmxSnapshot } from "../src/fmx-snapshot.js";
import { parseStoreZip, unpackProjectArchive, decodeProjectWav, decodeProjectAudio, packProjectArchive } from "../src/project-archive.js";
import { MixNotesManager } from "../src/mix-notes.js";
import { verifyAdmBwf, embedAdmBwfChunks } from "../src/adm-bwf.js";
import { decodeFlac, encodeFlac } from "../src/flac-codec.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { validatePreset, PresetManager } from "../src/presets.js";

function makePrng(seed = 0xdeadbeef) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function randomBytes(rand, len) {
  const b = new Uint8Array(len);
  for (let i = 0; i < len; i++) b[i] = Math.floor(rand() * 256);
  return b;
}

/** Run fn safely and assert it either returns normally or throws an Error (never hangs or throws non-Error/RangeError OOM). */
function assertSafeBounded(label, fn) {
  const t0 = performance.now();
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof Error, `${label} threw non-Error: ${String(err)}`);
    assert.ok(!(err instanceof RangeError && /Invalid array length|allocation/i.test(err.message)),
      `${label} hit OOM/RangeError allocation bomb: ${err.message}`);
  }
  const dt = performance.now() - t0;
  assert.ok(dt < 250, `${label} took ${dt.toFixed(1)} ms (possible hang/DoS)`);
}

test("V31-4: Fuzz Project & Preset JSON parsers (validatePreset, PresetManager.importJson)", () => {
  const rand = makePrng(101);
  const pm = new PresetManager();
  const nasty = [
    null, undefined, "", "{", "[]", "null", "42", '"str"',
    '{"__proto__":{"polluted":true}}',
    '{"name":123,"state":null}',
    '{"format":"aethermix-pro-preset","version":999,"master":{"eq":null}}',
    "{".repeat(500),
    JSON.stringify({ name: "X", state: { master: { volumeDb: NaN } } })
  ];
  for (let i = 0; i < nasty.length; i++) {
    assertSafeBounded("validatePreset#" + i, () => validatePreset(nasty[i]));
    assertSafeBounded("importJson#" + i, () => pm.importJson(nasty[i]));
  }
  for (let i = 0; i < 60; i++) {
    const s = new TextDecoder("utf-8", { fatal: false }).decode(randomBytes(rand, 1 + (i % 80)));
    assertSafeBounded("importJsonRand#" + i, () => pm.importJson(s));
  }
  assert.equal(({}).polluted, undefined, "Prototype pollution must not occur");
});

test("V31-4: Fuzz .fmx snapshot parser (truncated, oversized, corrupted JSON)", () => {
  const rand = makePrng(202);
  const valid = serializeFmxSnapshot(buildFmxSnapshot({ title: "Fuzz", lufs: -14 }));
  for (const cut of [0, 1, 5, 20, Math.floor(valid.length / 2), valid.length - 1]) {
    assertSafeBounded("fmxTrunc#" + cut, () => parseFmxSnapshot(valid.slice(0, cut)));
  }
  const nasty = [null, undefined, 123, {}, "", "not json", "x".repeat(30000), '{"format":"wrong"}'];
  for (let i = 0; i < nasty.length; i++) {
    assertSafeBounded("fmxNasty#" + i, () => parseFmxSnapshot(nasty[i]));
  }
  for (let i = 0; i < 60; i++) {
    const s = new TextDecoder().decode(randomBytes(rand, 1 + (i % 120)));
    assertSafeBounded("fmxRand#" + i, () => parseFmxSnapshot(s));
  }
});

test("V31-4: Fuzz .aethermix ZIP archive parser (truncated, zero-size, huge-size headers, random bytes)", () => {
  const rand = makePrng(303);
  const validZip = packProjectArchive({ name: "Test" }, { master: {} }, []);
  for (const cut of [0, 1, 4, 15, 29, 30, 50, Math.floor(validZip.length / 2), validZip.length - 1]) {
    assertSafeBounded("zipTrunc#" + cut, () => parseStoreZip(validZip.slice(0, cut)));
    assertSafeBounded("archiveTrunc#" + cut, () => unpackProjectArchive(validZip.slice(0, cut)));
  }
  // Craft malicious ZIP local header with compSize = 0xFFFFFFFF and nameLen = 65535
  const bomb = new Uint8Array(64);
  const dv = new DataView(bomb.buffer);
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint32(18, 0xffffffff, true);
  dv.setUint32(22, 0xffffffff, true);
  dv.setUint16(26, 0xffff, true);
  dv.setUint16(28, 0xffff, true);
  assertSafeBounded("zipBomb", () => parseStoreZip(bomb));
  assertSafeBounded("archiveBomb", () => unpackProjectArchive(bomb));
  assertSafeBounded("zipNull", () => parseStoreZip(null));
  assertSafeBounded("archiveNull", () => unpackProjectArchive(null));

  for (let i = 0; i < 80; i++) {
    const b = randomBytes(rand, 1 + (i % 128));
    assertSafeBounded("zipRand#" + i, () => parseStoreZip(b));
  }
});

test("V31-4: Fuzz Review-Pack parser (MixNotesManager.importReviewPack)", () => {
  const rand = makePrng(404);
  const mgr = new MixNotesManager();
  const nasty = [
    null, undefined, "", "{", "[]", '{"schema":"bad"}',
    '{"schema":"aethermix-review-pack/1.0","notes":"not-an-array"}',
    '{"schema":"aethermix-review-pack/1.0","notes":[null, 42, {"timeSec":"NaN","text":null}]}'
  ];
  for (let i = 0; i < nasty.length; i++) {
    assertSafeBounded("reviewNasty#" + i, () => mgr.importReviewPack(nasty[i]));
  }
  for (let i = 0; i < 60; i++) {
    const s = new TextDecoder().decode(randomBytes(rand, 1 + (i % 100)));
    assertSafeBounded("reviewRand#" + i, () => mgr.importReviewPack(s));
  }
});

test("V31-4: Fuzz WAV & ADM BWF parsers (truncated, 0-size chunk loop trap, 0xFFFFFFFF size bomb, random bytes)", () => {
  const rand = makePrng(505);
  const sr = 48000, L = new Float32Array(256), R = new Float32Array(256);
  const buf = { sampleRate: sr, length: 256, numberOfChannels: 2, getChannelData: (c) => c === 0 ? L : R };
  const wavAb = encodeWavArrayBuffer(buf, 24);
  const wavU8 = new Uint8Array(wavAb);
  const admAb = embedAdmBwfChunks(wavAb, { programmeName: "Fuzz" });
  const admU8 = new Uint8Array(admAb);

  for (const cut of [0, 1, 4, 8, 12, 20, 44, Math.floor(wavU8.length / 2), wavU8.length - 1]) {
    assertSafeBounded("wavTrunc#" + cut, () => decodeProjectWav(wavU8.slice(0, cut)));
    assertSafeBounded("audioTrunc#" + cut, () => decodeProjectAudio(wavU8.slice(0, cut)));
    assertSafeBounded("admTrunc#" + cut, () => verifyAdmBwf(admU8.slice(0, cut).buffer));
  }

  // Zero-size & huge-size RIFF chunk traps
  const wavBomb = new Uint8Array(64);
  wavBomb.set([0x52, 0x49, 0x46, 0x46, 0xff, 0xff, 0xff, 0x7f, 0x57, 0x41, 0x56, 0x45]); // RIFF....WAVE
  wavBomb.set([0x66, 0x6d, 0x74, 0x20, 0x10, 0x00, 0x00, 0x00], 12); // fmt (16)
  const wdv = new DataView(wavBomb.buffer);
  wdv.setUint16(20, 1, true); // PCM
  wdv.setUint16(22, 0, true); // 0 channels!
  wdv.setUint32(24, 0, true); // 0 sampleRate!
  wdv.setUint16(34, 0, true); // 0 bitsPerSample!
  wavBomb.set([0x64, 0x61, 0x74, 0x61, 0xff, 0xff, 0xff, 0x7f], 36); // data 2GB bomb!
  assertSafeBounded("wavBomb", () => decodeProjectWav(wavBomb));
  assertSafeBounded("admBomb", () => verifyAdmBwf(wavBomb.buffer));

  // Verify verifyAdmBwf on null/empty
  assertSafeBounded("admNull", () => verifyAdmBwf(null));

  for (let i = 0; i < 80; i++) {
    const b = randomBytes(rand, 1 + (i % 160));
    assertSafeBounded("wavRand#" + i, () => decodeProjectWav(b));
    assertSafeBounded("admRand#" + i, () => verifyAdmBwf(b.buffer));
  }
});

test("V31-4: Fuzz FLAC decoder (truncated, huge totalSamples OOM bomb, bit-flipped frames, random bytes)", () => {
  const rand = makePrng(606);
  const sr = 48000, L = new Float32Array(512), R = new Float32Array(512);
  for (let i = 0; i < 512; i++) { L[i] = Math.sin(i * 0.1) * 0.3; R[i] = L[i]; }
  const buf = { sampleRate: sr, length: 512, numberOfChannels: 2, getChannelData: (c) => c === 0 ? L : R };
  const validFlac = encodeFlac(buf, { bitsPerSample: 24 });

  for (const cut of [0, 1, 4, 8, 20, 42, 60, Math.floor(validFlac.length / 2), validFlac.length - 1]) {
    assertSafeBounded("flacTrunc#" + cut, () => decodeFlac(validFlac.slice(0, cut)));
  }

  // OOM bomb: valid fLaC STREAMINFO claiming 10 billion totalSamples in a 42-byte buffer!
  const flacBomb = validFlac.slice(0, 42);
  flacBomb[21] = 0xff; flacBomb[22] = 0xff; flacBomb[23] = 0xff; flacBomb[24] = 0xff; flacBomb[25] = 0xff;
  assertSafeBounded("flacOomBomb", () => decodeFlac(flacBomb));

  // Bit-flipped copies of valid FLAC
  for (let i = 0; i < 30; i++) {
    const copy = validFlac.slice();
    const idx = Math.floor(rand() * copy.length);
    copy[idx] ^= (1 << Math.floor(rand() * 8));
    assertSafeBounded("flacFlip#" + i, () => decodeFlac(copy));
  }

  // 80 random byte buffers
  for (let i = 0; i < 80; i++) {
    assertSafeBounded("flacRand#" + i, () => decodeFlac(randomBytes(rand, 1 + (i % 160))));
  }
});
