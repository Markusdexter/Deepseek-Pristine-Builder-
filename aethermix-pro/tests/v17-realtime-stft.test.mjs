/**
 * AetherMix Pro v1.7 Milestone 2 (V17-2) — Real-Time Ring-Buffered STFT Spectral Ducking (#91)
 * & Dynamic Resonance Suppression (#93) in AudioWorklet.
 *
 * Citations:
 *   - Allen & Rabiner (1977), "A Unified Approach to Short-Time Fourier Analysis and Synthesis",
 *     Proc. IEEE 65(11), pp. 1558-1564 (75% Hann WOLA/COLA identity)
 *   - Smith (2011), "Spectral Audio Signal Processing", CCRMA Stanford
 */

import test from "node:test";
import assert from "node:assert/strict";
import { RealtimeSpectralProcessorKernel } from "../src/dsp/realtime-stft-v17.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

function bandEnergy(sig, sr, f0) {
  const N = Math.min(4096, sig.length);
  const start = Math.max(0, sig.length - N);
  let re = 0, im = 0;
  const w = (2 * Math.PI * f0) / sr;
  for (let n = 0; n < N; n++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
    const x = sig[start + n] * win;
    re += x * Math.cos(w * n);
    im -= x * Math.sin(w * n);
  }
  return Math.hypot(re, im) / N;
}

test("v1.7 M2 (V17-2): specproc ring-buffered STFT achieves < -100 dB COLA identity at exact latency", () => {
  assert.ok(DSP_INSERT_TYPES.includes("specproc"), "specproc must be registered in DSP_INSERT_TYPES");
  const sr = 48000;
  const k = createKernel("specproc", sr);
  assert.ok(k instanceof RealtimeSpectralProcessorKernel);
  k.setParams({ fftSize: 512, maxCutDb: 0, mix: 1.0 });
  const lat = k.latencySamples;
  assert.equal(lat, 512, "512-pt ring-buffered STFT must report 512 samples latency");

  const N = 8192;
  const inL = new Float32Array(N);
  const inR = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    inL[n] = 0.4 * Math.sin((2 * Math.PI * 330 * n) / sr) + 0.25 * Math.cos((2 * Math.PI * 1750 * n) / sr);
    inR[n] = 0.3 * Math.cos((2 * Math.PI * 510 * n) / sr) - 0.2 * Math.sin((2 * Math.PI * 4200 * n) / sr);
  }

  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const bL = inL.slice(off, off + 128);
    const bR = inR.slice(off, off + 128);
    k.process([bL, bR], 128);
    outL.set(bL, off);
    outR.set(bR, off);
  }

  // Compare steady-state output against exact latency-shifted input
  let errSq = 0, refSq = 0;
  for (let n = lat + 512; n < N; n++) {
    const dL = outL[n] - inL[n - lat];
    const dR = outR[n] - inR[n - lat];
    errSq += dL * dL + dR * dR;
    refSq += inL[n - lat] * inL[n - lat] + inR[n - lat] * inR[n - lat];
  }
  const errDb = 10 * Math.log10(Math.max(1e-18, errSq / Math.max(1e-18, refSq)));
  assert.ok(errDb < -100, `expected ring-buffered STFT COLA error < -100 dB, got ${errDb.toFixed(2)} dB`);
});

test("v1.7 M2 (V17-2, #93): specproc resonance mode suppresses narrowband 2 kHz spike >= 6 dB", () => {
  const sr = 48000;
  const k = createKernel("specproc", sr);
  k.setParams({
    mode: "resonance",
    fftSize: 512,
    thresholdDb: -24,
    ratio: 6,
    maxCutDb: 18,
    minFreqHz: 200,
    maxFreqHz: 10000,
    smoothing: 0.3,
    mix: 1.0,
  });

  // Deterministic broadband noise + loud 2 kHz narrowband resonance + gentle 500 Hz tone
  const N = 16384;
  const inL = new Float32Array(N);
  const inR = new Float32Array(N);
  let seed = 1337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  for (let n = 0; n < N; n++) {
    const s = 0.04 * rand() + 0.55 * Math.sin((2 * Math.PI * 2000 * n) / sr) + 0.08 * Math.sin((2 * Math.PI * 500 * n) / sr);
    inL[n] = s;
    inR[n] = s;
  }

  const outL = new Float32Array(N);
  const outR = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const bL = inL.slice(off, off + 128);
    const bR = inR.slice(off, off + 128);
    k.process([bL, bR], 128);
    outL.set(bL, off);
    outR.set(bR, off);
  }

  const pre2k = bandEnergy(inL, sr, 2000);
  const post2k = bandEnergy(outL, sr, 2000);
  const cut2kDb = 20 * Math.log10(pre2k / Math.max(1e-12, post2k));

  assert.ok(cut2kDb >= 6, `expected >= 6 dB suppression on 2 kHz resonant spike, got ${cut2kDb.toFixed(2)} dB`);
  assert.ok(k.getMeter().grDb > 0, "meter must report positive gain reduction");
});

test("v1.7 M2 (V17-2, #91): specproc duck mode attenuates in-band energy >= 4 dB while preserving out-of-band", () => {
  const sr = 48000;
  const k = createKernel("specproc", sr);
  k.setParams({
    mode: "duck",
    fftSize: 512,
    thresholdDb: -30,
    ratio: 6,
    maxCutDb: 18,
    minFreqHz: 1500,
    maxFreqHz: 4000,
    smoothing: 0.3,
    mix: 1.0,
  });

  const N = 16384;
  const inL = new Float32Array(N);
  const inR = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const s = 0.4 * Math.sin((2 * Math.PI * 2500 * n) / sr) + 0.35 * Math.sin((2 * Math.PI * 250 * n) / sr);
    inL[n] = s;
    inR[n] = s;
  }

  const outL = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const bL = inL.slice(off, off + 128);
    const bR = inR.slice(off, off + 128);
    k.process([bL, bR], 128);
    outL.set(bL, off);
  }

  const cutInBandDb = 20 * Math.log10(bandEnergy(inL, sr, 2500) / Math.max(1e-12, bandEnergy(outL, sr, 2500)));
  const diffOutBandDb = Math.abs(20 * Math.log10(bandEnergy(outL, sr, 250) / Math.max(1e-12, bandEnergy(inL, sr, 250))));

  assert.ok(cutInBandDb >= 4, `expected >= 4 dB in-band spectral ducking, got ${cutInBandDb.toFixed(2)} dB`);
  assert.ok(diffOutBandDb < 1.0, `expected out-of-band 250 Hz preserved within 1 dB, got ${diffOutBandDb.toFixed(2)} dB`);
});
