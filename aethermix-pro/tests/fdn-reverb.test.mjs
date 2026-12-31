import test from "node:test";
import assert from "node:assert/strict";
import { hadamard8, FdnReverbKernel, synthesizeFdnImpulseResponse, FDN_DEFAULTS } from "../src/dsp/fdn-reverb.js";

test("FDN Hadamard 8x8 matrix is strictly orthogonal (energy-preserving)", () => {
  const v = new Float64Array([1, -0.5, 0.25, 0.75, -1.25, 0.5, -0.25, 0.125]);
  const eIn = v.reduce((s, x) => s + x * x, 0);
  const out = new Float64Array(v);
  hadamard8(out);
  const eOut = out.reduce((s, x) => s + x * x, 0);
  assert.ok(Math.abs(eOut - eIn) < 1e-12, `Hadamard energy mismatch: ${eOut} vs ${eIn}`);
  // Self-inverse: H(H(v)) == v
  hadamard8(out);
  for (let i = 0; i < 8; i++) {
    assert.ok(Math.abs(out[i] - v[i]) < 1e-12, `H^2 != I at index ${i}`);
  }
});

test("FDN reverb respects >= 20 ms default pre-delay and decays monotonically", () => {
  assert.ok(FDN_DEFAULTS.predelayMs >= 20, "default predelay must be >= 20 ms (Rule 5.2)");
  const sr = 48000;
  const ir = synthesizeFdnImpulseResponse(sr, { predelayMs: 25, decaySec: 1.5, durationSec: 2.0, diffusion: 70 });
  const preSamples = Math.floor(0.024 * sr);
  let preEnergy = 0;
  for (let i = 0; i < preSamples; i++) preEnergy += ir.left[i] * ir.left[i] + ir.right[i] * ir.right[i];
  assert.equal(preEnergy, 0, "wet IR must have zero energy before pre-delay");

  // Early tail (0.1-0.3 s) must be significantly louder than late tail (1.5-1.7 s)
  const rmsWindow = (arr, s0, s1) => {
    let s = 0;
    for (let i = s0; i < s1; i++) s += arr[i] * arr[i];
    return 10 * Math.log10(s / (s1 - s0) + 1e-24);
  };
  const earlyDb = rmsWindow(ir.left, Math.round(0.1 * sr), Math.round(0.3 * sr));
  const lateDb = rmsWindow(ir.left, Math.round(1.5 * sr), Math.round(1.7 * sr));
  assert.ok(earlyDb - lateDb >= 25, `expected >= 25 dB decay over 1.4 s for RT60=1.5 s, got ${(earlyDb - lateDb).toFixed(2)} dB`);
});

test("FDN stereo output is decorrelated (Algo #58)", () => {
  const sr = 48000;
  const ir = synthesizeFdnImpulseResponse(sr, { predelayMs: 20, decaySec: 1.2, durationSec: 1.0, diffusion: 75 });
  let dot = 0, l2 = 0, r2 = 0;
  const start = Math.round(0.05 * sr);
  for (let i = start; i < ir.length; i++) {
    dot += ir.left[i] * ir.right[i];
    l2 += ir.left[i] * ir.left[i];
    r2 += ir.right[i] * ir.right[i];
  }
  const corr = dot / Math.sqrt(l2 * r2 + 1e-24);
  assert.ok(Math.abs(corr) < 0.35, `expected decorrelated stereo reverb tail (|corr| < 0.35), got ${corr.toFixed(3)}`);
});

test("FDN bypass is sample-identical (Algo #100 null test)", () => {
  const sr = 48000;
  const fdn = new FdnReverbKernel(sr);
  fdn.setParams({ bypass: true });
  fdn.snapSmoothing();
  const n = 256;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = Math.sin(0.1 * i);
    R[i] = Math.cos(0.13 * i);
  }
  const L0 = L.slice(), R0 = R.slice();
  fdn.process([L, R], n);
  for (let i = 0; i < n; i++) {
    assert.equal(L[i], L0[i], `bypass L mismatch at ${i}`);
    assert.equal(R[i], R0[i], `bypass R mismatch at ${i}`);
  }
});
