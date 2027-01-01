/**
 * AetherMix Pro v1.8 Milestone 9 (V18-9) — Stereo Field & Mid/Side Mastering Processor (stereofield) Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { StereoFieldKernel } from "../src/dsp/stereo-field-v18.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

test("v1.8 M9 (V18-9): StereoFieldKernel mono-bass maker collapses sub-bass to mono while preserving high-frequency width", () => {
  const sr = 48000;
  const k = new StereoFieldKernel(sr);
  k.setParams({ monoFreqHz: 150, width: 1.0, lowWidth: 0.0, sideTiltDb: 0, balance: 0, monitorMode: 0 });

  // Pure stereo-opposite 60 Hz sine (should collapse toward mono -> energy cancels in Side)
  const N = 4096;
  const L1 = new Float32Array(N), R1 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.5 * Math.sin((2 * Math.PI * 60 * i) / sr);
    L1[i] = s; R1[i] = -s;
  }
  const oL1 = new Float32Array(N), oR1 = new Float32Array(N);
  k.process(L1, R1, oL1, oR1, N);

  let sideE1 = 0, inSideE1 = 0;
  for (let i = 1024; i < N; i++) {
    sideE1 += Math.pow(0.5 * (oL1[i] - oR1[i]), 2);
    inSideE1 += Math.pow(0.5 * (L1[i] - R1[i]), 2);
  }
  const subSideAttenDb = 10 * Math.log10((sideE1 + 1e-12) / (inSideE1 + 1e-12));
  assert.ok(subSideAttenDb < -12, `expected >= 12 dB Side attenuation at 60 Hz, got ${subSideAttenDb.toFixed(1)} dB`);

  // Pure stereo-opposite 2 kHz sine (should pass through untouched)
  k.reset();
  const L2 = new Float32Array(N), R2 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.5 * Math.sin((2 * Math.PI * 2000 * i) / sr);
    L2[i] = s; R2[i] = -s;
  }
  const oL2 = new Float32Array(N), oR2 = new Float32Array(N);
  k.process(L2, R2, oL2, oR2, N);
  let sideE2 = 0, inSideE2 = 0;
  for (let i = 1024; i < N; i++) {
    sideE2 += Math.pow(0.5 * (oL2[i] - oR2[i]), 2);
    inSideE2 += Math.pow(0.5 * (L2[i] - R2[i]), 2);
  }
  const hiDiffDb = Math.abs(10 * Math.log10((sideE2 + 1e-12) / (inSideE2 + 1e-12)));
  assert.ok(hiDiffDb < 1.0, `expected 2 kHz width preserved within 1 dB, got ${hiDiffDb.toFixed(2)} dB`);

  assert.ok(DSP_INSERT_TYPES.includes("stereofield"), "stereofield must be registered in DSP_INSERT_TYPES");
  assert.ok(createKernel("stereofield", sr) instanceof StereoFieldKernel);
});
