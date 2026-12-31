/**
 * AetherMix Pro v1.6 — Milestone 4: Track Repair (BP-1)
 * De-Click, De-Clip, and STFT Spectral De-Noise (Ephraim-Malah / Boll spectral subtraction)
 * + stereo track repair controller.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { deNoise, repairTrackChannels, TrackRepairController } from "../src/dsp/repair-vocoder-v15.js";

function seededNoise(n, amp = 0.02, seedInit = 42) {
  let s = seedInit >>> 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    out[i] = amp * ((s / 0xffffffff) * 2 - 1);
  }
  return out;
}

function rms(buf, start, end) {
  let acc = 0;
  for (let i = start; i < end; i++) acc += buf[i] * buf[i];
  return Math.sqrt(acc / Math.max(1, end - start));
}

test("v1.6 M4 (BP-1): deNoise attenuates stationary broadband noise >= 10 dB while preserving 1 kHz tone", () => {
  const sr = 48000;
  const n = 24576; // ~0.51 s: first 0.2 s noise-only, remainder 1 kHz tone + noise
  const noise = seededNoise(n, 0.03, 98765);
  const sig = new Float32Array(n);
  const toneStart = 10240;
  for (let i = 0; i < n; i++) {
    const tone = i >= toneStart ? 0.35 * Math.sin((2 * Math.PI * 1000 * i) / sr) : 0;
    sig[i] = tone + noise[i];
  }

  const res = deNoise(sig, sr, { reductionDb: 18, sensitivity: 1.5, fftSize: 1024 });
  assert.equal(res.output.length, n);
  for (let i = 0; i < n; i++) assert.ok(Number.isFinite(res.output[i]));

  const noiseBefore = rms(sig, 2048, 8192);
  const noiseAfter = rms(res.output, 2048, 8192);
  const reductionDb = 20 * Math.log10(noiseBefore / Math.max(1e-12, noiseAfter));
  assert.ok(reductionDb >= 10, `expected >= 10 dB noise floor reduction, got ${reductionDb.toFixed(2)} dB`);

  // Tone region preserved within +-1.5 dB
  const toneBefore = rms(sig, toneStart + 2048, n - 2048);
  const toneAfter = rms(res.output, toneStart + 2048, n - 2048);
  const toneDeltaDb = Math.abs(20 * Math.log10(toneAfter / toneBefore));
  assert.ok(toneDeltaDb <= 1.5, `expected tone preserved within +-1.5 dB, got ${toneDeltaDb.toFixed(2)} dB`);
});

test("v1.6 M4 (BP-1): deNoise reductionDb=0 is sample-identical bypass", () => {
  const sig = seededNoise(4096, 0.1, 7);
  const res = deNoise(sig, 48000, { reductionDb: 0 });
  for (let i = 0; i < sig.length; i++) assert.equal(res.output[i], sig[i]);
});

test("v1.6 M4 (BP-1): repairTrackChannels chains de-clip, de-click & de-noise on stereo audio", () => {
  const sr = 48000;
  const n = 16384;
  const noise = seededNoise(n, 0.015, 111);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const tone = i >= 6000 ? Math.max(-0.99, Math.min(0.99, 1.25 * Math.sin((2 * Math.PI * 220 * i) / sr))) : 0;
    L[i] = tone + noise[i];
    R[i] = tone + noise[i];
  }
  // Inject a sharp impulsive click in the quiet region
  L[3000] += 0.85;
  R[3000] -= 0.85;

  const res = repairTrackChannels([L, R], sr, {
    deClip: true,
    deClipThreshold: 0.98,
    deClick: true,
    deClickThreshold: 6.0,
    deNoise: true,
    deNoiseReductionDb: 14,
  });

  assert.equal(res.channels.length, 2);
  assert.ok(res.clipsDetected > 0, `expected clips detected, got ${res.clipsDetected}`);
  assert.ok(res.clicksDetected > 0, `expected clicks detected, got ${res.clicksDetected}`);
  assert.ok(res.noiseReductionDb > 6, `expected noise reduction > 6 dB, got ${res.noiseReductionDb}`);
});

test("v1.6 M4 (BP-1): TrackRepairController applies repair and cleanly reverts original buffer", () => {
  const sr = 48000;
  const n = 8192;
  const orig = seededNoise(n, 0.03, 55);
  orig[2000] = 0.9;
  const makeBuf = (arr) => ({
    numberOfChannels: 1,
    sampleRate: sr,
    length: arr.length,
    duration: arr.length / sr,
    getChannelData: () => arr,
  });
  const tr = { id: "trk_1", name: "Vocals", buffer: makeBuf(orig.slice()) };
  const engine = {
    tracks: [tr],
    ctx: {
      sampleRate: sr,
      createBuffer: (ch, len, rate) => {
        const d = Array.from({ length: ch }, () => new Float32Array(len));
        return { numberOfChannels: ch, sampleRate: rate, length: len, duration: len / rate, getChannelData: (c) => d[c] };
      },
    },
    _notify() {},
  };

  const ctrl = new TrackRepairController(engine);
  const res = ctrl.apply("trk_1", { deClick: true, deClip: false, deNoise: true, deNoiseReductionDb: 12 });
  assert.ok(res.ok);
  assert.ok(ctrl.hasOriginal("trk_1"));
  assert.ok(ctrl.revert("trk_1"));
  assert.equal(ctrl.hasOriginal("trk_1"), false);
  for (let i = 0; i < n; i++) assert.equal(tr.buffer.getChannelData(0)[i], orig[i]);
});
