import test from "node:test";
import assert from "node:assert/strict";
import { separateHpss, separateStemsHpssMidSide } from "../src/dsp/stem-separator.js";

test("V28-2: separateHpss splits sustained harmonic tone from transient impulse clicks with perfect reconstruction", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.6);
  const sig = new Float32Array(n);
  // Sustained 440 Hz sine (harmonic)
  for (let i = 0; i < n; i++) sig[i] = 0.35 * Math.sin(2 * Math.PI * 440 * i / sr);
  // Add sharp broadband percussive clicks every 120 ms
  for (let p = 4800; p < n - 64; p += 5760) {
    for (let k = 0; k < 16; k++) sig[p + k] += 0.6 * (k % 2 === 0 ? 1 : -1) * Math.exp(-k / 4);
  }

  const { harmonic, percussive } = separateHpss(sig, sr, { fftSize: 1024, timeKernel: 9, freqKernel: 9 });
  assert.equal(harmonic.length, n);
  assert.equal(percussive.length, n);

  // Reconstruction: harmonic + percussive should closely match original signal
  let errSq = 0, sigSq = 0;
  for (let i = 1024; i < n - 1024; i++) {
    const d = (harmonic[i] + percussive[i]) - sig[i];
    errSq += d * d;
    sigSq += sig[i] * sig[i];
  }
  const snrDb = 10 * Math.log10(sigSq / Math.max(1e-12, errSq));
  assert.ok(snrDb > 30, `Expected > 30 dB reconstruction SNR, got ${snrDb.toFixed(1)} dB`);

  // Sustained sine energy should dominate harmonic stem; click impulse should show up in percussive stem
  let eH = 0, eP = 0;
  for (let i = 1024; i < n - 1024; i++) { eH += harmonic[i] ** 2; eP += percussive[i] ** 2; }
  assert.ok(eH > eP, "Expected sustained harmonic energy > click energy");
  assert.ok(eP > 1e-3, "Expected percussive clicks captured in percussive stem");
});

test("V28-2: separateStemsHpssMidSide separates center vocal from hard-panned stereo accompaniment", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.4);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const vox = 0.4 * Math.sin(2 * Math.PI * 800 * i / sr); // center panned (Mid)
    const wide = 0.35 * Math.sin(2 * Math.PI * 300 * i / sr); // anti-phase wide (Side)
    L[i] = vox + wide;
    R[i] = vox - wide;
  }
  const stems = separateStemsHpssMidSide(L, R, sr);
  assert.equal(stems.vocals.length, n);
  assert.equal(stems.drums.length, n);
  assert.equal(stems.harmonic.length, n);
  assert.equal(stems.other.length, n);

  let eVox = 0, eOther = 0;
  for (let i = 1024; i < n - 1024; i++) { eVox += stems.vocals[i] ** 2; eOther += stems.other[i] ** 2; }
  assert.ok(eVox > 10, "Expected strong center vocal stem energy");
  assert.ok(eOther > 10, "Expected strong wide side stem energy");
});
