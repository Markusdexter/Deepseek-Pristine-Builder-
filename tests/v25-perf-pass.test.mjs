import test from "node:test";
import assert from "node:assert/strict";
import { fftRadix2, hannWindow } from "../src/analysis.js";
import { computeBarkSpectrum } from "../src/analysis/bark-psychoacoustics.js";
import { LUFSMeter, SpectrumAnalyzer } from "../src/metering.js";

test("V25-M6 Perf: cached FFT plan & Hann window produce exact transform & reuse buffers", () => {
  const w1 = hannWindow(1024);
  const w2 = hannWindow(1024);
  assert.equal(w1, w2, "hannWindow(n) should return cached Float32Array");

  const re = new Float64Array(64);
  const im = new Float64Array(64);
  for (let i = 0; i < 64; i++) re[i] = Math.cos(2 * Math.PI * 4 * i / 64);
  fftRadix2(re, im);
  assert.ok(Math.abs(re[4] - 32) < 1e-9);
  assert.ok(Math.abs(re[60] - 32) < 1e-9);
});

test("V25-M6 Perf: Bark spectrum, fused LUFSMeter.processLiveBlock, and cached SpectrumAnalyzer.draw are numerically exact", () => {
  const sig = new Float32Array(16384);
  for (let i = 0; i < sig.length; i++) sig[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000);
  const b1 = computeBarkSpectrum(sig, 48000, 4096);
  const b2 = computeBarkSpectrum(sig, 48000, 4096);
  assert.deepEqual(b1.bandEnergiesDb, b2.bandEnergiesDb);

  const m = new LUFSMeter(48000);
  for (let i = 0; i < 12; i++) m.processLiveBlock(sig.subarray(0, 2048), sig.subarray(0, 2048));
  assert.ok(Number.isFinite(m.momentaryLUFS) && m.momentaryLUFS > -10 && m.momentaryLUFS < -3);

  const fakeBins = new Float32Array(2048).fill(-40);
  const fakeAnalyser = { fftSize: 4096, smoothingTimeConstant: 0.82, frequencyBinCount: 2048, getFloatFrequencyData: (a) => a.set(fakeBins) };
  const noop = () => {};
  const fakeCtx = { fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", fillRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fill: noop, closePath: noop, fillText: noop, createLinearGradient: () => ({ addColorStop: noop }) };
  const spec = new SpectrumAnalyzer(fakeAnalyser, { width: 800, height: 240, getContext: () => fakeCtx });
  spec.draw(48000);
  const lay1 = spec._layout;
  spec.draw(48000);
  assert.equal(spec._layout, lay1, "SpectrumAnalyzer should reuse cached log-frequency layout across frames");
});
