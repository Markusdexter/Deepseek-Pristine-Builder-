/**
 * Pass 3 (v1.2) DOM-free unit tests:
 *  - EBU Tech 3342 Loudness Range (LRA)
 *  - IndexedDB-free session & history serialization
 *  - 32-bit IEEE Float WAV & 2nd-order high-pass noise-shaped dither
 *  - Loudness normalization gain math & 4x True Peak ceiling verification
 *  - Tempo-synced delay division math
 */

import test from "node:test";
import assert from "node:assert/strict";
import { makeBuffer, sine } from "./helpers.mjs";
import { LUFSMeter, computeLRA } from "../src/metering.js";
import {
  encodeWavArrayBuffer,
  computeNormalizationGainDb,
  normalizeAndVerifyBuffer,
  measureBufferTruePeak
} from "../src/exporter.js";
import {
  encodeAudioBufferToRecord,
  decodeRecordToAudioBuffer,
  serializeHistory,
  restoreHistory,
  serializeSessionRecord,
  validateSessionRecord,
  STORAGE_FORMAT
} from "../src/storage.js";
import { HistoryManager } from "../src/history.js";
import { divisionToSeconds } from "../src/fx-extra.js";
import { averagePowerSpectrum } from "../src/analysis.js";

/* ------------------------ EBU Tech 3342 LRA ------------------------ */

test("LRA: steady-level sine has LRA near 0 LU", () => {
  const sr = 48000;
  const x = sine(1000, sr, 10, 0.25);
  const buf = makeBuffer([x, x], sr);
  const res = new LUFSMeter(sr).analyzeBuffer(buf);
  assert.ok(Number.isFinite(res.lraLU), "lraLU should be finite");
  assert.ok(res.lraLU < 0.2, "steady sine LRA should be < 0.2 LU, got " + res.lraLU);
});

test("LRA: dynamic signal with quiet and loud sections produces expected LRA", () => {
  const sr = 48000;
  // 6s quiet (-24 dBFS) + 6s medium (-15 dBFS) + 6s loud (-6 dBFS)
  const quiet = sine(1000, sr, 6, Math.pow(10, -24 / 20));
  const mid = sine(1000, sr, 6, Math.pow(10, -15 / 20));
  const loud = sine(1000, sr, 6, Math.pow(10, -6 / 20));
  const full = new Float32Array(quiet.length + mid.length + loud.length);
  full.set(quiet, 0);
  full.set(mid, quiet.length);
  full.set(loud, quiet.length + mid.length);

  const buf = makeBuffer([full, full], sr);
  const res = new LUFSMeter(sr).analyzeBuffer(buf);
  assert.ok(res.lraLU > 10 && res.lraLU < 20, "expected dynamic LRA between 10 and 20 LU, got " + res.lraLU);
});

test("LRA: silence and -20 LU relative gating behave per EBU Tech 3342", () => {
  assert.equal(computeLRA([]), 0);
  assert.equal(computeLRA([0, 0, 0]), 0);
  // 10 blocks at -14 LUFS and 10 blocks at -45 LUFS (below -20 LU relative gate -> ignored)
  const eLoud = Math.pow(10, (-14 + 0.691) / 10);
  const eVeryQuiet = Math.pow(10, (-45 + 0.691) / 10);
  const lra = computeLRA([...Array(10).fill(eLoud), ...Array(10).fill(eVeryQuiet)]);
  assert.ok(lra < 0.01, "very quiet blocks below -20 LU relative gate should be excluded, got " + lra);
});

/* ------------------------ Storage serialization ------------------------ */

test("Storage: AudioBuffer encode/decode round-trips Float32 samples accurately", () => {
  const sr = 44100;
  const chL = new Float32Array([0, 0.25, -0.5, 0.999, -1]);
  const chR = new Float32Array([-0.1, 0.5, 0.125, -0.75, 0.333]);
  const orig = makeBuffer([chL, chR], sr);

  const rec = encodeAudioBufferToRecord(orig);
  assert.equal(rec.sampleRate, sr);
  assert.equal(rec.numberOfChannels, 2);
  assert.equal(rec.length, 5);

  const mockCtx = {
    createBuffer(numCh, len, rate) {
      const chans = Array.from({ length: numCh }, () => new Float32Array(len));
      return makeBuffer(chans, rate);
    }
  };
  const decoded = decodeRecordToAudioBuffer(mockCtx, rec);
  assert.deepEqual(Array.from(decoded.getChannelData(0)), Array.from(chL));
  assert.deepEqual(Array.from(decoded.getChannelData(1)), Array.from(chR));
});

