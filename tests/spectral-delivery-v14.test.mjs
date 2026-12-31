import test from "node:test";
import assert from "node:assert/strict";
import {
  stftForward,
  stftInverse,
  suppressDynamicResonances,
  UpwardExpanderKernel,
  appendBwfAndIxmlChunks,
  readWavLoudnessMetadata,
} from "../src/dsp/spectral-delivery-v14.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";

test("Algo #62 / BP-1: Hann 75% overlap STFT/ISTFT identity reconstruction error < -120 dBFS", () => {
  const sr = 48000;
  const n = 16384;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sig[i] = 0.4 * Math.sin((2 * Math.PI * 330 * i) / sr)
           + 0.3 * Math.sin((2 * Math.PI * 2450 * i) / sr)
           + 0.15 * Math.cos((2 * Math.PI * 7100 * i) / sr);
  }
  const stft = stftForward(sig, { fftSize: 2048, hopSize: 512 });
  const recon = stftInverse(stft);
  assert.equal(recon.length, n);
  // Measure RMS error over interior region (excluding edge taper of 1 frame)
  let errSq = 0;
  let sigSq = 0;
  for (let i = 2048; i < n - 2048; i++) {
    const d = recon[i] - sig[i];
    errSq += d * d;
    sigSq += sig[i] * sig[i];
  }
  const errDb = 10 * Math.log10((errSq + 1e-30) / (sigSq + 1e-30));
  assert.ok(errDb < -120, `expected STFT/ISTFT COLA error < -120 dB, got ${errDb.toFixed(2)} dB`);
});

test("Algo #97: STFT dynamic resonance suppression attenuates harsh narrow peak while preserving broadband content", () => {
  const sr = 48000;
  const n = 32768;
  let seed = 0x998877;
  const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  const sig = new Float32Array(n);
  const harshHz = 3000;
  for (let i = 0; i < n; i++) {
    sig[i] = 0.05 * rand() + 0.35 * Math.sin((2 * Math.PI * harshHz * i) / sr);
  }
  const cleaned = suppressDynamicResonances(sig, sr, {
    fftSize: 2048,
    hopSize: 512,
    thresholdDb: 10,
    maxCutDb: 18,
  });
  // Compare narrow 3 kHz energy before vs after
  const tonePower = (arr) => {
    let re = 0, im = 0;
    const len = n - 4096;
    for (let i = 2048; i < n - 2048; i++) {
      const ang = (2 * Math.PI * harshHz * i) / sr;
      re += arr[i] * Math.cos(ang);
      im += arr[i] * Math.sin(ang);
    }
    return 10 * Math.log10((re * re + im * im) / (len * len) + 1e-24);
  };
  const beforeDb = tonePower(sig);
  const afterDb = tonePower(cleaned);
  assert.ok(beforeDb - afterDb >= 8.0, `expected >= 8 dB narrow resonance suppression, got ${(beforeDb - afterDb).toFixed(2)} dB`);
});

test("Algo #93: UpwardExpanderKernel attenuates below-threshold noise floor and leaves above-threshold signal intact", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.25);
  const runAmp = (amp) => {
    const exp = new UpwardExpanderKernel(sr);
    exp.setParams({ bypass: false, thresholdDb: -30, ratio: 3.0, kneeDb: 4, attackMs: 2, releaseMs: 40, rangeDb: -30 });
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { const s = amp * Math.sin((2 * Math.PI * 500 * i) / sr); L[i] = s; R[i] = s; }
    exp.process([L, R], n);
    let sq = 0;
    for (let i = n / 2; i < n; i++) sq += L[i] * L[i];
    return 10 * Math.log10(sq / (n / 2) + 1e-24);
  };

  // Loud signal (-12 dBFS, well above -30 dB threshold) -> untouched within ±0.2 dB
  const loudInDb = 20 * Math.log10(0.35 / Math.SQRT2);
  const loudOutDb = runAmp(0.35);
  assert.ok(Math.abs(loudOutDb - loudInDb) < 0.25, `above-threshold signal altered by ${(loudOutDb - loudInDb).toFixed(2)} dB`);

  // Quiet noise (-45 dBFS, 15 dB below -30 dB threshold) -> attenuated >= 12 dB
  const quietInDb = 20 * Math.log10(0.008 / Math.SQRT2);
  const quietOutDb = runAmp(0.008);
  assert.ok(quietInDb - quietOutDb >= 12.0, `expected >= 12 dB downward expansion below threshold, got ${(quietInDb - quietOutDb).toFixed(2)} dB`);

  // Bypass null-test (#100)
  const expByp = new UpwardExpanderKernel(sr);
  expByp.setParams({ bypass: true });
  const L = new Float32Array(128), R = new Float32Array(128);
  for (let i = 0; i < 128; i++) { L[i] = Math.sin(0.2 * i); R[i] = Math.cos(0.2 * i); }
  const L0 = L.slice(), R0 = R.slice();
  expByp.process([L, R], 128);
  for (let i = 0; i < 128; i++) { assert.equal(L[i], L0[i]); assert.equal(R[i], R0[i]); }
});

test("Algo #79: BWF (bext) + iXML WAV metadata chunks embed & round-trip LUFS and True Peak cleanly", () => {
  const sr = 48000;
  const L = new Float32Array(1024), R = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { L[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr); R[i] = L[i]; }
  const buf = { numberOfChannels: 2, sampleRate: sr, length: 1024, getChannelData: (c) => (c === 0 ? L : R) };
  const baseWav = encodeWavArrayBuffer(buf, 24);
  const meta = {
    description: "AetherMix Pro v1.4 Master",
    originator: "AetherMix Pro",
    integratedLufs: -14.05,
    loudnessRangeLu: 6.4,
    maxTruePeakDbTp: -1.02,
    maxMomentaryLufs: -11.3,
    maxShortTermLufs: -12.1,
  };
  const taggedWav = appendBwfAndIxmlChunks(baseWav, meta);
  assert.ok(taggedWav.byteLength > baseWav.byteLength + 600, "tagged WAV must contain bext + iXML chunks");

  // Verify RIFF header size matches exact total byteLength - 8
  const dv = new DataView(taggedWav);
  assert.equal(dv.getUint32(4, true), taggedWav.byteLength - 8, "RIFF chunk size must match byteLength - 8");

  // Round-trip read both bext and iXML measurements
  const parsed = readWavLoudnessMetadata(taggedWav);
  assert.ok(parsed.hasBext && parsed.hasIxml, "both bext and iXML chunks must be present");
  assert.ok(Math.abs(parsed.bext.integratedLufs - (-14.05)) < 0.02, `bext LUFS mismatch: ${parsed.bext.integratedLufs}`);
  assert.ok(Math.abs(parsed.bext.maxTruePeakDbTp - (-1.02)) < 0.02, `bext TP mismatch: ${parsed.bext.maxTruePeakDbTp}`);
  assert.ok(Math.abs(parsed.bext.loudnessRangeLu - 6.4) < 0.02, `bext LRA mismatch: ${parsed.bext.loudnessRangeLu}`);
  assert.ok(parsed.ixml.includes("<INTEGRATED_LUFS>-14.05</INTEGRATED_LUFS>"));
  assert.ok(parsed.ixml.includes("<TRUE_PEAK_DBTP>-1.02</TRUE_PEAK_DBTP>"));
});
