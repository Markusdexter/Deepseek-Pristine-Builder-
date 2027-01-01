import test from "node:test";
import assert from "node:assert/strict";
import {
  qToBandwidthOctaves,
  bandwidthOctavesToQ,
  TptSvf,
  LinearPhaseFir,
  PeakRmsComboDetector,
  PinkNoiseGenerator,
  addThermalNoiseFloor,
  checkPinkNoiseCalibrationGate,
  TiltEqKernel,
} from "../src/dsp/algorithms-v14.js";
import { fftRadix2, hannWindow } from "../src/analysis.js";

test("Algo #17: Q <-> octave bandwidth round-trip matches 2*asinh(1/(2Q))/ln(2)", () => {
  for (const q of [0.5, 0.70710678, 1.41421356, 4.0, 10.0]) {
    const bw = qToBandwidthOctaves(q);
    const expected = (2 * Math.asinh(1 / (2 * q))) / Math.LN2;
    assert.ok(Math.abs(bw - expected) < 1e-12);
    const qBack = bandwidthOctavesToQ(bw);
    assert.ok(Math.abs(qBack - q) < 1e-10, `Q round-trip failed: ${q} -> ${bw} -> ${qBack}`);
  }
});

test("Algo #18: TPT/ZDF SVF stays finite and stable under rapid per-sample cutoff modulation", () => {
  const sr = 48000;
  const svf = new TptSvf(sr);
  const n = 4096;
  const outLp = new Float32Array(n);
  const outHp = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Rapid 30 Hz LFO sweeping fc between 150 Hz and 12 kHz every sample
    const fc = 150 + 11850 * (0.5 + 0.5 * Math.sin((2 * Math.PI * 30 * i) / sr));
    svf.setParams(fc, 4.0);
    const x = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    const r = svf.processSample(x);
    outLp[i] = r.lp;
    outHp[i] = r.hp;
    assert.ok(Number.isFinite(r.lp) && Number.isFinite(r.hp) && Number.isFinite(r.bp) && Number.isFinite(r.notch));
    assert.ok(Math.abs(r.lp) < 10 && Math.abs(r.hp) < 10, `SVF blew up at sample ${i}`);
  }
  // Verify static LPF attenuation: 4 kHz tone through 500 Hz LP must be attenuated >= 24 dB
  const svfStatic = new TptSvf(sr);
  svfStatic.setParams(500, Math.SQRT1_2);
  let pIn = 0, pOut = 0;
  for (let i = 0; i < 2048; i++) {
    const x = Math.sin((2 * Math.PI * 4000 * i) / sr);
    const y = svfStatic.processSample(x).lp;
    if (i >= 512) { pIn += x * x; pOut += y * y; }
  }
  const attenDb = 10 * Math.log10(pIn / (pOut + 1e-24));
  assert.ok(attenDb >= 30, `expected >= 30 dB 12 dB/oct LP attenuation 3 octaves above fc, got ${attenDb.toFixed(2)} dB`);
});

test("Algo #20: Linear-phase Kaiser FIR has symmetric taps, exact constant group delay, and steep stopband", () => {
  const sr = 48000;
  const fir = new LinearPhaseFir(sr, { type: "lowpass", cutoffHz: 2000, taps: 129, beta: 8.0 });
  assert.equal(fir.taps, 129);
  assert.equal(fir.latencySamples, 64, "exact linear-phase group delay = (N-1)/2");
  // Symmetry check: h[k] == h[N-1-k] guarantees exact linear phase
  for (let k = 0; k < 64; k++) {
    assert.ok(Math.abs(fir.coeffs[k] - fir.coeffs[128 - k]) < 1e-12, `asymmetric FIR tap at ${k}`);
  }
  // Passband (500 Hz) near 0 dB, stopband (8000 Hz) attenuated >= 60 dB
  const measureTone = (freq) => {
    fir.reset();
    let pIn = 0, pOut = 0;
    for (let i = 0; i < 1024; i++) {
      const x = Math.sin((2 * Math.PI * freq * i) / sr);
      const y = fir.processSample(x);
      if (i >= 256) { pIn += x * x; pOut += y * y; }
    }
    return 10 * Math.log10((pOut + 1e-24) / pIn);
  };
  assert.ok(Math.abs(measureTone(500)) < 0.15, "500 Hz passband must be within ±0.15 dB");
  assert.ok(measureTone(8000) < -60, "8 kHz stopband must be < -60 dB");
});

test("Algo #23: Peak+RMS combo detector tracks fast transients via peak and smooths release via RMS", () => {
  const sr = 48000;
  const det = new PeakRmsComboDetector(sr, { peakAttackMs: 0.5, peakReleaseMs: 20, rmsWindowMs: 50 });
  // Feed a 1 ms 0 dBFS transient burst then silence
  let peakDuringBurst = 0;
  for (let i = 0; i < 48; i++) {
    const e = det.processSample(1.0);
    if (e > peakDuringBurst) peakDuringBurst = e;
  }
  assert.ok(peakDuringBurst > 0.85, `combo detector must catch fast transient via peak path, got ${peakDuringBurst.toFixed(3)}`);
  // After 40 ms of silence, RMS release keeps envelope smooth and non-zero
  let envAfter = 0;
  for (let i = 0; i < Math.round(0.04 * sr); i++) envAfter = det.processSample(0);
  assert.ok(envAfter > 0.01 && envAfter < peakDuringBurst, `expected smooth decay, got ${envAfter.toFixed(4)}`);
});

