/**
 * AetherMix Pro v1.6 — Milestone 1: LR4 All-Pass Phase Compensation (#57)
 * in the Live 3-Band Multiband Sidechain Path.
 *
 * Citations:
 *   - Linkwitz, S. H. (1976). "Active Crossover Networks for Noncoincident Drivers", JAES 24(1).
 *   - Robjohns, H. — 3-band LR4 parallel phase alignment via cascaded 2nd-order Butterworth all-pass.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MultibandSidechainKernel } from "../src/dsp/multiband-sidechain.js";
import { MultibandSidechainProcessor, createKernel } from "../src/dsp/processors.js";

function measureMagnitudeDb(kernel, freqHz, sr = 48000) {
  kernel.reset();
  const n = Math.max(4096, Math.round(sr * 0.25));
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const amp = 0.25;
  for (let i = 0; i < n; i++) {
    const s = amp * Math.sin((2 * Math.PI * freqHz * i) / sr);
    L[i] = s;
    R[i] = s;
  }
  kernel.process([L, R], n);
  // Measure steady-state RMS over second half
  let sumSq = 0;
  const start = n >> 1;
  for (let i = start; i < n; i++) sumSq += L[i] * L[i];
  const rmsOut = Math.sqrt(sumSq / (n - start));
  const rmsIn = amp / Math.SQRT2;
  return 20 * Math.log10(Math.max(1e-12, rmsOut / rmsIn));
}

test("v1.6 M1 (#57): 3-band LR4 parallel mix=0.5 with phaseComp=true sums flat within +-0.15 dB", () => {
  const sr = 48000;
  const k = new MultibandSidechainKernel(sr);
  // Zero compression (threshold 0 dB, ratio 1) + 50% parallel wet/dry mix
  k.setParams({
    bypass: false,
    lowCrossoverHz: 150,
    highCrossoverHz: 3000,
    mix: 0.5,
    phaseComp: true,
    bands: [
      { thresholdDb: 0, ratio: 1, bypass: true },
      { thresholdDb: 0, ratio: 1, bypass: true },
      { thresholdDb: 0, ratio: 1, bypass: true },
    ],
  });

  const freqs = [50, 100, 150, 300, 800, 1500, 3000, 6000, 12000];
  for (const f of freqs) {
    const db = measureMagnitudeDb(k, f, sr);
    assert.ok(
      Math.abs(db) <= 0.15,
      `Expected flat parallel sum at ${f} Hz with phaseComp=true, got ${db.toFixed(3)} dB`
    );
  }
});

test("v1.6 M1 (#57): uncompensated parallel mix=0.5 (phaseComp=false) exhibits crossover comb notch", () => {
  const sr = 48000;
  const k = new MultibandSidechainKernel(sr);
  k.setParams({
    bypass: false,
    lowCrossoverHz: 150,
    highCrossoverHz: 3000,
    mix: 0.5,
    phaseComp: false,
    bands: [
      { thresholdDb: 0, ratio: 1, bypass: true },
      { thresholdDb: 0, ratio: 1, bypass: true },
      { thresholdDb: 0, ratio: 1, bypass: true },
    ],
  });

  // At 150 Hz and 3000 Hz, LR4 3-band sum is ~180 deg out of phase with uncompensated dry -> deep notch
  const notchLow = measureMagnitudeDb(k, 150, sr);
  const notchHigh = measureMagnitudeDb(k, 3000, sr);
  assert.ok(
    notchLow < -6 || notchHigh < -6,
    `Expected deep cancellation notch without phaseComp, got 150Hz=${notchLow.toFixed(2)} dB, 3kHz=${notchHigh.toFixed(2)} dB`
  );
});

test("v1.6 M1 (#57): MultibandSidechainProcessor exposes mix & phaseComp and passes bypass null-test", () => {
  const sr = 48000;
  const proc = createKernel("mbsidechain", sr);
  assert.ok(proc instanceof MultibandSidechainProcessor);

  proc.setParams({ mix: 0.5, phaseComp: true, lowThreshDb: -24, ratio: 4 });
  const params = proc.getParams();
  assert.equal(params.mix, 0.5);
  assert.equal(params.phaseComp, true);

  // Active parallel processing produces finite output
  const L = new Float32Array(512);
  const R = new Float32Array(512);
  for (let i = 0; i < 512; i++) {
    L[i] = 0.6 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    R[i] = 0.6 * Math.cos((2 * Math.PI * 1000 * i) / sr);
  }
  proc.process([L, R], 512);
  for (let i = 0; i < 512; i++) {
    assert.ok(Number.isFinite(L[i]) && Number.isFinite(R[i]));
  }

  // Bypass null-test (#100)
  proc.setBypass(true);
  proc.snapBypass();
  const bL = new Float32Array(128), bR = new Float32Array(128);
  for (let i = 0; i < 128; i++) { bL[i] = Math.sin(0.2 * i); bR[i] = Math.cos(0.3 * i); }
  const bL0 = bL.slice(), bR0 = bR.slice();
  proc.process([bL, bR], 128);
  for (let i = 0; i < 128; i++) {
    assert.equal(bL[i], bL0[i]);
    assert.equal(bR[i], bR0[i]);
  }
});
