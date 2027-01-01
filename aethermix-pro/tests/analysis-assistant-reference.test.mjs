import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fftRadix2, averagePowerSpectrum, thirdOctaveBands, spectralTilt, crestFactorDb,
  stereoCorrelation, bandEnergies
} from "../src/analysis.js";
import { analyzeMixBuffer, generateSuggestions, genreTargetCurve } from "../src/assistant.js";
import { deriveMatchingEq, analyzeSpectrum } from "../src/reference.js";
import { makeBuffer, sine } from "./helpers.mjs";

test("FFT locates a sine bin", () => {
  const n = 1024;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 64 * i) / n);
  fftRadix2(re, im);
  let best = 0;
  for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
  assert.equal(best, 64);
});

test("Spectrum, tilt, crest and correlation behave as expected", () => {
  const sr = 48000;
  const n = sr * 3;
  const noise = new Float32Array(n);
  let seed = 12345;
  for (let i = 0; i < n; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; noise[i] = (seed / 4294967296) * 2 - 1; }
  const ps = averagePowerSpectrum(makeBuffer([noise], sr));
  const tob = thirdOctaveBands(ps.power, ps.binHz);
  const tilt = spectralTilt(tob.centers, tob.db);
  assert.ok(Math.abs(tilt - 3) < 0.6, "white noise 1/3-octave tilt ~ +3 dB/oct, got " + tilt);

  const s = sine(1000, sr, 1, 1);
  assert.ok(Math.abs(crestFactorDb(makeBuffer([s], sr)) - 3.01) < 0.05);
  assert.ok(Math.abs(stereoCorrelation(makeBuffer([s, s.slice()], sr)) - 1) < 1e-6);
  const inv = Float32Array.from(s, (v) => -v);
  assert.ok(Math.abs(stereoCorrelation(makeBuffer([s, inv], sr)) + 1) < 1e-6);
  const bands = bandEnergies(ps.power, ps.binHz);
  assert.equal(bands.length, 7);
});

test("Assistant generates suggestions with applicable actions for an off-target mix", () => {
  const sr = 48000;
  const n = sr * 4;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    L[i] = 0.6 * Math.sin(2 * Math.PI * 60 * t) + 0.05 * Math.sin(2 * Math.PI * 5000 * t);
    R[i] = 0.6 * Math.sin(2 * Math.PI * 60 * t) + 0.05 * Math.sin(2 * Math.PI * 5000 * t + 1);
  }
  const m = analyzeMixBuffer(makeBuffer([L, R], sr));
  assert.ok(Number.isFinite(m.integratedLUFS));
  assert.equal(m.normalizedCurve.length, m.centers.length);
  const sugg = generateSuggestions(m, "pop", { limiter: { driveDb: 0, ceilingDb: -1 } });
  assert.ok(sugg.length > 0);
  for (const s of sugg) {
    assert.ok(typeof s.title === "string" && Array.isArray(s.actions));
  }
  assert.ok(sugg.some((s) => s.id === "eq-low"), "bass-heavy mix should flag low end");
  assert.equal(genreTargetCurve("edm").length, m.centers.length);
});

test("Reference matching EQ moves point toward the reference", () => {
  const sr = 48000;
  const mk = (lowAmp, highAmp) => {
    const n = sr * 3;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      x[i] = lowAmp * Math.sin(2 * Math.PI * 80 * t) + 0.2 * Math.sin(2 * Math.PI * 1000 * t) + highAmp * Math.sin(2 * Math.PI * 12000 * t);
    }
    return makeBuffer([x, x.slice()], sr);
  };
  const mix = analyzeSpectrum(mk(0.1, 0.05));
  const ref = analyzeSpectrum(mk(0.4, 0.2));
  const bands = [
    { frequency: 30 }, { frequency: 90 }, { frequency: 320 }, { frequency: 1400 }, { frequency: 4800 }, { frequency: 10500 }
  ];
  const moves = deriveMatchingEq(mix, ref, bands, 1.0);
  assert.equal(moves.length, 5);
  assert.ok(moves.find((m) => m.bandIndex === 1).gainDelta > 1, "low shelf should boost toward bass-heavy reference");
  assert.ok(moves.find((m) => m.bandIndex === 5).gainDelta > 1, "air shelf should boost toward bright reference");
});