test("Algo #40 & #95: Seeded Paul Kellet pink noise has -3 dB/oct slope, determinism, and thermal floor", () => {
  const sr = 48000;
  const g1 = new PinkNoiseGenerator(4242);
  const g2 = new PinkNoiseGenerator(4242);
  const a = g1.generate(65536);
  const b = g2.generate(65536);
  for (let i = 0; i < 1024; i++) assert.equal(a[i], b[i], "seeded pink noise must be bit-exact deterministic");

  // Verify -3 dB/octave power spectral slope: octave [1000..2000] vs [2000..4000] should have ~equal total power (within ±1.5 dB)
  const N = 8192;
  const win = hannWindow(N);
  const avg = new Float64Array(N / 2 + 1);
  const re = new Float32Array(N), im = new Float32Array(N);
  let frames = 0;
  for (let off = 0; off + N <= a.length; off += N / 2) {
    for (let i = 0; i < N; i++) { re[i] = a[off + i] * win[i]; im[i] = 0; }
    fftRadix2(re, im);
    for (let k = 0; k <= N / 2; k++) avg[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  const binHz = sr / N;
  const bandPower = (f0, f1) => {
    let s = 0;
    for (let k = Math.floor(f0 / binHz); k <= Math.ceil(f1 / binHz); k++) s += avg[k] / frames;
    return 10 * Math.log10(s + 1e-24);
  };
  const oct1 = bandPower(500, 1000);
  const oct2 = bandPower(1000, 2000);
  const oct3 = bandPower(2000, 4000);
  assert.ok(Math.abs(oct1 - oct2) < 1.5, `pink noise equal energy per octave failed: ${oct1.toFixed(2)} vs ${oct2.toFixed(2)}`);
  assert.ok(Math.abs(oct2 - oct3) < 1.5, `pink noise equal energy per octave failed: ${oct2.toFixed(2)} vs ${oct3.toFixed(2)}`);

  // Algo #40: -90 dBFS thermal noise floor
  const silence = new Float32Array(8192);
  addThermalNoiseFloor(silence, -90, 99);
  let sq = 0;
  for (let i = 0; i < silence.length; i++) sq += silence[i] * silence[i];
  const rmsDb = 10 * Math.log10(sq / silence.length + 1e-24);
  assert.ok(rmsDb >= -95 && rmsDb <= -85, `expected ~-90 dBFS thermal floor, got ${rmsDb.toFixed(2)} dBFS`);

  // Algo #95 calibration gate check
  const goodBuf = { numberOfChannels: 1, sampleRate: sr, length: a.length, duration: a.length / sr, getChannelData: () => a.map((v) => v * 0.25) };
  const gate = checkPinkNoiseCalibrationGate(goodBuf);
  assert.equal(typeof gate.pass, "boolean");
  assert.ok(Number.isFinite(gate.integratedLufs) && Number.isFinite(gate.peakDb));
});

test("Algo #96: Tilt EQ pivots at 1 kHz (+high / -low) and bypass is sample-identical", () => {
  const sr = 48000;
  const tilt = new TiltEqKernel(sr);
  tilt.setParams({ bypass: false, tiltDb: 6.0, pivotHz: 1000 });

  const measureGainDb = (freq) => {
    tilt.reset();
    const n = 4096;
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { const s = 0.3 * Math.sin((2 * Math.PI * freq * i) / sr); L[i] = s; R[i] = s; }
    let pIn = 0;
    for (let i = 1024; i < n; i++) pIn += L[i] * L[i];
    tilt.process([L, R], n);
    let pOut = 0;
    for (let i = 1024; i < n; i++) pOut += L[i] * L[i];
    return 10 * Math.log10((pOut + 1e-24) / pIn);
  };

  const gLow = measureGainDb(120);
  const gPivot = measureGainDb(1000);
  const gHigh = measureGainDb(8000);
  assert.ok(gHigh > 2.0, `+6 dB tilt should boost 8 kHz (> +2 dB), got ${gHigh.toFixed(2)} dB`);
  assert.ok(gLow < -2.0, `+6 dB tilt should cut 120 Hz (< -2 dB), got ${gLow.toFixed(2)} dB`);
  assert.ok(Math.abs(gPivot) < 0.8, `1 kHz pivot should stay near 0 dB, got ${gPivot.toFixed(2)} dB`);

  // Sample-identical bypass (#100)
  tilt.setParams({ bypass: true });
  const L = new Float32Array(128), R = new Float32Array(128);
  for (let i = 0; i < 128; i++) { L[i] = Math.sin(0.1 * i); R[i] = Math.cos(0.1 * i); }
  const L0 = L.slice(), R0 = R.slice();
  tilt.process([L, R], 128);
  for (let i = 0; i < 128; i++) { assert.equal(L[i], L0[i]); assert.equal(R[i], R0[i]); }
});
