import test from "node:test";
import assert from "node:assert/strict";
import {
  deClick,
  deClip,
  verifyStftIdentity,
  phaseVocoderTimeStretch,
} from "../src/dsp/repair-vocoder-v15.js";

test("BP-1: verifyStftIdentity achieves < -120 dBFS reconstruction error with Hann 75% COLA", () => {
  const sr = 48000;
  const n = 4096;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sig[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.3 * Math.cos((2 * Math.PI * 1850 * i) / sr);
  }
  const { maxErrorDb } = verifyStftIdentity(sig, 1024, 256);
  assert.ok(maxErrorDb < -120, `expected STFT/ISTFT identity < -120 dBFS, got ${maxErrorDb.toFixed(2)} dBFS`);
});

test("BP-1: deClick detects and repairs impulsive clicks by > 25 dB SNR while preserving clean audio", () => {
  const sr = 48000;
  const n = 4096;
  const clean = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    clean[i] = 0.35 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.15 * Math.sin((2 * Math.PI * 1100 * i) / sr);
  }
  const dirty = clean.slice();
  // Inject 3 sharp impulsive clicks (1–3 samples wide)
  dirty[800] += 0.95;
  dirty[1600] -= 0.9; dirty[1601] -= 0.85;
  dirty[2900] += 0.88;

  const { output, clicksDetected, samplesRepaired } = deClick(dirty, sr, { threshold: 6.0 });
  assert.ok(clicksDetected >= 3, `expected >= 3 clicks detected, got ${clicksDetected}`);
  assert.ok(samplesRepaired >= 4, `expected >= 4 samples repaired, got ${samplesRepaired}`);

  // Measure error reduction vs clean reference
  let errDirty = 0, errRepaired = 0;
  for (let i = 100; i < n - 100; i++) {
    errDirty += (dirty[i] - clean[i]) ** 2;
    errRepaired += (output[i] - clean[i]) ** 2;
  }
  const snrGainDb = 10 * Math.log10((errDirty + 1e-24) / (errRepaired + 1e-24));
  assert.ok(snrGainDb > 25, `expected deClick SNR improvement > 25 dB, got ${snrGainDb.toFixed(2)} dB`);
});

test("BP-1: deClip restores clipped sine crests via C1 cubic Hermite spline and reduces distortion > 12 dB", () => {
  const sr = 48000;
  const n = 4096;
  const clean = new Float32Array(n);
  const clipped = new Float32Array(n);
  const ceiling = 0.65;
  for (let i = 0; i < n; i++) {
    const x = 0.92 * Math.sin((2 * Math.PI * 220 * i) / sr);
    clean[i] = x;
    clipped[i] = Math.max(-ceiling, Math.min(ceiling, x));
  }

  const { output, clipsDetected, samplesRepaired } = deClip(clipped, { threshold: ceiling - 0.005 });
  assert.ok(clipsDetected >= 10, `expected >= 10 clipped regions detected, got ${clipsDetected}`);
  assert.ok(samplesRepaired > 200, `expected > 200 clipped samples repaired, got ${samplesRepaired}`);

  let errClipped = 0, errRepaired = 0;
  for (let i = 200; i < n - 200; i++) {
    errClipped += (clipped[i] - clean[i]) ** 2;
    errRepaired += (output[i] - clean[i]) ** 2;
  }
  const improvementDb = 10 * Math.log10((errClipped + 1e-24) / (errRepaired + 1e-24));
  assert.ok(improvementDb > 12, `expected deClip MSE improvement > 12 dB, got ${improvementDb.toFixed(2)} dB`);

  // Peak crest must exceed the clip ceiling again
  let peakOut = 0;
  for (let i = 200; i < n - 200; i++) peakOut = Math.max(peakOut, Math.abs(output[i]));
  assert.ok(peakOut > ceiling + 0.15, `expected restored peak > ${ceiling + 0.15}, got ${peakOut.toFixed(3)}`);
});

test("Algo #63: phaseVocoderTimeStretch stretches duration by 1.5x while preserving sine pitch within 5 Hz", () => {
  const sr = 48000;
  const f0 = 440;
  const n = 16384;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.6 * Math.sin((2 * Math.PI * f0 * i) / sr);

  const stretch = 1.5;
  const out = phaseVocoderTimeStretch(sig, stretch, { fftSize: 1024, hopSize: 256, phaseLock: true });

  // Duration must scale by ~1.5x (within 10%)
  assert.ok(Math.abs(out.length / n - stretch) < 0.1,
    `expected length ratio ~${stretch}, got ${(out.length / n).toFixed(3)}`);

  // Measure pitch of middle steady-state segment via zero-crossing rate
  const start = Math.floor(out.length * 0.25);
  const end = Math.floor(out.length * 0.75);
  let crossings = 0;
  let energy = 0;
  for (let i = start; i < end; i++) {
    energy += out[i] * out[i];
    if (out[i - 1] <= 0 && out[i] > 0) crossings++;
  }
  const rms = Math.sqrt(energy / (end - start));
  assert.ok(rms > 0.25, `expected audible steady-state RMS > 0.25, got ${rms.toFixed(3)}`);
  const estFreq = (crossings * sr) / (end - start);
  assert.ok(Math.abs(estFreq - f0) < 5, `expected preserved pitch ~${f0} Hz, got ${estFreq.toFixed(2)} Hz`);
});

test("Algo #63: phaseVocoderTimeStretch compresses duration by 0.75x while preserving pitch", () => {
  const sr = 48000;
  const f0 = 660;
  const n = 16384;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.5 * Math.sin((2 * Math.PI * f0 * i) / sr);

  const out = phaseVocoderTimeStretch(sig, 0.75, { fftSize: 1024, hopSize: 256, phaseLock: false });
  assert.ok(Math.abs(out.length / n - 0.75) < 0.1,
    `expected length ratio ~0.75, got ${(out.length / n).toFixed(3)}`);

  const start = Math.floor(out.length * 0.25);
  const end = Math.floor(out.length * 0.75);
  let crossings = 0;
  for (let i = start; i < end; i++) {
    if (out[i - 1] <= 0 && out[i] > 0) crossings++;
  }
  const estFreq = (crossings * sr) / (end - start);
  assert.ok(Math.abs(estFreq - f0) < 8, `expected preserved pitch ~${f0} Hz, got ${estFreq.toFixed(2)} Hz`);
});
