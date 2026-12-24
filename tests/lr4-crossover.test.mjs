import { test } from "node:test";
import assert from "node:assert/strict";
import { lr4BandResponses, lr4SumResponseDb, cmagDb } from "../src/analysis.js";

for (const sr of [44100, 48000, 96000]) {
  for (const [lowX, highX] of [[250, 3200], [120, 4000], [400, 2000]]) {
    test("LR4 3-band crossover sums near flat at " + sr + " Hz (" + lowX + "/" + highX + ")", () => {
      const freqs = [];
      for (let f = 20; f <= Math.min(20000, sr * 0.45); f *= 1.03) freqs.push(f);
      const sum = lr4SumResponseDb(freqs, sr, lowX, highX);
      let maxDev = 0;
      for (const db of sum) maxDev = Math.max(maxDev, Math.abs(db));
      assert.ok(maxDev < 1.0, "max deviation " + maxDev.toFixed(3) + " dB");
    });
  }
}

test("LR4 bands are ~6 dB down at their crossover frequencies and reject the opposite band", () => {
  const sr = 48000;
  const atLow = lr4BandResponses(250, sr);
  assert.ok(Math.abs(cmagDb(atLow.low) + 6.02) < 0.1, "low at fx " + cmagDb(atLow.low));
  assert.ok(Math.abs(cmagDb(atLow.mid) + 6.02) < 0.1, "mid at fx " + cmagDb(atLow.mid));
  const atHigh = lr4BandResponses(3200, sr);
  assert.ok(Math.abs(cmagDb(atHigh.high) + 6.02) < 0.1);
  assert.ok(cmagDb(lr4BandResponses(30, sr).high) < -60);
  assert.ok(cmagDb(lr4BandResponses(16000, sr).low) < -60);
});
