import test from "node:test";
import assert from "node:assert/strict";
import {
  AudioAssertionError,
  assertNoClipping,
  assertPeak,
  assertFrequency,
  assertLufs,
  assertPhaseCorrelation,
  runAudioQaSuite,
} from "../src/audio-assert.js";

function makeBuf(fnL, fnR = fnL, len = 8192, sr = 48000) {
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i < len; i++) { L[i] = fnL(i, sr); R[i] = fnR(i, sr); }
  return { numberOfChannels: 2, length: len, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V20-5: assertNoClipping & assertPeak pass on clean headroom signal and throw AudioAssertionError on clips/NaN", () => {
  const clean = makeBuf((i, sr) => 0.5 * Math.sin(2 * Math.PI * 440 * i / sr));
  const resClip = assertNoClipping(clean);
  assert.equal(resClip.ok, true);
  const resPeak = assertPeak(clean, { channel: 0, maxDb: -5.0, minDb: -7.0 });
  assert.ok(resPeak.peakDb < -5.5 && resPeak.peakDb > -6.5);

  const clipped = makeBuf((i, sr) => 1.2 * Math.sin(2 * Math.PI * 440 * i / sr));
  assert.throws(() => assertNoClipping(clipped), AudioAssertionError);
  assert.throws(() => assertPeak(clean, { channel: 0, maxDb: -10 }), AudioAssertionError);
});

test("V20-5: assertFrequency verifies spectral band energy in dBFS", () => {
  const sub = makeBuf((i, sr) => 0.4 * Math.sin(2 * Math.PI * 55 * i / sr));
  const ok = assertFrequency(sub, { band: [20, 80], minEnergyDb: -18 });
  assert.ok(ok.energyDb > -18);
  assert.throws(() => assertFrequency(sub, { band: [4000, 8000], minEnergyDb: -30 }), AudioAssertionError);
});

test("V20-5: assertLufs, assertPhaseCorrelation & runAudioQaSuite validate complete audio QA profiles", () => {
  const stereo = makeBuf(
    (i, sr) => 0.25 * Math.sin(2 * Math.PI * 440 * i / sr),
    (i, sr) => 0.25 * Math.sin(2 * Math.PI * 440 * i / sr),
    48000, 48000
  );
  const lufsRes = assertLufs(stereo, { minLufs: -20, maxLufs: -10 });
  assert.ok(Number.isFinite(lufsRes.integratedLUFS));
  const corrRes = assertPhaseCorrelation(stereo, { minCorrelation: 0.9 });
  assert.ok(corrRes.correlation > 0.99);

  const inverted = makeBuf(
    (i, sr) => 0.25 * Math.sin(2 * Math.PI * 440 * i / sr),
    (i, sr) => -0.25 * Math.sin(2 * Math.PI * 440 * i / sr),
    4096, 48000
  );
  assert.throws(() => assertPhaseCorrelation(inverted, { minCorrelation: 0.0 }), AudioAssertionError);

  const suite = runAudioQaSuite(stereo, {
    noClipping: true,
    peak: { maxDb: -1.0 },
    frequency: { band: [200, 800], minEnergyDb: -25 },
    lufs: { minLufs: -20, maxLufs: -10 },
    phaseCorrelation: { minCorrelation: 0.5 },
  });
  assert.equal(suite.passed, true);
  assert.equal(suite.results.length, 5);
});
