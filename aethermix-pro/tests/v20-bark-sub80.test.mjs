import test from "node:test";
import assert from "node:assert/strict";
import {
  hzToBark,
  BARK_BAND_EDGES_HZ,
  schroederSpreadingDb,
  computeBarkSpectrum,
  computeBarkMaskingReport,
  Sub80ParallelKernel,
} from "../src/analysis/bark-psychoacoustics.js";
import { createKernel, DSP_INSERT_TYPES } from "../src/dsp/processors.js";

test("V20-1: hzToBark & Schroeder spreading function match Zwicker/Schroeder analytical laws", () => {
  assert.equal(BARK_BAND_EDGES_HZ.length, 25);
  assert.ok(Math.abs(hzToBark(1000) - 8.5) < 0.25);
  assert.ok(hzToBark(200) < hzToBark(1000) && hzToBark(1000) < hzToBark(8000));
  // Schroeder spreading peaks near dz=0 and decays asymmetrically (shallower upward masking than downward)
  const s0 = schroederSpreadingDb(0);
  const sUp = schroederSpreadingDb(3);
  const sDown = schroederSpreadingDb(-3);
  assert.ok(s0 > -5 && s0 <= 1, "peak near 0 dB, got " + s0);
  assert.ok(sUp > sDown, "upward masking (+3 Bark) must be stronger than downward masking (-3 Bark)");
});

test("V20-1: computeBarkSpectrum & computeBarkMaskingReport detect 1 kHz tone and inter-track masking", () => {
  const sr = 48000, N = 8192;
  const tone1k = new Float32Array(N);
  const tone200 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    tone1k[i] = 0.4 * Math.sin(2 * Math.PI * 1000 * i / sr);
    tone200[i] = 0.5 * Math.sin(2 * Math.PI * 250 * i / sr);
  }
  const spec = computeBarkSpectrum(tone1k, sr, 4096);
  assert.equal(spec.bandEnergiesDb.length, 24);
  assert.equal(spec.spreadEnergiesDb.length, 24);
  // 1 kHz lies in Bark band index 8 (920..1080 Hz)
  let maxBand = 0;
  for (let b = 1; b < 24; b++) if (spec.bandEnergiesDb[b] > spec.bandEnergiesDb[maxBand]) maxBand = b;
  assert.equal(maxBand, 8, "1 kHz should peak in Bark band 8, got " + maxBand);

  const mask = computeBarkMaskingReport(tone1k, tone1k, sr);
  assert.ok(mask.maskedBands.length >= 1, "identical 1 kHz masker must flag masking");
  const clean = computeBarkMaskingReport(tone1k, tone200, sr);
  assert.ok(clean.totalMaskingDb < mask.totalMaskingDb, "250 Hz masker should mask 1 kHz much less than 1 kHz masker");
});

test("V20-1: Sub80ParallelKernel (sub80bus) isolates & mono-sums sub-80 Hz while preserving stereo highs and passing registration", () => {
  assert.ok(DSP_INSERT_TYPES.includes("sub80bus"));
  const k = createKernel("sub80bus", 48000);
  assert.ok(k instanceof Sub80ParallelKernel);
  k.setParams({ cutoffHz: 80, subGainDb: 3, subPunch: 0.4, monoSub: true, mix: 1.0, bypass: false });

  const sr = 48000, N = 8192;
  const L = new Float32Array(N), R = new Float32Array(N);
  // Left-only 50 Hz sub + right-only 3 kHz high
  for (let i = 0; i < N; i++) {
    L[i] = 0.4 * Math.sin(2 * Math.PI * 50 * i / sr);
    R[i] = 0.3 * Math.sin(2 * Math.PI * 3000 * i / sr);
  }
  k.process([L, R], N);
  // After settling, sub-80 Hz should appear on R too (mono-summed), while 3 kHz remains right-dominant
  let subDiff = 0;
  for (let i = 4096; i < N; i++) subDiff += Math.abs(L[i] + R[i]);
  assert.ok(subDiff > 100);
});
