/**
 * AetherMix Pro v1.8 Milestone 6 (V18-6) — Analog Console / Transformer Saturation & Crosstalk
 * AudioWorklet Kernel (`consolebus`) Tests.
 * Citations: Chow (2019), "Real-Time Physical Modelling for Analog Tape Machines", DAFx-19;
 *            Yeh, Abel & Smith (2010), "Automated Physical Modeling of Nonlinear Audio Circuits".
 */

import test from "node:test";
import assert from "node:assert/strict";
import { ConsoleBusKernel, CONSOLE_MODELS } from "../src/dsp/console-bus-v18.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

function harmonicAmp(sig, sr, freqHz) {
  const N = Math.min(4096, sig.length);
  const start = sig.length - N;
  let re = 0, im = 0;
  const w = (2 * Math.PI * freqHz) / sr;
  for (let n = 0; n < N; n++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
    re += sig[start + n] * win * Math.cos(w * n);
    im -= sig[start + n] * win * Math.sin(w * n);
  }
  return Math.hypot(re, im) / N;
}

test("v1.8 M6 (V18-6): consolebus is registered & generates asymmetric 2nd/3rd harmonics + analog crosstalk", () => {
  assert.ok(DSP_INSERT_TYPES.includes("consolebus"), "consolebus must be registered in DSP_INSERT_TYPES");
  assert.ok(CONSOLE_MODELS.neve && CONSOLE_MODELS.ssl && CONSOLE_MODELS.api && CONSOLE_MODELS.tube);

  const sr = 48000;
  const k = createKernel("consolebus", sr);
  assert.ok(k instanceof ConsoleBusKernel);
  k.setParams({ model: "neve", driveDb: 12, asymmetry: 0.4, crosstalkDb: -36, mix: 1.0 });

  // Hard-panned Left 500 Hz sine
  const N = 8192;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let n = 0; n < N; n++) L[n] = 0.5 * Math.sin((2 * Math.PI * 500 * n) / sr);
  for (let off = 0; off < N; off += 128) {
    k.process([L.subarray(off, off + 128), R.subarray(off, off + 128)], 128);
  }

  // Must generate both 2nd harmonic (1000 Hz, from asymmetry) and 3rd harmonic (1500 Hz, from transformer tanh)
  const h1 = harmonicAmp(L, sr, 500);
  const h2 = harmonicAmp(L, sr, 1000);
  const h3 = harmonicAmp(L, sr, 1500);
  assert.ok(h2 / h1 > 0.01, `expected audible 2nd harmonic (>1%), got ${((h2 / h1) * 100).toFixed(2)}%`);
  assert.ok(h3 / h1 > 0.01, `expected audible 3rd harmonic (>1%), got ${((h3 / h1) * 100).toFixed(2)}%`);

  // Crosstalk into silent R channel (~ -36 dB -> ~1.5% of L)
  const rLeak = harmonicAmp(R, sr, 500);
  const xtalkDb = 20 * Math.log10(rLeak / Math.max(1e-12, h1));
  assert.ok(xtalkDb > -44 && xtalkDb < -30, `expected crosstalk near -36 dB, got ${xtalkDb.toFixed(1)} dB`);
});
