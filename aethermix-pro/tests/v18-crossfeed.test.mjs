/**
 * AetherMix Pro v1.8 Milestone 3 (V18-3) — Binaural HRTF / Bauer Crossfeed Headphone Monitoring Tests.
 * Citations: Bauer (1961) JAES 9(2); Linkwitz (1971); Woodworth (1938) ITD model.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { BinauralCrossfeedKernel, CROSSFEED_PRESETS } from "../src/dsp/crossfeed-v18.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

function rms(buf, start = 512) {
  let s = 0, c = 0;
  for (let i = start; i < buf.length; i++) { s += buf[i] * buf[i]; c++; }
  return Math.sqrt(s / Math.max(1, c));
}

test("v1.8 M3 (V18-3): crossfeed is registered in DSP_INSERT_TYPES and injects frequency-dependent contralateral ITD feed", () => {
  assert.ok(DSP_INSERT_TYPES.includes("crossfeed"), "crossfeed must be registered in DSP_INSERT_TYPES");
  assert.ok(CROSSFEED_PRESETS.bauer && CROSSFEED_PRESETS.studio_nearfield);

  const sr = 48000;
  const k = createKernel("crossfeed", sr);
  assert.ok(k instanceof BinauralCrossfeedKernel);
  k.setParams({ cutoffHz: 700, feedDb: -4.5, itdUs: 260, mix: 1.0 });

  // Hard-panned Left 200 Hz (below head-shadow cutoff) vs 8000 Hz (above head-shadow cutoff)
  const runTone = (freqHz) => {
    k.reset();
    const N = 4096;
    const L = new Float32Array(N), R = new Float32Array(N);
    for (let n = 0; n < N; n++) L[n] = 0.5 * Math.sin((2 * Math.PI * freqHz * n) / sr);
    for (let off = 0; off < N; off += 128) {
      const bL = L.subarray(off, off + 128), bR = R.subarray(off, off + 128);
      k.process([bL, bR], 128);
    }
    return { rmsL: rms(L), rmsR: rms(R) };
  };

  const low = runTone(200);
  const high = runTone(8000);

  // Contralateral right ear must receive significant low-frequency crossfeed (> 0.08 RMS)
  assert.ok(low.rmsR > 0.08, `expected strong low-freq crossfeed in R, got ${low.rmsR.toFixed(4)}`);
  // Head-shadow LP filter must attenuate 8 kHz crossfeed by >= 12 dB compared to 200 Hz crossfeed
  const shadowDb = 20 * Math.log10(low.rmsR / Math.max(1e-9, high.rmsR));
  assert.ok(shadowDb >= 12, `expected >= 12 dB head-shadow attenuation at 8 kHz vs 200 Hz, got ${shadowDb.toFixed(2)} dB`);
});

test("v1.8 M3 (V18-3): crossfeed preserves mono loudness within +/- 1.5 dB and stays finite", () => {
  const sr = 48000;
  const k = createKernel("crossfeed", sr);
  k.setParams({ cutoffHz: 700, feedDb: -4.5, itdUs: 260, mix: 1.0 });

  const N = 4096;
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const s = 0.4 * Math.sin((2 * Math.PI * 1000 * n) / sr);
    L[n] = s; R[n] = s;
  }
  const inRms = rms(L);
  for (let off = 0; off < N; off += 128) {
    k.process([L.subarray(off, off + 128), R.subarray(off, off + 128)], 128);
  }
  const diffDb = Math.abs(20 * Math.log10(rms(L) / inRms));
  assert.ok(diffDb < 1.5, `expected mono level preserved within 1.5 dB, got ${diffDb.toFixed(2)} dB`);
});
