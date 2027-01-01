/**
 * AetherMix Pro v1.8 Milestone 2 (V18-2) — Album Mastering Sequencer
 * (Gaps, Equal-Power Crossfades, Red Book PQ/CUE Sheet & Loudness-Balanced Export).
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCueTime,
  generateCueSheet,
  compileAlbumMaster,
} from "../src/album-sequencer.js";

test("v1.8 M2 (V18-2): formatCueTime formats exact Red Book 75-fps MM:SS:FF timestamps", () => {
  assert.equal(formatCueTime(0), "00:00:00");
  assert.equal(formatCueTime(65.5), "01:05:37"); // 0.5 * 75 = 37.5 -> 37
  assert.equal(formatCueTime(180), "03:00:00");
});

test("v1.8 M2 (V18-2): compileAlbumMaster sequences tracks with gaps, crossfades, LUFS balancing & CUE sheet", () => {
  const sr = 48000;
  const N = sr * 1; // 1.0 s each
  const mkTone = (amp, freq) => {
    const L = new Float32Array(N), R = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const s = amp * Math.sin((2 * Math.PI * freq * i) / sr);
      L[i] = s; R[i] = s;
    }
    return { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
  };

  // Track 1 quiet (0.15), Track 2 louder (0.45), Track 3 medium (0.3)
  const tracks = [
    { title: "Intro", performer: "Aether", buffer: mkTone(0.15, 440), gapSec: 0, crossfadeSec: 0, isrc: "USAM12600001" },
    { title: "Main Theme", performer: "Aether", buffer: mkTone(0.45, 660), gapSec: 0.5, crossfadeSec: 0, isrc: "USAM12600002" },
    { title: "Outro", performer: "Aether", buffer: mkTone(0.30, 880), gapSec: 0, crossfadeSec: 0.25, isrc: "USAM12600003" },
  ];

  const compiled = compileAlbumMaster(tracks, {
    albumTitle: "Aether Sessions",
    performer: "Aether",
    filename: "aether-album.wav",
    targetLufs: -14.0,
    balanceLoudness: true,
  });

  // Total duration = 1.0 + 0.5 (gap) + 1.0 + (1.0 - 0.25 crossfade) = 3.25 s
  assert.ok(Math.abs(compiled.totalDurationSec - 3.25) < 0.01, `expected 3.25 s, got ${compiled.totalDurationSec}`);
  assert.equal(compiled.trackStarts.length, 3);
  assert.ok(Math.abs(compiled.trackStarts[1].startSec - 1.5) < 0.01);
  assert.ok(Math.abs(compiled.trackStarts[2].startSec - 2.25) < 0.01);

  // Loudness balancing must boost Track 1 more than Track 2
  assert.ok(compiled.report[0].appliedGainDb > compiled.report[1].appliedGainDb + 6);

  // Valid CUE sheet output
  assert.ok(compiled.cueSheet.includes('TITLE "Aether Sessions"'));
  assert.ok(compiled.cueSheet.includes("TRACK 01 AUDIO"));
  assert.ok(compiled.cueSheet.includes("TRACK 03 AUDIO"));
  assert.ok(compiled.cueSheet.includes("ISRC USAM12600002"));
  assert.ok(compiled.cueSheet.includes("INDEX 01 00:01:37"));
});

test("v1.8 M2 (V18-2): generateCueSheet renders valid standalone CUE text", () => {
  const cue = generateCueSheet({ title: "EP", performer: "Artist", filename: "ep.wav" }, [
    { title: "One", performer: "Artist", startSec: 0, pregapSec: 0 },
    { title: "Two", performer: "Artist", startSec: 120, pregapSec: 2 },
  ]);
  assert.ok(cue.includes('FILE "ep.wav" WAVE'));
  assert.ok(cue.includes("INDEX 00 01:58:00"));
  assert.ok(cue.includes("INDEX 01 02:00:00"));
});
