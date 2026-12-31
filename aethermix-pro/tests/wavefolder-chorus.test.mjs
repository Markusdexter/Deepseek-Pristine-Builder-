import test from "node:test";
import assert from "node:assert/strict";
import {
  wavefoldSinF1,
  wavefoldSinAdaa1,
  wavefoldTriangle,
  WavefolderKernel,
  ChorusFlangerKernel,
} from "../src/dsp/modulation-wavefolder.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";
import { fftRadix2, hannWindow } from "../src/analysis.js";

function measureAliasDb(sig, sr, f0) {
  const N = 4096;
  const start = Math.max(0, sig.length - N);
  const win = hannWindow(N);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0; i < N; i++) re[i] = sig[start + i] * win[i];
  fftRadix2(re, im);
  const binHz = sr / N;
  const nyq = sr * 0.5;
  let fund = 0, alias = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = k * binHz;
    const p = re[k] * re[k] + im[k] * im[k];
    if (Math.abs(f - f0) < 250) { fund += p; continue; }
    if (f < 400 || f > nyq - 250) continue;
    let isHarm = false;
    for (let h = 2; h * f0 < nyq - 250; h++) {
      if (Math.abs(f - h * f0) < 250) { isHarm = true; break; }
    }
    if (!isHarm) alias += p;
  }
  return 10 * Math.log10((alias + 1e-24) / (fund + 1e-24));
}

test("Algo #33: wavefoldSinF1 derivative equals sin(pi*x) and ADAA1 reduces aliasing >= 10 dB vs trivial", () => {
  const h = 1e-6;
  for (const x of [-2.3, -0.7, 0, 0.4, 1.8]) {
    const d = (wavefoldSinF1(x + h) - wavefoldSinF1(x - h)) / (2 * h);
    assert.ok(Math.abs(d - Math.sin(Math.PI * x)) < 1e-6, `F1'(${x}) mismatch`);
  }
  const sr = 48000, n = 4096, f0 = 4500, drive = 3.5;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * f0 * i) / sr);
  const trivial = new Float32Array(n);
  for (let i = 0; i < n; i++) trivial[i] = Math.sin(Math.PI * x[i] * drive);
  const adaa = wavefoldSinAdaa1(x, drive);

  const asrTriv = measureAliasDb(trivial, sr, f0);
  const asrAdaa = measureAliasDb(adaa, sr, f0);
  assert.ok(asrTriv - asrAdaa >= 10, `expected ADAA1 wavefolder >= 10 dB less aliasing (triv=${asrTriv.toFixed(1)}, adaa=${asrAdaa.toFixed(1)})`);
});

test("Algo #33: triangle wavefolder folds peaks cleanly within [-1, 1] and WavefolderKernel bypass is sample-identical", () => {
  for (const v of [-3.2, -1.5, -0.5, 0, 0.5, 1.5, 2.7]) {
    const y = wavefoldTriangle(v);
    assert.ok(y >= -1 - 1e-9 && y <= 1 + 1e-9, `triFold(${v}) out of [-1,1]: ${y}`);
  }
  const wf = new WavefolderKernel(48000);
  wf.setParams({ bypass: true, drive: 4 });
  const L = new Float32Array(128), R = new Float32Array(128);
  for (let i = 0; i < 128; i++) { L[i] = Math.sin(0.1 * i); R[i] = Math.cos(0.1 * i); }
  const L0 = L.slice(), R0 = R.slice();
  wf.process([L, R], 128);
  for (let i = 0; i < 128; i++) { assert.equal(L[i], L0[i]); assert.equal(R[i], R0[i]); }
});

test("Algo #43: ChorusFlangerKernel modulates delay with cubic Hermite interpolation, stereo spread & stability", () => {
  const sr = 48000;
  const n = 4096;
  // Flanger mode with high feedback (0.85) must remain strictly bounded and create stereo difference
  const cf = new ChorusFlangerKernel(sr);
  cf.setParams({ bypass: false, mode: "flanger", baseDelayMs: 3.0, depthMs: 2.0, rateHz: 1.5, feedback: 0.85, mix: 0.5 });
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = 0.25 * Math.sin((2 * Math.PI * 600 * i) / sr);
    L[i] = s; R[i] = s;
  }
  cf.process([L, R], n);
  let maxAbs = 0, diffSq = 0;
  for (let i = 512; i < n; i++) {
    assert.ok(Number.isFinite(L[i]) && Number.isFinite(R[i]));
    maxAbs = Math.max(maxAbs, Math.abs(L[i]), Math.abs(R[i]));
    diffSq += (L[i] - R[i]) * (L[i] - R[i]);
  }
  assert.ok(maxAbs < 3.0, `flanger feedback unstable: peak=${maxAbs}`);
  assert.ok(diffSq > 0.01, "quadrature stereo LFO must produce L/R decorrelation");
});

test("Algo #33 & #43: wavefolder and chorus are registered as live DSP insert kernels", () => {
  assert.ok(DSP_INSERT_TYPES.includes("wavefolder"));
  assert.ok(DSP_INSERT_TYPES.includes("chorus"));
  const w = createKernel("wavefolder", 48000);
  const c = createKernel("chorus", 48000);
  assert.equal(typeof w.process, "function");
  assert.equal(typeof c.process, "function");
});
