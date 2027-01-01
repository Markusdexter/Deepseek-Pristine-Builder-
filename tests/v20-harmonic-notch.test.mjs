import test from "node:test";
import assert from "node:assert/strict";
import { HarmonicNotchKernel, detectHarmonicSpurs } from "../src/dsp/harmonic-notch-v20.js";
import { createKernel, DSP_INSERT_TYPES } from "../src/dsp/processors.js";

function dftMag(samples, sr, hz) {
  let re = 0, im = 0;
  const N = samples.length;
  for (let i = 0; i < N; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    const ph = (2 * Math.PI * hz * i) / sr;
    re += samples[i] * w * Math.cos(ph);
    im -= samples[i] * w * Math.sin(ph);
  }
  return Math.hypot(re, im) / (N * 0.25);
}

test("V20-4: detectHarmonicSpurs uses Median-MAD to locate periodic neural-codec / upsampling harmonic peaks", () => {
  const sr = 48000, N = 8192;
  const sig = new Float32Array(N);
  let seed = 7;
  for (let i = 0; i < N; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = ((seed / 4294967296) - 0.5) * 0.01;
    // Inject periodic codec spurs at 1000, 2000, 3000 Hz
    sig[i] = noise
      + 0.15 * Math.sin(2 * Math.PI * 1000 * i / sr)
      + 0.12 * Math.sin(2 * Math.PI * 2000 * i / sr)
      + 0.10 * Math.sin(2 * Math.PI * 3000 * i / sr);
  }
  const spurs = detectHarmonicSpurs(sig, sr, { fftSize: 4096, madThreshold: 6 });
  assert.ok(spurs.peaks.length >= 3, "expected at least 3 spurs, got " + spurs.peaks.length);
  const near1k = spurs.peaks.some((p) => Math.abs(p.freqHz - 1000) < 25);
  const near2k = spurs.peaks.some((p) => Math.abs(p.freqHz - 2000) < 25);
  const near3k = spurs.peaks.some((p) => Math.abs(p.freqHz - 3000) < 25);
  assert.ok(near1k && near2k && near3k, "expected spurs near 1k, 2k, 3k Hz");
});

test("V20-4: HarmonicNotchKernel attenuates harmonic series by >= 18 dB while leaving non-harmonic program intact", () => {
  assert.ok(DSP_INSERT_TYPES.includes("harmnotch"));
  const sr = 48000, N = 8192;
  const k = createKernel("harmnotch", sr);
  assert.ok(k instanceof HarmonicNotchKernel);
  k.setParams({ fundamentalHz: 1000, harmonics: 4, q: 20, depth: 1.0, bypass: false });

  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    // Desired 650 Hz tone + unwanted 1000 Hz & 2000 Hz harmonic spurs
    const s = 0.25 * Math.sin(2 * Math.PI * 650 * i / sr)
      + 0.2 * Math.sin(2 * Math.PI * 1000 * i / sr)
      + 0.2 * Math.sin(2 * Math.PI * 2000 * i / sr);
    L[i] = s; R[i] = s;
  }
  const before650 = dftMag(L.subarray(2048), sr, 650);
  const before1k = dftMag(L.subarray(2048), sr, 1000);
  const before2k = dftMag(L.subarray(2048), sr, 2000);

  k.process([L, R], N);
  const after650 = dftMag(L.subarray(2048), sr, 650);
  const after1k = dftMag(L.subarray(2048), sr, 1000);
  const after2k = dftMag(L.subarray(2048), sr, 2000);

  const att1kDb = 20 * Math.log10((after1k + 1e-9) / before1k);
  const att2kDb = 20 * Math.log10((after2k + 1e-9) / before2k);
  const loss650Db = Math.abs(20 * Math.log10(after650 / before650));

  assert.ok(att1kDb <= -18, "1 kHz spur should drop >= 18 dB, got " + att1kDb.toFixed(1));
  assert.ok(att2kDb <= -18, "2 kHz spur should drop >= 18 dB, got " + att2kDb.toFixed(1));
  assert.ok(loss650Db < 0.5, "650 Hz desired tone should stay within 0.5 dB, got " + loss650Db.toFixed(2));
});
