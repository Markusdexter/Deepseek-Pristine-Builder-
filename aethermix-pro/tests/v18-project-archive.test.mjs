/**
 * AetherMix Pro v1.8 Milestone 5 (V18-5) — Portable Single-File `.aethermix` Project Archive
 * Export & Import (PKZIP round-trip with CRC-32 integrity verification).
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  parseStoreZip,
  packProjectArchive,
  unpackProjectArchive,
} from "../src/project-archive.js";

test("v1.8 M5 (V18-5): packProjectArchive & unpackProjectArchive round-trip project JSON + embedded WAV stems with CRC-32 check", () => {
  const sr = 48000;
  const N = 1024;
  const mkBuf = (val) => {
    const L = new Float32Array(N).fill(val);
    const R = new Float32Array(N).fill(-val);
    return { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
  };

  const session = {
    version: "1.8",
    masterVolumeDb: -1.5,
    automation: { lanes: [{ id: "master:volume", points: [{ t: 0, v: 0 }] }] },
  };
  const tracks = [
    { id: "trk_1", name: "Drums", volumeDb: -2, pan: 0, buffer: mkBuf(0.25) },
    { id: "trk_2", name: "Bass", volumeDb: -3, pan: -0.1, buffer: mkBuf(0.15) },
  ];

  const archiveBytes = packProjectArchive({ name: "Demo Project" }, session, tracks, { bitDepth: 16 });
  assert.ok(archiveBytes instanceof Uint8Array);
  assert.equal(archiveBytes[0], 0x50); // 'P'
  assert.equal(archiveBytes[1], 0x4b); // 'K'

  // Round-trip unpack & verify CRC-32 + contents
  const unpacked = unpackProjectArchive(archiveBytes);
  assert.equal(unpacked.meta.name, "Demo Project");
  assert.equal(unpacked.meta.format, "aethermix-archive-v1");
  assert.equal(unpacked.session.masterVolumeDb, -1.5);
  assert.equal(unpacked.tracks.length, 2);
  assert.ok(unpacked.audioFiles.has("audio/trk_1.wav"));
  assert.ok(unpacked.audioFiles.has("audio/trk_2.wav"));

  // Check RIFF WAV header inside extracted stem
  const wav1 = unpacked.audioFiles.get("audio/trk_1.wav");
  assert.equal(String.fromCharCode(wav1[0], wav1[1], wav1[2], wav1[3]), "RIFF");

  // Tamper 1 byte in archive -> CRC-32 verification must throw
  const corrupted = new Uint8Array(archiveBytes);
  corrupted[45] ^= 0xff;
  assert.throws(() => parseStoreZip(corrupted), /CRC-32/i);
});
