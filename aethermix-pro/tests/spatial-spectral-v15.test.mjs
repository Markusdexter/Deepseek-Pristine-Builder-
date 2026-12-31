import test from "node:test";
import assert from "node:assert/strict";
import {
  HaasWidenerKernel,
  AllpassPhaseRotatorKernel,
  Lr4PhaseCompensatedBlender,
  spectralDucking,
} from "../src/dsp/spatial-spectral-v15.js";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";

test("Algo #55: HaasWidenerKernel delays target channel 5-30 ms and flags mono comb-filtering warning", () => {
  const sr = 48000;
  const haas = new HaasWidenerKernel(sr);
  haas.setParams({ bypass: false, delayMs: 12.0, channel: "R", mix: 1.0 });
  const warn = haas.getCombWarning();
  assert.equal(warn.warning, true, "Haas 12 ms delay must report comb-filtering warning");
  assert.ok(Math.abs(warn.firstNotchHz - (1000 / 24)) < 1.0, `expected first comb notch ~41.7 Hz, got ${warn.firstNotchHz}`);

  // Impulse test: L arrives at 0, R arrives at round(0.012 * 48000) = 576
  const n = 1024;
  const L = new Float32Array(n), R = new Float32Array(n);
  L[10] = 1.0; R[10] = 1.0;
  haas.process([L, R], n);
  assert.ok(Math.abs(L[10] - 1.0) < 1e-6, "L channel must remain undelayed");
  assert.ok(Math.abs(R[10 + 576] - 1.0) < 1e-6, "R channel must arrive at exact 12 ms delay");
});

test("Algo #56: AllpassPhaseRotatorKernel preserves unity magnitude (±0.15 dB) while rotating phase", () => {
  const sr = 48000;
  const ap = new AllpassPhaseRotatorKernel(sr);
  ap.setParams({ bypass: false, freqHz: 400, q: 0.707, stages: 2 });

  for (const freq of [80, 400, 1500, 8000]) {
    ap.reset();
    const n = 8192;
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { const s = 0.5 * Math.sin((2 * Math.PI * freq * i) / sr); L[i] = s; R[i] = s; }
    let pIn = 0;
    for (let i = 2048; i < n; i++) pIn += L[i] * L[i];
    ap.process([L, R], n);
    let pOut = 0;
    for (let i = 2048; i < n; i++) pOut += L[i] * L[i];
    const deltaDb = 10 * Math.log10((pOut + 1e-24) / pIn);
    assert.ok(Math.abs(deltaDb) < 0.15, `Allpass magnitude must stay flat at ${freq} Hz, got ${deltaDb.toFixed(3)} dB`);
  }

  // Verify phase rotation at 400 Hz with 1 stage (~180 deg inversion -> negative correlation with dry)
  ap.setParams({ stages: 1, freqHz: 400, q: 0.707 });
  ap.reset();
  const n = 8192;
  const dry = new Float32Array(n), wet = new Float32Array(n);
  for (let i = 0; i < n; i++) { const s = 0.5 * Math.sin((2 * Math.PI * 400 * i) / sr); dry[i] = s; wet[i] = s; }
  ap.process([wet, wet.slice()], n);
  let dot = 0, d2 = 0, w2 = 0;
  for (let i = 2048; i < n; i++) { dot += dry[i] * wet[i]; d2 += dry[i] * dry[i]; w2 += wet[i] * wet[i]; }
  const corr = dot / Math.sqrt(d2 * w2 + 1e-24);
  assert.ok(corr < -0.95, `1-stage allpass at fc should invert phase (corr < -0.95), got ${corr.toFixed(3)}`);
});

test("Algo #57: Lr4PhaseCompensatedBlender keeps dry+LR4 parallel blend flat within ±0.2 dB at crossover fc", () => {
  const sr = 48000;
  const fc = 1000;
  const blender = new Lr4PhaseCompensatedBlender(sr, fc);
  const n = 8192;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.5 * Math.sin((2 * Math.PI * fc * i) / sr);

  // Measure compensated 50/50 dry+wet blend vs uncompensated 50/50 blend right at crossover fc
  const compOut = blender.processBuffer(sig, 0.5, true);
  const uncompOut = blender.processBuffer(sig, 0.5, false);

  const rmsDb = (arr) => {
    let s = 0;
    for (let i = 2048; i < n; i++) s += arr[i] * arr[i];
    return 10 * Math.log10(s / (n - 2048) + 1e-24);
  };
  const inDb = rmsDb(sig);
  const compDb = rmsDb(compOut);
  const uncompDb = rmsDb(uncompOut);

  assert.ok(Math.abs(compDb - inDb) < 0.2, `compensated LR4 parallel blend must stay flat at fc (delta=${(compDb - inDb).toFixed(3)} dB)`);
  assert.ok(inDb - uncompDb > 12, `uncompensated dry+LR4 cancels at fc (drop=${(inDb - uncompDb).toFixed(2)} dB)`);
});

test("Algo #91: STFT spectralDucking ducks colliding sidechain frequency (>= 8 dB) while preserving non-colliding band", () => {
  const sr = 48000;
  const n = 24576;
  const target = new Float32Array(n);
  const sidechain = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    target[i] = 0.3 * Math.sin((2 * Math.PI * 1000 * i) / sr) + 0.3 * Math.sin((2 * Math.PI * 4000 * i) / sr);
    sidechain[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr); // loud 1 kHz vocal competing with pad
  }
  const ducked = spectralDucking(target, sidechain, sr, {
    fftSize: 2048,
    hopSize: 512,
    thresholdDb: -30,
    ratio: 6,
    maxCutDb: 18,
  });

  const toneDb = (arr, freq) => {
    let re = 0, im = 0;
    const len = n - 4096;
    for (let i = 2048; i < n - 2048; i++) {
      const ang = (2 * Math.PI * freq * i) / sr;
      re += arr[i] * Math.cos(ang);
      im += arr[i] * Math.sin(ang);
    }
    return 10 * Math.log10((re * re + im * im) / (len * len) + 1e-24);
  };

  const drop1k = toneDb(target, 1000) - toneDb(ducked, 1000);
  const drop4k = Math.abs(toneDb(target, 4000) - toneDb(ducked, 4000));
  assert.ok(drop1k >= 8.0, `expected >= 8 dB ducking at colliding 1 kHz, got ${drop1k.toFixed(2)} dB`);
  assert.ok(drop4k < 0.8, `non-colliding 4 kHz should stay intact (< 0.8 dB change), got ${drop4k.toFixed(2)} dB`);
});

test("Algo #55 & #56: haas and phaserot are registered as live DSP insert kernels", () => {
  assert.ok(DSP_INSERT_TYPES.includes("haas"));
  assert.ok(DSP_INSERT_TYPES.includes("phaserot"));
  assert.equal(typeof createKernel("haas", 48000).process, "function");
  assert.equal(typeof createKernel("phaserot", 48000).process, "function");
});
