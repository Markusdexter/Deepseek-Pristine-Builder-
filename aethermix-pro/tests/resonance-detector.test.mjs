import test from "node:test";
import assert from "node:assert/strict";
import { detectLongTermResonances } from "../src/analysis/resonance-detector.js";
import { Biquad } from "../src/dsp/kernels.js";

function makeSeededNoise(n, amp = 0.1, seedInit = 42) {
  const out = new Float32Array(n);
  let s = seedInit >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    out[i] = amp * ((s / 0xffffffff) * 2 - 1);
  }
  return out;
}

function applyPeaking(x, sr, freq, q, gainDb) {
  const bq = new Biquad(sr);
  bq.set("peaking", freq, q, gainDb);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = bq.process(x[i]);
  return y;
}

test("Resonance detector: detects multiple persistent room modes in 12 s noise", () => {
  const sr = 48000;
  const n = sr * 12;
  const sig = makeSeededNoise(n, 0.06, 1001);
  const f1 = 125, f2 = 340, f3 = 820;
  for (let i = 0; i < n; i++) {
    sig[i] += 0.09 * Math.sin((2 * Math.PI * f1 * i) / sr)
            + 0.08 * Math.sin((2 * Math.PI * f2 * i) / sr)
            + 0.07 * Math.sin((2 * Math.PI * f3 * i) / sr);
  }
  const res = detectLongTermResonances(sig, { sampleRate: sr, fftSize: 8192, minProminenceDb: 6 });
  const freqs = res.resonances.map((r) => r.freqHz);
  for (const target of [f1, f2, f3]) {
    assert.ok(freqs.some((f) => Math.abs(f - target) <= 3), `missing mode near ${target} Hz in [${freqs.map((f) => f.toFixed(1)).join(", ")}]`);
  }
});

test("Resonance detector: rejects brief 0.2 s transient tone (not a persistent room mode)", () => {
  const sr = 48000;
  const n = sr * 10;
  const sig = makeSeededNoise(n, 0.08, 2026);
  // Brief 200 ms tone at 500 Hz in the middle
  const start = sr * 4;
  const len = Math.round(sr * 0.2);
  for (let i = 0; i < len; i++) {
    sig[start + i] += 0.15 * Math.sin((2 * Math.PI * 500 * i) / sr);
  }
  const res = detectLongTermResonances(sig, { sampleRate: sr, fftSize: 4096, minProminenceDb: 6, minPersistence: 0.6 });
  const falseHit = res.resonances.find((r) => Math.abs(r.freqHz - 500) < 15);
  assert.equal(falseHit, undefined, `brief 0.2 s burst must not trigger persistent room resonance: ${JSON.stringify(falseHit)}`);
});

test("Resonance detector: estimates Q of a resonant peaking filter and proposes narrow cut", () => {
  const sr = 48000;
  const n = sr * 10;
  const raw = makeSeededNoise(n, 0.08, 777);
  const sig = applyPeaking(raw, sr, 420, 10, 14);
  const res = detectLongTermResonances(sig, { sampleRate: sr, fftSize: 8192, minProminenceDb: 5 });
  assert.ok(res.resonances.length >= 1, "expected resonant peak to be detected");
  const top = res.resonances[0];
  assert.ok(Math.abs(top.freqHz - 420) <= 12, `expected peak near 420 Hz, got ${top.freqHz.toFixed(1)} Hz`);
  assert.ok(top.q >= 4 && top.q <= 25, `expected Q in [4, 25], got ${top.q.toFixed(2)}`);
  assert.ok(top.suggestedCut && top.suggestedCut.gainDb < 0 && top.suggestedCut.gainDb >= -6,
    `expected bounded negative cut, got ${JSON.stringify(top.suggestedCut)}`);
  assert.ok(top.suggestedCut.q >= 3.0, `expected narrow cut Q >= 3.0 per Rule 1.3, got ${top.suggestedCut.q}`);
});

test("Resonance detector: clean flat white noise produces zero false resonances", () => {
  const sr = 48000;
  const sig = makeSeededNoise(sr * 10, 0.1, 999);
  const res = detectLongTermResonances(sig, { sampleRate: sr, fftSize: 4096, minProminenceDb: 6 });
  assert.equal(res.resonances.length, 0, `expected 0 false resonances on flat noise, got ${res.resonances.length}`);
});
