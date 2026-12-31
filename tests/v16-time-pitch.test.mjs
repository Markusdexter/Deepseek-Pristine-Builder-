/**
 * AetherMix Pro v1.6 Milestone 5 — Phase-Vocoder Clip Time-Stretch & Pitch-Shift (#63) Tests
 * References: Laroche & Dolson (1999), "Improved Phase Vocoder Time-Scale Modification of Audio",
 * IEEE Trans. Speech & Audio Processing 7(3), pp. 323-332.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  phaseVocoderPitchShift,
  processClipTimePitch,
  TimePitchController,
} from "../src/dsp/repair-vocoder-v15.js";

/** Estimate dominant frequency in Hz via Hann-windowed DFT peak near expected range. */
function dominantFreqHz(sig, sr, minHz = 100, maxHz = 2000) {
  const N = Math.min(8192, sig.length);
  const start = Math.max(0, Math.floor((sig.length - N) / 2));
  const minK = Math.max(1, Math.floor((minHz * N) / sr));
  const maxK = Math.min(Math.floor(N / 2) - 1, Math.ceil((maxHz * N) / sr));
  let bestK = minK;
  let bestMag = -1;
  for (let k = minK; k <= maxK; k++) {
    let re = 0;
    let im = 0;
    const w = (2 * Math.PI * k) / N;
    for (let n = 0; n < N; n++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
      const x = sig[start + n] * win;
      re += x * Math.cos(w * n);
      im -= x * Math.sin(w * n);
    }
    const mag = re * re + im * im;
    if (mag > bestMag) {
      bestMag = mag;
      bestK = k;
    }
  }
  return (bestK * sr) / N;
}

test("v1.6 M5 (#63): phaseVocoderPitchShift shifts +12 st and -7 st while preserving clip length", () => {
  const sr = 48000;
  const N = 24000; // 0.5 s
  const x = new Float32Array(N);
  for (let n = 0; n < N; n++) x[n] = 0.5 * Math.sin((2 * Math.PI * 440 * n) / sr);

  // 0 semitones = exact bypass
  const bypass = phaseVocoderPitchShift(x, 0);
  assert.equal(bypass.length, N);
  let maxErr = 0;
  for (let n = 0; n < N; n++) maxErr = Math.max(maxErr, Math.abs(bypass[n] - x[n]));
  assert.ok(maxErr < 1e-6, `expected bypass error < 1e-6, got ${maxErr}`);

  // +12 semitones -> 880 Hz, same length
  const upOct = phaseVocoderPitchShift(x, 12, { fftSize: 2048, phaseLock: true });
  assert.equal(upOct.length, N, "pitch shift must preserve clip length");
  const fUp = dominantFreqHz(upOct, sr, 200, 1500);
  assert.ok(Math.abs(fUp - 880) < 20, `expected ~880 Hz (+12 st), got ${fUp.toFixed(1)} Hz`);

  // -7 semitones -> 293.66 Hz, same length
  const downFifth = phaseVocoderPitchShift(x, -7, { fftSize: 2048, phaseLock: true });
  assert.equal(downFifth.length, N);
  const fDown = dominantFreqHz(downFifth, sr, 150, 800);
  const targetDown = 440 * Math.pow(2, -7 / 12);
  assert.ok(Math.abs(fDown - targetDown) < 20, `expected ~${targetDown.toFixed(1)} Hz (-7 st), got ${fDown.toFixed(1)} Hz`);
});

test("v1.6 M5 (#63): processClipTimePitch combines stretchRatio=1.5 and pitchSemitones=+5 on stereo clips", () => {
  const sr = 48000;
  const N = 16000;
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    L[n] = 0.5 * Math.sin((2 * Math.PI * 440 * n) / sr);
    R[n] = 0.5 * Math.cos((2 * Math.PI * 440 * n) / sr);
  }

  const res = processClipTimePitch([L, R], {
    stretchRatio: 1.5,
    pitchSemitones: 5,
    phaseLock: true,
    fftSize: 2048,
  });

  assert.equal(res.channels.length, 2);
  const expectedLen = Math.round(N * 1.5);
  assert.ok(Math.abs(res.channels[0].length - expectedLen) <= 16,
    `expected length ~${expectedLen}, got ${res.channels[0].length}`);
  assert.equal(res.channels[0].length, res.channels[1].length);

  const targetHz = 440 * Math.pow(2, 5 / 12); // ~587.33 Hz
  const fL = dominantFreqHz(res.channels[0], sr, 300, 1000);
  const fR = dominantFreqHz(res.channels[1], sr, 300, 1000);
  assert.ok(Math.abs(fL - targetHz) < 20, `expected L ~${targetHz.toFixed(1)} Hz, got ${fL.toFixed(1)} Hz`);
  assert.ok(Math.abs(fR - targetHz) < 20, `expected R ~${targetHz.toFixed(1)} Hz, got ${fR.toFixed(1)} Hz`);
});

test("v1.6 M5 (#63): TimePitchController applies stretch/pitch non-destructively and cleanly reverts", () => {
  const sr = 48000;
  const N = 12000;
  const mkBuf = (nCh, len) => {
    const ch = Array.from({ length: nCh }, () => new Float32Array(len));
    return { numberOfChannels: nCh, length: len, sampleRate: sr, getChannelData: (c) => ch[c] };
  };
  const orig = mkBuf(2, N);
  for (let n = 0; n < N; n++) {
    const s = 0.4 * Math.sin((2 * Math.PI * 330 * n) / sr);
    orig.getChannelData(0)[n] = s;
    orig.getChannelData(1)[n] = s;
  }

  const track = { id: "tr-v", name: "Vocal", buffer: orig };
  const engine = {
    tracks: [track],
    ctx: { createBuffer: (nCh, len) => mkBuf(nCh, len) },
    _notify() {},
  };

  const ctrl = new TimePitchController(engine);
  const res = ctrl.apply("tr-v", { stretchRatio: 1.25, pitchSemitones: 3, phaseLock: true });
  assert.equal(res.ok, true);
  assert.equal(ctrl.hasOriginal("tr-v"), true);
  assert.ok(Math.abs(track.buffer.length - Math.round(N * 1.25)) <= 16);

  assert.equal(ctrl.revert("tr-v"), true);
  assert.equal(ctrl.hasOriginal("tr-v"), false);
  assert.equal(track.buffer, orig);
  assert.equal(track.buffer.length, N);
});