test("Storage: History serialization preserves snapshots, skips commands, and respects maxSteps", () => {
  let state = { v: 0 };
  const h = new HistoryManager({
    capture: () => ({ v: state.v }),
    restore: (s) => { state = { v: s.v }; }
  });
  h.commit("Step 1", () => { state.v = 1; });
  h.pushCommand({ label: "Cmd", undo: () => {}, redo: () => {} });
  h.commit("Step 2", () => { state.v = 2; });
  h.commit("Step 3", () => { state.v = 3; });
  h.undo(); // Step 3 -> redoStack

  const serialized = serializeHistory(h, 2);
  assert.equal(serialized.undoStack.length, 2, "only the 2 snapshot entries kept (command skipped)");
  assert.equal(serialized.redoStack.length, 1);

  const h2 = new HistoryManager({
    capture: () => ({ v: state.v }),
    restore: (s) => { state = { v: s.v }; }
  });
  restoreHistory(h2, serialized);
  assert.equal(h2.canUndo(), true);
  assert.equal(h2.canRedo(), true);
  h2.undo();
  assert.equal(state.v, 1);
  h2.redo();
  assert.equal(state.v, 2);
});

test("Storage: serializeSessionRecord & validateSessionRecord", () => {
  const sr = 48000;
  const buf = makeBuffer([sine(440, sr, 0.1, 0.5), sine(440, sr, 0.1, 0.5)], sr);
  const mockEngine = {
    loop: true,
    masterVolumeDb: 0,
    masterEQ: null,
    getDuration: () => 0.1,
    tracks: [
      {
        id: "trk_1",
        name: "Lead",
        color: "#00d2ff",
        volumeDb: -2,
        pan: 0.1,
        mute: false,
        solo: false,
        compBypass: true,
        compThreshold: -18,
        compRatio: 3,
        sendReverbLevel: 0.2,
        sendDelayLevel: 0.1,
        buffer: buf,
        eq: { getState: () => ({ bypass: false, bands: [] }) },
        getInsertsState: () => []
      }
    ]
  };

  const rec = serializeSessionRecord(mockEngine, { name: "Test Mix" });
  assert.equal(rec.format, STORAGE_FORMAT);
  assert.equal(rec.name, "Test Mix");
  assert.equal(rec.tracksAudio.length, 1);
  assert.equal(validateSessionRecord(rec), null);
  assert.notEqual(validateSessionRecord({}), null);
  assert.notEqual(validateSessionRecord({ format: STORAGE_FORMAT, id: "x", state: {}, tracksAudio: [{}] }), null);
});

/* ------------------------ 32-bit Float WAV & Noise-Shaped Dither ------------------------ */

test("WAV: 32-bit IEEE float header and lossless sample round-trip", () => {
  const sr = 48000;
  const chL = new Float32Array([0, 0.123456, -0.987654, 1.25]); // note >1.0 preserved in float32!
  const chR = new Float32Array([-0.5, 0.5, 0.25, -1.25]);
  const ab = encodeWavArrayBuffer(makeBuffer([chL, chR], sr), 32);
  const view = new DataView(ab);

  assert.equal(view.getUint16(20, true), 3, "format tag should be 3 (WAVE_FORMAT_IEEE_FLOAT)");
  assert.equal(view.getUint16(22, true), 2, "2 channels");
  assert.equal(view.getUint32(24, true), sr, "sampleRate");
  assert.equal(view.getUint16(34, true), 32, "32 bits per sample");
  assert.equal(ab.byteLength, 44 + 4 * 2 * 4);

  // Verify exact float32 values including > 0 dBFS headroom
  assert.ok(Math.abs(view.getFloat32(44 + 3 * 8, true) - 1.25) < 1e-6);
  assert.ok(Math.abs(view.getFloat32(44 + 3 * 8 + 4, true) - (-1.25)) < 1e-6);
});

