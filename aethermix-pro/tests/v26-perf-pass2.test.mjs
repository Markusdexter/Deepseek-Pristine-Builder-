import test from "node:test";
import assert from "node:assert/strict";
import { computeBarkSpectrum } from "../src/analysis/bark-psychoacoustics.js";
import { drawWaveform } from "../src/metering.js";

test("V26-M6 Perf2: Real-FFT Bark spectrum matches exact analytic reference checksum (< 1e-5 dB)", () => {
  const sig = new Float32Array(72000);
  for (let i = 0; i < sig.length; i++) {
    sig[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000) + 0.2 * Math.sin(2 * Math.PI * 3000 * i / 48000);
  }
  const b = computeBarkSpectrum(sig, 48000, 4096);
  const check = (b.bandEnergiesDb[5] + b.spreadEnergiesDb[10]) * 40;
  // Exact baseline checksum from full complex N-point FFT was -4306.430851
  assert.ok(Math.abs(check - (-4306.430851)) < 1e-4, `RFFT Bark drift: ${check}`);
});

test("V26-M6 Perf2: drawWaveform cached peak mipmap renders identical rectangles across repeated redraws", () => {
  const big = new Float32Array(48000);
  for (let i = 0; i < big.length; i++) big[i] = Math.sin(i * 0.05) * 0.7;
  const buf = { length: big.length, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => big };
  const rects = [];
  const noop = () => {};
  const ctx = {
    fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textAlign: "",
    fillRect: (x, y, w, h) => rects.push([x, y, w, h]),
    beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fillText: noop
  };
  const canvas = { width: 100, height: 80, getContext: () => ctx };
  drawWaveform(canvas, buf, 0.25);
  const r1 = rects.slice();
  rects.length = 0;
  drawWaveform(canvas, buf, 0.5);
  assert.deepEqual(rects, r1, "Cached waveform peaks must produce bit-identical fillRect bars");
});
