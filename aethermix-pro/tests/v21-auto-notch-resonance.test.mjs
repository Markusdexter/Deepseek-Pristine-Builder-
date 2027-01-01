import test from "node:test";
import assert from "node:assert/strict";
import { scanTrackForHarmonicNotch, HarmonicNotchKernel } from "../src/dsp/harmonic-notch-v20.js";

test("V21-2: scanTrackForHarmonicNotch detects tonal harmonic series and configures harmnotch to attenuate spurs", () => {
  const sr = 48000, N = 16384;
  const x = new Float32Array(N);
  // 1000 Hz + 2000 Hz + 3000 Hz codec buzz over quiet broadband floor
  let seed = 1337;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  for (let i = 0; i < N; i++) {
    x[i] = 0.015 * rand()
      + 0.25 * Math.sin(2 * Math.PI * 1000 * i / sr)
      + 0.18 * Math.sin(2 * Math.PI * 2000 * i / sr)
      + 0.12 * Math.sin(2 * Math.PI * 3000 * i / sr);
  }
  const fakeBuf = { sampleRate: sr, length: N, numberOfChannels: 1, getChannelData: () => x };
  const scan = scanTrackForHarmonicNotch(fakeBuf, { minHz: 200, maxHz: 8000 });
  assert.equal(scan.detected, true, "Should detect harmonic spurs");
  assert.ok(Math.abs(scan.fundamentalHz - 1000) < 40, "Fundamental near 1000 Hz, got " + scan.fundamentalHz);
  assert.ok(scan.harmonics >= 3, "At least 3 harmonics detected, got " + scan.harmonics);

  // Applying scanned params to HarmonicNotchKernel reduces RMS significantly
  const k = new HarmonicNotchKernel(sr);
  k.setParams({ fundamentalHz: scan.fundamentalHz, harmonics: scan.harmonics, q: scan.q, depth: 1.0, bypass: false });
  const outL = new Float32Array(x);
  const outR = new Float32Array(x);
  k.process([outL, outR], N);
  let inE = 0, outE = 0;
  for (let i = 4096; i < N; i++) { inE += x[i] * x[i]; outE += outL[i] * outL[i]; }
  const dropDb = 10 * Math.log10(inE / Math.max(1e-12, outE));
  assert.ok(dropDb > 12, "Auto-notched signal should drop > 12 dB, got " + dropDb.toFixed(1) + " dB");
});
