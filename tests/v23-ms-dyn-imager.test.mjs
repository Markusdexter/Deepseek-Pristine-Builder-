import test from "node:test";
import assert from "node:assert/strict";
import {
  MidSideDynImagerKernel,
  computeGoniometerPoints,
} from "../src/dsp/ms-dyn-imager-v23.js";

test("V23-1: MidSideDynImagerKernel narrows low band, widens high band & dynamically tames loud side peaks", () => {
  const sr = 48000, N = 8192;
  const k = new MidSideDynImagerKernel(sr);
  k.setParams({
    lowXoverHz: 200,
    highXoverHz: 2500,
    lowWidth: 0.0,     // mono sub/low
    midWidth: 1.0,
    highWidth: 1.6,    // widen highs
    sideDynThresholdDb: -24,
    sideDynRatio: 4.0,
    sideDynMaxCutDb: 9.0,
    bypass: false,
  });

  // Pure low-end side signal (80 Hz out-of-phase) should collapse near mono when lowWidth=0
  const lowL = new Float32Array(N), lowR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.25 * Math.sin(2 * Math.PI * 80 * i / sr);
    lowL[i] = s; lowR[i] = -s;
  }
  for (let i = 0; i < N; i += 128) {
    const n = Math.min(128, N - i);
    k.process([lowL.subarray(i, i + n), lowR.subarray(i, i + n)], n);
  }
  let sideE = 0;
  for (let i = 2048; i < N; i++) { const s = 0.5 * (lowL[i] - lowR[i]); sideE += s * s; }
  const sideRms = Math.sqrt(sideE / (N - 2048));
  assert.ok(sideRms < 0.03, "Low-band side should be strongly narrowed, got RMS=" + sideRms.toFixed(4));

  // Loud high-end side signal should trigger dynamic side gain reduction
  k.reset();
  const hiL = new Float32Array(N), hiR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.45 * Math.sin(2 * Math.PI * 5000 * i / sr);
    hiL[i] = s; hiR[i] = -s;
  }
  for (let i = 0; i < N; i += 128) {
    const n = Math.min(128, N - i);
    k.process([hiL.subarray(i, i + n), hiR.subarray(i, i + n)], n);
  }
  assert.ok(k.meter.grDb < -1.0, "Dynamic side EQ should engage GR on loud side content, got " + k.meter.grDb);
});

test("V23-1: computeGoniometerPoints returns Lissajous coordinates & accurate stereo correlation", () => {
  const N = 2048;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    L[i] = 0.4 * Math.sin(i * 0.1);
    R[i] = L[i]; // pure mono -> x=0, r=+1
  }
  const g = computeGoniometerPoints(L, R, 256);
  assert.equal(g.points.length, 256);
  assert.ok(g.correlation > 0.99, "Mono correlation should be ~+1, got " + g.correlation);
  assert.ok(g.points.every((p) => Math.abs(p.x) < 1e-6), "Mono Lissajous x should be 0");
});
