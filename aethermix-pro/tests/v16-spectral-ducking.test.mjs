/**
 * AetherMix Pro v1.6 — Milestone 2: STFT Spectral Ducking (#91)
 * Stereo per-bin sidechain dynamic EQ with temporal smoothing, mix, telemetry & track controller.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spectralDuckingStereo, SpectralDuckingController } from "../src/dsp/spatial-spectral-v15.js";

function makeSine(freqHz, sr, len, amp = 0.5) {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sr);
  return out;
}

function rms(buf, start = 0, end = buf.length) {
  let s = 0;
  for (let i = start; i < end; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, end - start));
}

test("v1.6 M2 (#91): spectralDuckingStereo ducks overlapping bins > 6 dB while preserving non-overlapping bins", () => {
  const sr = 48000;
  const n = 16384;
  // Target has 500 Hz + 4000 Hz; Sidechain has only 500 Hz
  const t500 = makeSine(500, sr, n, 0.35);
  const t4k = makeSine(4000, sr, n, 0.35);
  const targetL = new Float32Array(n);
  const targetR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    targetL[i] = t500[i] + t4k[i];
    targetR[i] = t500[i] + t4k[i];
  }
  const scL = makeSine(500, sr, n, 0.6);
  const scR = makeSine(500, sr, n, 0.6);

  const res = spectralDuckingStereo([targetL, targetR], [scL, scR], sr, {
    fftSize: 2048,
    thresholdDb: -36,
    ratio: 6,
    maxCutDb: 18,
    minFreq: 100,
    maxFreq: 12000,
    smoothing: 0.5,
    mix: 1.0,
  });

  assert.equal(res.channels.length, 2);
  assert.equal(res.channels[0].length, n);
  assert.ok(res.peakReductionDb > 6, `expected peakReductionDb > 6, got ${res.peakReductionDb}`);
  assert.ok(res.avgReductionDb instanceof Float32Array && res.avgReductionDb.length === 1025);

  // Measure correlation with 500 Hz vs 4000 Hz in middle region
  let corr500In = 0, corr500Out = 0, corr4kIn = 0, corr4kOut = 0;
  for (let i = 2048; i < n - 2048; i++) {
    corr500In += targetL[i] * t500[i];
    corr500Out += res.channels[0][i] * t500[i];
    corr4kIn += targetL[i] * t4k[i];
    corr4kOut += res.channels[0][i] * t4k[i];
  }
  const drop500Db = 20 * Math.log10(Math.abs(corr500Out) / Math.abs(corr500In));
  const drop4kDb = 20 * Math.log10(Math.abs(corr4kOut) / Math.abs(corr4kIn));
  assert.ok(drop500Db < -6, `expected 500 Hz ducked by > 6 dB, got ${drop500Db.toFixed(2)} dB`);
  assert.ok(Math.abs(drop4kDb) < 1.0, `expected 4 kHz preserved within +-1 dB, got ${drop4kDb.toFixed(2)} dB`);
});

test("v1.6 M2 (#91): spectralDuckingStereo mix=0 is sample-identical to dry target", () => {
  const sr = 48000;
  const n = 8192;
  const L = makeSine(880, sr, n, 0.4);
  const R = makeSine(1320, sr, n, 0.3);
  const res = spectralDuckingStereo([L, R], [L, R], sr, { mix: 0, thresholdDb: -40, ratio: 8 });
  for (let i = 0; i < n; i++) {
    assert.equal(res.channels[0][i], L[i]);
    assert.equal(res.channels[1][i], R[i]);
  }
});

test("v1.6 M2 (#91): SpectralDuckingController applies sidechain ducking and cleanly reverts to original buffer", () => {
  const sr = 48000;
  const n = 8192;
  const makeBuf = (L, R) => ({
    numberOfChannels: 2,
    sampleRate: sr,
    length: L.length,
    duration: L.length / sr,
    getChannelData: (c) => (c === 0 ? L : R),
  });
  const origL = makeSine(600, sr, n, 0.4);
  const origR = makeSine(600, sr, n, 0.4);
  const scL = makeSine(600, sr, n, 0.7);
  const scR = makeSine(600, sr, n, 0.7);

  const trTarget = { id: "trk_1", name: "Pad", buffer: makeBuf(origL.slice(), origR.slice()) };
  const trKey = { id: "trk_2", name: "Vocal", buffer: makeBuf(scL, scR) };
  const mockEngine = {
    tracks: [trTarget, trKey],
    ctx: {
      sampleRate: sr,
      createBuffer: (ch, len, rate) => {
        const data = Array.from({ length: ch }, () => new Float32Array(len));
        return { numberOfChannels: ch, sampleRate: rate, length: len, duration: len / rate, getChannelData: (c) => data[c] };
      },
    },
    _notify() {},
  };

  const ctrl = new SpectralDuckingController(mockEngine);
  const result = ctrl.apply("trk_1", "trk_2", { thresholdDb: -36, ratio: 6, maxCutDb: 18, mix: 1.0 });
  assert.ok(result.ok);
  assert.ok(ctrl.hasOriginal("trk_1"));
  assert.ok(rms(trTarget.buffer.getChannelData(0), 2048, n - 2048) < rms(origL, 2048, n - 2048) * 0.6);

  const reverted = ctrl.revert("trk_1");
  assert.ok(reverted);
  assert.equal(ctrl.hasOriginal("trk_1"), false);
  for (let i = 0; i < n; i++) {
    assert.equal(trTarget.buffer.getChannelData(0)[i], origL[i]);
  }
});
