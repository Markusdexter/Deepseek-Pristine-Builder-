/**
 * AetherMix Pro v1.8 Milestone 7 (V18-7) — Live AudioWorklet Sub-Harmonic Bass &
 * Psychoacoustic Low-End Enhancer (`subsynth`) Tests.
 * Citations: Larsen & Aarts (2004), "Audio Bandwidth Extension: Application of Psychoacoustics,
 *            Signal Processing and Loudspeaker Design", Wiley (Missing Fundamental & Sub-Octave Synthesis).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { SubHarmonicEnhancerKernel } from "../src/dsp/sub-enhancer-v18.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

function binAmp(sig, sr, freqHz) {
  const N = Math.min(8192, sig.length);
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

test("v1.8 M7 (V18-7): subsynth synthesizes mono-safe -1 octave sub-harmonic (50 Hz) and upper bass harmonic (200 Hz) from 100 Hz input", () => {
  assert.ok(DSP_INSERT_TYPES.includes("subsynth"), "subsynth must be registered in DSP_INSERT_TYPES");
  const sr = 48000;
  const k = createKernel("subsynth", sr);
  assert.ok(k instanceof SubHarmonicEnhancerKernel);
  k.setParams({ centerHz: 100, subAmount: 0.6, upperHarmAmount: 0.5, monoSub: true, mix: 1.0 });

  // Pure 100 Hz tone
  const N = 16384;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const s = 0.4 * Math.sin((2 * Math.PI * 100 * n) / sr);
    L[n] = s; R[n] = s;
  }

  for (let off = 0; off < N; off += 128) {
    k.process([L.subarray(off, off + 128), R.subarray(off, off + 128)], 128);
  }

  const a50 = binAmp(L, sr, 50);   // synthesized -1 octave sub-harmonic
  const a100 = binAmp(L, sr, 100); // original fundamental
  const a200 = binAmp(L, sr, 200); // psychoacoustic 2nd harmonic (small-speaker translation)

  assert.ok(a50 / a100 > 0.05, `expected significant 50 Hz sub-octave (>5% of 100 Hz), got ${((a50 / a100) * 100).toFixed(1)}%`);
  assert.ok(a200 / a100 > 0.04, `expected psychoacoustic 200 Hz harmonic (>4% of 100 Hz), got ${((a200 / a100) * 100).toFixed(1)}%`);
});
