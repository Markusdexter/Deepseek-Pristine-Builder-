import test from "node:test";
import assert from "node:assert/strict";
import {
  downmixLoRo,
  downmixLtRt,
  downmixMono,
  runDownmixQcSuite
} from "../src/analysis/downmix-qc.js";

function mkBuf(channels, sr = 48000) {
  return {
    sampleRate: sr,
    numberOfChannels: channels.length,
    length: channels[0] ? channels[0].length : 0,
    getChannelData: (c) => channels[c]
  };
}

function sine(freq, amp, n, sr = 48000, phase = 0) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * freq * i / sr + phase);
  return a;
}

test("V24-3: downmixLoRo applies ITU-R BS.775 coefficients (-3 dB C/Ls/Rs, excludes LFE)", () => {
  const n = 4800;
  const zero = new Float32Array(n);
  const cTone = sine(1000, 0.5, n);
  const lfeTone = sine(60, 0.9, n);
  const buf51 = mkBuf([zero, zero, cTone, lfeTone, zero, zero], 48000);
  const loro = downmixLoRo(buf51);
  assert.equal(loro.numberOfChannels, 2);
  // Center folds equally to Lo and Ro at Math.SQRT1_2 (~0.7071), LFE excluded
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    maxErr = Math.max(maxErr, Math.abs(loro.getChannelData(0)[i] - cTone[i] * Math.SQRT1_2));
    maxErr = Math.max(maxErr, Math.abs(loro.getChannelData(1)[i] - cTone[i] * Math.SQRT1_2));
  }
  assert.ok(maxErr < 1e-6);
});

test("V24-3: downmixLtRt produces phase-shifted Dolby matrix stereo from 5.1 surround", () => {
  const n = 4800;
  const zero = new Float32Array(n);
  const lsTone = sine(1000, 0.4, n);
  const buf51 = mkBuf([zero, zero, zero, zero, lsTone, zero], 48000);
  const ltrt = downmixLtRt(buf51);
  assert.equal(ltrt.numberOfChannels, 2);
  // Lt gets -0.866 * Ls_90, Rt gets +0.5 * Ls_90 -> Lt RMS > Rt RMS and opposite polarity
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const rLt = rms(ltrt.getChannelData(0));
  const rRt = rms(ltrt.getChannelData(1));
  assert.ok(rLt > rRt * 1.5, `Expected Lt RMS (${rLt}) > 1.5x Rt RMS (${rRt})`);
});

test("V24-3: runDownmixQcSuite detects mono-collapse and phase cancellation with alert log", () => {
  const sr = 48000;
  const n = sr; // 1 second
  // Anti-phase stereo (L = +sine, R = -sine) => total mono collapse!
  const L = sine(440, 0.5, n, sr, 0);
  const R = sine(440, 0.5, n, sr, Math.PI);
  const badRes = runDownmixQcSuite(mkBuf([L, R], sr));
  assert.equal(badRes.passed, false);
  assert.ok(badRes.monoCollapseAlerts.length > 0, "Expected mono-collapse alerts for inverted stereo");
  assert.ok(badRes.monoDropDb > 10);
  assert.ok(badRes.correlation < -0.9);

  // Clean in-phase stereo => passes with 0 alerts
  const goodRes = runDownmixQcSuite(mkBuf([L, L], sr));
  assert.equal(goodRes.passed, true);
  assert.equal(goodRes.monoCollapseAlerts.length, 0);
  assert.ok(goodRes.correlation > 0.99);
  assert.ok(Number.isFinite(goodRes.loRo.integratedLUFS));
  assert.ok(Number.isFinite(goodRes.ltRt.integratedLUFS));
  assert.ok(Number.isFinite(goodRes.mono.integratedLUFS));
});
