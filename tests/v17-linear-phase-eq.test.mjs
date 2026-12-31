/**
 * AetherMix Pro v1.7 Milestone 1 (V17-1) — Live AudioWorklet Linear-Phase Kaiser FIR EQ (#20)
 * Integrated with Automatic PDC (#89).
 *
 * Citations:
 *   - Oppenheim & Schafer (2009), "Discrete-Time Signal Processing", 3rd ed., §7.5 (Kaiser Window FIR)
 *   - Rabiner & Gold (1975), "Theory and Application of Digital Signal Processing" (Type-I Linear Phase)
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  designLinearPhaseEqKernel,
  LinearPhaseFirEqKernel,
} from "../src/dsp/linear-phase-eq-v17.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";
import { computeSessionPdcPlan, compensateParallelBuffers } from "../src/pdc.js";

function evalFirResponse(h, freqHz, sr) {
  const omega = (2 * Math.PI * freqHz) / sr;
  let re = 0;
  let im = 0;
  for (let n = 0; n < h.length; n++) {
    re += h[n] * Math.cos(omega * n);
    im -= h[n] * Math.sin(omega * n);
  }
  const mag = Math.hypot(re, im);
  const magDb = 20 * Math.log10(Math.max(1e-12, mag));
  return { re, im, mag, magDb };
}

test("v1.7 M1 (V17-1): designLinearPhaseEqKernel produces exact Type-I symmetric linear-phase FIR", () => {
  const sr = 48000;
  const hFlat = designLinearPhaseEqKernel({
    taps: 127,
    lowGainDb: 0,
    lowFreqHz: 150,
    midGainDb: 0,
    midFreqHz: 1000,
    midQ: 1.2,
    highGainDb: 0,
    highFreqHz: 6000,
  }, sr);

  assert.equal(hFlat.length, 127);
  // Exact Type-I symmetry: h[n] === h[N-1-n]
  for (let n = 0; n < hFlat.length; n++) {
    assert.ok(Math.abs(hFlat[n] - hFlat[hFlat.length - 1 - n]) < 1e-12, "FIR must be strictly symmetric");
  }
  // Flat 0 dB within +/- 0.05 dB
  for (const f of [60, 250, 1000, 4000, 12000]) {
    const r = evalFirResponse(hFlat, f, sr);
    assert.ok(Math.abs(r.magDb) < 0.05, `flat response at ${f} Hz: ${r.magDb.toFixed(4)} dB`);
  }

  // Shaped EQ: +6 dB low shelf, -6 dB mid bell at 1 kHz, +4 dB high shelf
  const hShaped = designLinearPhaseEqKernel({
    taps: 255,
    lowGainDb: 6,
    lowFreqHz: 180,
    midGainDb: -6,
    midFreqHz: 1000,
    midQ: 1.5,
    highGainDb: 4,
    highFreqHz: 6000,
  }, sr);

  const rLow = evalFirResponse(hShaped, 60, sr).magDb;
  const rMid = evalFirResponse(hShaped, 1000, sr).magDb;
  const rHigh = evalFirResponse(hShaped, 14000, sr).magDb;
  assert.ok(Math.abs(rLow - 6) < 0.8, `expected ~+6 dB at 60 Hz, got ${rLow.toFixed(2)} dB`);
  assert.ok(Math.abs(rMid - (-6)) < 0.8, `expected ~-6 dB at 1 kHz, got ${rMid.toFixed(2)} dB`);
  assert.ok(Math.abs(rHigh - 4) < 0.8, `expected ~+4 dB at 14 kHz, got ${rHigh.toFixed(2)} dB`);
});

test("v1.7 M1 (V17-1): linphaseeq is registered in DSP_INSERT_TYPES & reports exact PDC latency", () => {
  assert.ok(DSP_INSERT_TYPES.includes("linphaseeq"), "linphaseeq must be registered in DSP_INSERT_TYPES");
  const sr = 48000;
  const k = createKernel("linphaseeq", sr);
  assert.ok(k instanceof LinearPhaseFirEqKernel);
  assert.equal(k.latencySamples, 63, "default 127-tap FIR must report 63 samples group delay");

  k.setParams({ taps: 255 });
  assert.equal(k.latencySamples, 127, "255-tap FIR must report 127 samples group delay");

  k.setParams({ taps: 63 });
  assert.equal(k.latencySamples, 31, "63-tap FIR must report 31 samples group delay");
});

test("v1.7 M1 (V17-1): LinearPhaseFirEqKernel + Automatic PDC nulls parallel path to < -90 dB", () => {
  const sr = 48000;
  const N = 4096;
  const dryL = new Float32Array(N);
  const dryR = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const s = 0.4 * Math.sin((2 * Math.PI * 300 * n) / sr) + 0.3 * Math.sin((2 * Math.PI * 2400 * n) / sr);
    dryL[n] = s;
    dryR[n] = s * 0.8;
  }

  const k = createKernel("linphaseeq", sr);
  k.setParams({ taps: 127, lowGainDb: 0, midGainDb: 0, highGainDb: 0, mix: 1.0 });

  // Verify PDC plan picks up exact 63-sample latency
  const plan = computeSessionPdcPlan({
    sampleRate: sr,
    tracks: [
      { id: "tr-eq", name: "Linear Phase EQ", inserts: [{ type: "linphaseeq", bypass: false, processor: k }] },
      { id: "tr-dry", name: "Dry Parallel", inserts: [] },
    ],
    groups: [],
  });
  assert.equal(plan.tracks.get("tr-eq").insertLatencySamples, 63);
  assert.equal(plan.tracks.get("tr-dry").compensationSamples, 63);

  // Process wet path in 128-sample worklet quanta
  const wetL = new Float32Array(N);
  const wetR = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const len = Math.min(128, N - off);
    const oL = new Float32Array(len);
    const oR = new Float32Array(len);
    k.process(dryL.subarray(off, off + len), dryR.subarray(off, off + len), oL, oR, len);
    wetL.set(oL, off);
    wetR.set(oR, off);
  }

  // Compensate parallel dry path using PDC and measure null residual in steady state
  const aligned = compensateParallelBuffers([wetL, dryL], [k.latencySamples, 0]);
  let errSq = 0;
  let refSq = 0;
  for (let n = 512; n < N - 128; n++) {
    const d = aligned[0][n] - aligned[1][n];
    errSq += d * d;
    refSq += aligned[1][n] * aligned[1][n];
  }
  const nullDb = 10 * Math.log10(Math.max(1e-18, errSq / Math.max(1e-18, refSq)));
  assert.ok(nullDb < -90, `expected PDC-aligned linear-phase null < -90 dB, got ${nullDb.toFixed(2)} dB`);
});