test("Dither: noise-shaped 16-bit dither reduces low-frequency quantization noise vs TPDF", () => {
  const sr = 48000;
  const n = 16384;
  // Silent input so the output IS pure quantization + dither noise
  const zeros = new Float32Array(n);
  const src = makeBuffer([zeros], sr);

  const decode16 = (ab) => {
    const view = new DataView(ab);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(44 + i * 2, true) / 32767;
    return out;
  };

  const tpdfOut = decode16(encodeWavArrayBuffer(src, 16, { dither: "tpdf" }));
  const nsOut = decode16(encodeWavArrayBuffer(src, 16, { dither: "noise-shaped" }));

  const psTpdf = averagePowerSpectrum(makeBuffer([tpdfOut], sr), 4096);
  const psNs = averagePowerSpectrum(makeBuffer([nsOut], sr), 4096);

  // Sum noise power in audible low/mid band (200 Hz - 4000 Hz)
  let lowTpdf = 0;
  let lowNs = 0;
  for (let k = 1; k < psTpdf.power.length; k++) {
    const f = k * psTpdf.binHz;
    if (f >= 200 && f <= 4000) {
      lowTpdf += psTpdf.power[k];
      lowNs += psNs.power[k];
    }
  }
  const improvementDb = 10 * Math.log10(lowTpdf / Math.max(1e-20, lowNs));
  assert.ok(improvementDb > 4, "noise-shaped dither should reduce 200-4kHz noise floor by >4 dB vs TPDF, got " + improvementDb.toFixed(2) + " dB");
});

/* ------------------------ Loudness Normalization & True Peak Verification ------------------------ */

test("Normalization: computeNormalizationGainDb math, clamping, and silence handling", () => {
  const g1 = computeNormalizationGainDb(-20, -14);
  assert.equal(g1.skipped, false);
  assert.ok(Math.abs(g1.gainDb - 6) < 1e-6);
  assert.ok(Math.abs(g1.linearGain - Math.pow(10, 6 / 20)) < 1e-5);

  const clamped = computeNormalizationGainDb(-50, -14, 24);
  assert.equal(clamped.gainDb, 24, "should clamp boost to +maxGainDb");

  const silent = computeNormalizationGainDb(-70, -14);
  assert.equal(silent.skipped, true);
  assert.equal(silent.gainDb, 0);
  assert.equal(silent.linearGain, 1);
});

test("Normalization: normalizeAndVerifyBuffer hits target LUFS and enforces true-peak ceiling", () => {
  const sr = 48000;
  // Quiet stereo sine (~ -20 LUFS)
  const amp = Math.pow(10, -20 / 20);
  const s = sine(1000, sr, 2.5, amp);
  const buf = makeBuffer([s, s], sr);

  const res = normalizeAndVerifyBuffer(buf, { normalize: true, targetLUFS: -14, ceilingDb: -1.0 });
  assert.ok(Math.abs(res.finalLUFS - (-14)) < 0.15, "final LUFS should be ~ -14, got " + res.finalLUFS);
  assert.equal(res.ceilingPassed, true);

  // Now ask for -2 LUFS with a -4.0 dBTP ceiling -> ceiling protection must trim it down!
  const resClip = normalizeAndVerifyBuffer(buf, { normalize: true, targetLUFS: -2, ceilingDb: -4.0 });
  assert.equal(resClip.ceilingPassed, true);
  assert.ok(resClip.verifiedTruePeakDb <= -3.95, "true peak must respect -4.0 dBTP ceiling, got " + resClip.verifiedTruePeakDb);
  assert.ok(resClip.ceilingTrimDb < 0, "ceiling trim should have engaged");

  // Double check directly with measureBufferTruePeak
  const direct = measureBufferTruePeak(resClip.buffer);
  assert.ok(direct.truePeakDb <= -3.95);
});

/* ------------------------ Extra FX: Delay sync math ------------------------ */

test("FX Extra: divisionToSeconds computes musical delay times accurately", () => {
  assert.ok(Math.abs(divisionToSeconds(120, "1/4") - 0.5) < 1e-6);
  assert.ok(Math.abs(divisionToSeconds(120, "1/8D") - 0.375) < 1e-6);
  assert.ok(Math.abs(divisionToSeconds(120, "1/16") - 0.125) < 1e-6);
  assert.ok(Math.abs(divisionToSeconds(60, "1/4") - 1.0) < 1e-6);
});
