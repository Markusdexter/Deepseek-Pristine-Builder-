import test from "node:test";
import assert from "node:assert/strict";
import { encodeFlac, decodeFlac, encodeFlacInt, md5Bytes } from "../src/flac-codec.js";
import { packProjectArchive, unpackProjectArchive } from "../src/project-archive.js";

test("V19-2: pure-JS MD5 matches RFC 1321 test vectors", () => {
  const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  assert.equal(hex(md5Bytes(new Uint8Array(0))), "d41d8cd98f00b204e9800998ecf8427e");
  assert.equal(hex(md5Bytes(new TextEncoder().encode("abc"))), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(hex(md5Bytes(new TextEncoder().encode("message digest"))), "f96b697d7cb7938d525a2f31aaf161d0");
});

test("V19-2: bit-exact 16-bit stereo FLAC round-trip on musical sine + silence + extremes and smaller than WAV", () => {
  const sr = 44100;
  const N = 10000;
  const L = new Int32Array(N);
  const R = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (i < 1000) {
      L[i] = 0; R[i] = 0; // constant silence
    } else if (i < 9990) {
      L[i] = Math.round(24000 * Math.sin(2 * Math.PI * 440 * i / sr) + 4000 * Math.sin(2 * Math.PI * 880 * i / sr));
      R[i] = Math.round(22000 * Math.sin(2 * Math.PI * 440 * i / sr + 0.1) + 3000 * Math.sin(2 * Math.PI * 660 * i / sr));
    } else {
      L[i] = (i % 2 === 0) ? 32767 : -32768;
      R[i] = (i % 2 === 0) ? -32768 : 32767;
    }
  }
  const flac = encodeFlacInt([L, R], sr, 16);
  assert.equal(String.fromCharCode(...flac.subarray(0, 4)), "fLaC");
  const rawPcmSize = N * 2 * 2;
  assert.ok(flac.length < rawPcmSize * 0.75, "FLAC (" + flac.length + ") should compress musical audio vs raw PCM (" + rawPcmSize + ")");

  const dec = decodeFlac(flac);
  assert.equal(dec.sampleRate, sr);
  assert.equal(dec.numberOfChannels, 2);
  assert.equal(dec.bitsPerSample, 16);
  assert.equal(dec.length, N);
  for (let i = 0; i < N; i++) {
    assert.equal(dec.intChannels[0][i], L[i], "L mismatch at sample " + i);
    assert.equal(dec.intChannels[1][i], R[i], "R mismatch at sample " + i);
  }
});

test("V19-2: bit-exact 24-bit stereo and mono FLAC round-trip including full 24-bit range and white noise", () => {
  const sr = 48000;
  const N = 5000;
  const L = new Int32Array(N);
  const R = new Int32Array(N);
  let seed = 42;
  for (let i = 0; i < N; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (i < 3500) {
      L[i] = Math.round(6000000 * Math.sin(2 * Math.PI * 220 * i / sr));
      R[i] = Math.round(5500000 * Math.cos(2 * Math.PI * 330 * i / sr));
    } else if (i < 4990) {
      // High-entropy noise exercises VERBATIM/high-Rice fallback
      L[i] = ((seed >>> 8) - 8388608);
      R[i] = (((seed ^ 0x55555555) >>> 8) - 8388608);
    } else {
      L[i] = i % 2 === 0 ? 8388607 : -8388608;
      R[i] = i % 2 === 0 ? -8388608 : 8388607;
    }
  }
  const flacStereo = encodeFlacInt([L, R], sr, 24);
  const decStereo = decodeFlac(flacStereo);
  assert.equal(decStereo.bitsPerSample, 24);
  assert.equal(decStereo.length, N);
  for (let i = 0; i < N; i++) {
    assert.equal(decStereo.intChannels[0][i], L[i], "24-bit L mismatch at " + i);
    assert.equal(decStereo.intChannels[1][i], R[i], "24-bit R mismatch at " + i);
  }

  // Mono 24-bit
  const flacMono = encodeFlacInt([L], sr, 24);
  const decMono = decodeFlac(flacMono);
  assert.equal(decMono.numberOfChannels, 1);
  for (let i = 0; i < N; i++) {
    assert.equal(decMono.intChannels[0][i], L[i], "24-bit mono mismatch at " + i);
  }
});

test("V19-2: decodeFlac rejects corrupted frame CRC-16 / MD5", () => {
  const sr = 48000;
  const L = new Int32Array(2048);
  for (let i = 0; i < L.length; i++) L[i] = Math.round(10000 * Math.sin(i * 0.05));
  const flac = encodeFlacInt([L], sr, 16);
  const bad = flac.slice();
  bad[bad.length - 5] ^= 0xff;
  assert.throws(() => decodeFlac(bad), /CRC|MD5|sync|corrupt/i);
});

test("V19-2: .aethermix archive supports optional FLAC stems that are smaller than WAV and round-trip cleanly", () => {
  const sr = 48000, N = 9600;
  const ch0 = new Float32Array(N);
  const ch1 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    ch0[i] = 0.4 * Math.sin(2 * Math.PI * 330 * i / sr);
    ch1[i] = 0.35 * Math.sin(2 * Math.PI * 330 * i / sr + 0.15);
  }
  const buf = { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? ch0 : ch1) };
  const tracks = [{ id: "trk_1", name: "Synth", volumeDb: -2, pan: 0, mute: false, solo: false, buffer: buf, inserts: [] }];

  const wavArchive = packProjectArchive({ name: "Test" }, { masterVolumeDb: 0 }, tracks, { audioFormat: "wav", bitDepth: 24 });
  const flacArchive = packProjectArchive({ name: "Test" }, { masterVolumeDb: 0 }, tracks, { audioFormat: "flac", bitDepth: 24 });
  assert.ok(flacArchive.length < wavArchive.length * 0.75, "FLAC archive (" + flacArchive.length + ") should be much smaller than WAV archive (" + wavArchive.length + ")");

  const unpacked = unpackProjectArchive(flacArchive);
  assert.equal(unpacked.meta.audioFormat, "flac");
  assert.equal(unpacked.tracks[0].audioPath, "audio/trk_1.flac");
  const flacBytes = unpacked.audioFiles.get("audio/trk_1.flac");
  assert.ok(flacBytes && String.fromCharCode(...flacBytes.subarray(0, 4)) === "fLaC");
  const decoded = decodeFlac(flacBytes);
  let maxErr = 0;
  for (let i = 0; i < N; i++) {
    maxErr = Math.max(maxErr, Math.abs(decoded.channels[0][i] - ch0[i]));
    maxErr = Math.max(maxErr, Math.abs(decoded.channels[1][i] - ch1[i]));
  }
  assert.ok(maxErr < 2e-7, "24-bit FLAC float error should be < 2e-7, got " + maxErr);
});
