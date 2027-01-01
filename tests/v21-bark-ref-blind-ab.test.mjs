import test from "node:test";
import assert from "node:assert/strict";
import {
  computeBarkSpectralMatch,
  BlindABSession,
  binomialPValue,
} from "../src/analysis/bark-ref-match.js";

test("V21-4: computeBarkSpectralMatch computes level-invariant 24-band Bark delta, 6-band EQ moves & LUFS trim", () => {
  const sr = 48000, N = 16384;
  const mix = new Float32Array(N);
  const ref = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    // Mix is bass-heavy (120 Hz); Ref is brighter (3500 Hz) and ~6 dB louder overall
    mix[i] = 0.25 * Math.sin(2 * Math.PI * 120 * i / sr) + 0.04 * Math.sin(2 * Math.PI * 3500 * i / sr);
    ref[i] = 0.16 * Math.sin(2 * Math.PI * 120 * i / sr) + 0.35 * Math.sin(2 * Math.PI * 3500 * i / sr);
  }
  const mixBuf = { sampleRate: sr, length: N, numberOfChannels: 1, getChannelData: () => mix };
  const refBuf = { sampleRate: sr, length: N, numberOfChannels: 1, getChannelData: () => ref };

  const match = computeBarkSpectralMatch(mixBuf, refBuf, { amount: 0.75, maxMoveDb: 6 });
  assert.equal(match.barkDeltaDb.length, 24);
  assert.equal(match.eqBands.length, 6);
  // Every EQ move is bounded to [-6, +6]
  for (const b of match.eqBands) {
    assert.ok(b.gainDb >= -6.01 && b.gainDb <= 6.01, "Bounded move: " + b.gainDb);
  }
  // High-mid band (3.5 kHz) should boost, low band (120 Hz) should cut relative to each other
  const lowBand = match.eqBands.find((b) => b.id === "low");
  const hiMidBand = match.eqBands.find((b) => b.id === "highMid");
  assert.ok(hiMidBand.gainDb > lowBand.gainDb, "Should tilt brighter toward bright reference");
  assert.ok(Number.isFinite(match.refTrimDb), "Finite loudness-match trim dB");
});

test("V21-4: BlindABSession hides Mix/Ref assignment, normalizes loudness gain & computes exact binomial p-value", () => {
  const sess = new BlindABSession({ mixLufs: -14.2, refLufs: -8.2, seed: 42 });
  const r1 = sess.startRound();
  assert.ok(r1.activeSlot === "A" || r1.activeSlot === "B");
  assert.equal(r1.revealed, false);

  // Loudness trim should attenuate the louder reference by ~ -6 dB
  const gainA = sess.getSlotGainLinear("A");
  const gainB = sess.getSlotGainLinear("B");
  const refGain = sess.getHiddenMapping().A === "ref" ? gainA : gainB;
  const mixGain = sess.getHiddenMapping().A === "mix" ? gainA : gainB;
  assert.ok(Math.abs(mixGain - 1.0) < 1e-6);
  assert.ok(Math.abs(20 * Math.log10(refGain) - (-6.0)) < 0.05, "Ref trimmed by -6 dB");

  // Run 8 perfect blind rounds -> p-value = 1/256 < 0.01
  for (let i = 0; i < 8; i++) {
    if (i > 0) sess.startRound();
    const map = sess.getHiddenMapping();
    const mixSlot = map.A === "mix" ? "A" : "B";
    sess.submitGuess({ preferredSlot: mixSlot, mixSlotGuess: mixSlot });
  }
  const summary = sess.getSummary();
  assert.equal(summary.rounds, 8);
  assert.equal(summary.correctIdentifications, 8);
  assert.ok(summary.pValue < 0.01, "8/8 correct p-value should be < 0.01, got " + summary.pValue);
  assert.ok(Math.abs(binomialPValue(8, 8) - (1 / 256)) < 1e-9);
});
