import test from "node:test";
import assert from "node:assert/strict";
import {
  ChebyshevShaperKernel,
  HilbertWidenerKernel,
  chebyshevT,
} from "../src/dsp/cheby-hilbert-v19.js";
import { createKernel, DSP_INSERT_TYPES } from "../src/dsp/processors.js";

function dftMagAt(samples, sr, targetHz) {
  let re = 0, im = 0;
  const N = samples.length;
  for (let i = 0; i < N; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    const ph = (2 * Math.PI * targetHz * i) / sr;
    re += samples[i] * w * Math.cos(ph);
    im -= samples[i] * w * Math.sin(ph);
  }
  return Math.hypot(re, im) / (N * 0.25);
}

test("V19-5: Chebyshev polynomials T1..T5 match exact analytic values and ChebyshevShaperKernel injects selective 2nd & 3rd harmonics with DC removal", () => {
  assert.ok(Math.abs(chebyshevT(2, 0.5) - (2 * 0.25 - 1)) < 1e-12);
  assert.ok(Math.abs(chebyshevT(3, 0.5) - (4 * 0.125 - 1.5)) < 1e-12);
  assert.ok(Math.abs(chebyshevT(4, 0.5) - (8 * 0.0625 - 8 * 0.25 + 1)) < 1e-12);

  const sr = 48000, N = 8192, f0 = 500;
  // Pure 2nd-harmonic preset (h2=0.5, h3=0)
  const k2 = new ChebyshevShaperKernel(sr);
  k2.setParams({ drive: 1.0, h2: 0.5, h3: 0.0, h4: 0.0, h5: 0.0, mix: 1.0, bypass: false });
  const buf2L = new Float32Array(N);
  const buf2R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.5 * Math.sin(2 * Math.PI * f0 * i / sr);
    buf2L[i] = s; buf2R[i] = s;
  }
  k2.process([buf2L, buf2R], N);
  const tail2 = buf2L.subarray(2048);
  const m1 = dftMagAt(tail2, sr, f0);
  const m2 = dftMagAt(tail2, sr, f0 * 2);
  const m3 = dftMagAt(tail2, sr, f0 * 3);
  assert.ok(m2 > m1 * 0.15, "expected strong 2nd harmonic");
  assert.ok(m2 > m3 * 10, "2nd harmonic should dominate 3rd harmonic when h3=0");
  // DC blocker keeps mean near 0
  let mean = 0;
  for (let i = 0; i < tail2.length; i++) mean += tail2[i];
  mean /= tail2.length;
  assert.ok(Math.abs(mean) < 1e-3, "DC offset should be blocked, got " + mean);
});

test("V19-5: HilbertWidenerKernel widens mono input into decorrelated stereo while keeping L+R mono sum invariant (zero comb-filtering)", () => {
  const sr = 48000, N = 8192, f0 = 1000;
  const kWide = new HilbertWidenerKernel(sr);
  kWide.setParams({ width: 0.7, sideGain: 1.0, monoFreqHz: 100, mix: 1.0, bypass: false });

  const kRef = new HilbertWidenerKernel(sr);
  kRef.setParams({ width: 0.0, sideGain: 1.0, monoFreqHz: 100, mix: 1.0, bypass: false });

  const L = new Float32Array(N), R = new Float32Array(N);
  const refL = new Float32Array(N), refR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = 0.4 * Math.sin(2 * Math.PI * f0 * i / sr) + 0.2 * Math.sin(2 * Math.PI * 2500 * i / sr);
    L[i] = s; R[i] = s;
    refL[i] = s; refR[i] = s;
  }
  kWide.process([L, R], N);
  kRef.process([refL, refR], N);

  // Measure stereo side energy generated from mono input
  let sideEnergy = 0, midEnergy = 0, monoDiffMax = 0;
  for (let i = 1024; i < N; i++) {
    const side = 0.5 * (L[i] - R[i]);
    const mid = 0.5 * (L[i] + R[i]);
    const refMid = 0.5 * (refL[i] + refR[i]);
    sideEnergy += side * side;
    midEnergy += mid * mid;
    monoDiffMax = Math.max(monoDiffMax, Math.abs(mid - refMid));
  }
  assert.ok(Math.sqrt(sideEnergy / midEnergy) > 0.5, "expected significant Hilbert side energy");
  assert.ok(monoDiffMax < 1e-6, "mono sum L+R must be strictly invariant to Hilbert width, max diff=" + monoDiffMax);
});

test("V19-5: chebyshaper and hilbertwide are registered in DSP_INSERT_TYPES and createKernel", () => {
  assert.ok(DSP_INSERT_TYPES.includes("chebyshaper"));
  assert.ok(DSP_INSERT_TYPES.includes("hilbertwide"));
  const k1 = createKernel("chebyshaper", 48000);
  const k2 = createKernel("hilbertwide", 48000);
  assert.ok(k1 && k1.meter && typeof k1.process === "function");
  assert.ok(k2 && k2.meter && typeof k2.process === "function");
});
