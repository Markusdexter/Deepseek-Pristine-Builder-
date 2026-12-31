import test from "node:test";
import assert from "node:assert/strict";
import { tanhF1, tanhF2, adaa2Tanh, Adaa2Saturator, measureSaturationCrossoverSweep } from "../src/pristine-dsp.js";

test("ADAA2 antiderivatives: numerical derivative of tanhF2 equals tanhF1 and tanhF1' equals tanh", () => {
  const h = 1e-6;
  const xs = [-5, -2.5, -1.0, -0.4, -0.1, 0, 0.1, 0.4, 1.0, 2.5, 5];
  for (const x of xs) {
    const dF1 = (tanhF1(x + h) - tanhF1(x - h)) / (2 * h);
    assert.ok(Math.abs(dF1 - Math.tanh(x)) < 1e-7, `F1'(${x}) mismatch: ${dF1} vs ${Math.tanh(x)}`);
    const dF2 = (tanhF2(x + h) - tanhF2(x - h)) / (2 * h);
    assert.ok(Math.abs(dF2 - tanhF1(x)) < 1e-6, `F2'(${x}) mismatch: ${dF2} vs ${tanhF1(x)}`);
  }
  assert.equal(tanhF2(0), 0, "F2(0) must be 0");
  assert.ok(Math.abs(tanhF2(-1.5) + tanhF2(1.5)) < 1e-12, "F2 must be odd");
});

test("ADAA2 saturator: finite output with ill-conditioned identical/near-identical samples and zero DC on silence", () => {
  const x = new Float32Array(256);
  // Flat DC step, near-equal ramp, silence
  for (let i = 0; i < 64; i++) x[i] = 0;
  for (let i = 64; i < 128; i++) x[i] = 0.5;
  for (let i = 128; i < 192; i++) x[i] = 0.5 + (i - 128) * 1e-7;
  for (let i = 192; i < 256; i++) x[i] = -0.8;
  const y = adaa2Tanh(x, 4);
  for (let i = 0; i < y.length; i++) {
    assert.ok(Number.isFinite(y[i]), `non-finite ADAA2 sample at ${i}: ${y[i]}`);
  }
  assert.equal(y[32], 0, "silence must stay 0");
  // Steady DC 0.5 at drive 4 -> tanh(2)
  assert.ok(Math.abs(y[100] - Math.tanh(2)) < 1e-4, `steady DC mismatch: ${y[100]} vs ${Math.tanh(2)}`);
});

test("Adaa2Saturator stateful block processing matches single-pass adaa2Tanh", () => {
  const sr = 48000;
  const n = 1024;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.7 * Math.sin((2 * Math.PI * 1200 * i) / sr);
  const full = adaa2Tanh(sig, 3.5);
  const sat = new Adaa2Saturator(3.5);
  const chunked = new Float32Array(n);
  for (let off = 0; off < n; off += 128) {
    const out = sat.processBlock(sig.subarray(off, off + 128));
    chunked.set(out, off);
  }
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(full[i] - chunked[i]));
  assert.ok(maxErr < 1e-6, `block-vs-full mismatch: ${maxErr}`);
});

test("ADAA2 drive compensation restores unity small-signal gain (Algo #38)", () => {
  const sr = 48000;
  const n = 2048;
  const amp = 0.005; // small signal
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = amp * Math.sin((2 * Math.PI * 440 * i) / sr);
  const out = adaa2Tanh(sig, 6, { compensateDrive: true });
  let peakIn = 0, peakOut = 0;
  for (let i = 100; i < n; i++) {
    peakIn = Math.max(peakIn, Math.abs(sig[i]));
    peakOut = Math.max(peakOut, Math.abs(out[i]));
  }
  const ratioDb = 20 * Math.log10(peakOut / peakIn);
  assert.ok(Math.abs(ratioDb) < 0.2, `expected unity small-signal gain with drive compensation, got ${ratioDb.toFixed(3)} dB`);
});

test("ADAA2 vs ADAA1 vs trivial sweep returns structured crossover report", () => {
  const report = measureSaturationCrossoverSweep({ sampleRate: 48000, freqHz: 5000, drive: 4 });
  assert.ok(report.sweep.length >= 6);
  assert.ok(typeof report.crossoverSummary === "string" && report.crossoverSummary.includes("dBFS"));
});
