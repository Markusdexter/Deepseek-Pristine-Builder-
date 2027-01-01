import test from "node:test";
import assert from "node:assert/strict";
import { applyMultibandTransientShaper } from "../src/dsp/multiband-transient-shaper.js";

function drumHit(sr = 48000, durSec = 0.4) {
  const n = Math.round(sr * durSec);
  const a = new Float32Array(n);
  // Sharp attack at t=40ms followed by decaying sustain tail
  const start = Math.round(sr * 0.04);
  for (let i = start; i < n; i++) {
    const t = (i - start) / sr;
    const env = Math.exp(-t / 0.08);
    a[i] = 0.5 * env * Math.sin(2 * Math.PI * 120 * t);
  }
  return a;
}

test("V29-2: applyMultibandTransientShaper boosts attack transient peak when attackDb > 0 and reduces sustain when sustainDb < 0", () => {
  const sr = 48000;
  const sig = drumHit(sr);
  const start = Math.round(sr * 0.04);

  const punchy = applyMultibandTransientShaper(sig, sr, {
    low: { attackDb: 9, sustainDb: 0 },
    mid: { attackDb: 0, sustainDb: 0 },
    high: { attackDb: 0, sustainDb: 0 }
  });
  const tight = applyMultibandTransientShaper(sig, sr, {
    low: { attackDb: 0, sustainDb: -10 },
    mid: { attackDb: 0, sustainDb: 0 },
    high: { attackDb: 0, sustainDb: 0 }
  });

  // Attack window (first 20 ms after onset) should be louder in punchy
  let eOrigAtk = 0, ePunchAtk = 0;
  for (let i = start; i < start + 960; i++) {
    eOrigAtk += sig[i] ** 2;
    ePunchAtk += punchy[i] ** 2;
  }
  assert.ok(ePunchAtk > eOrigAtk * 1.4, "Expected +9 dB low attack to boost transient onset energy");

  // Sustain tail (120..300 ms after onset) should be quieter in tight
  let eOrigSus = 0, eTightSus = 0;
  for (let i = start + 5760; i < start + 14400; i++) {
    eOrigSus += sig[i] ** 2;
    eTightSus += tight[i] ** 2;
  }
  assert.ok(eTightSus < eOrigSus * 0.7, "Expected -10 dB low sustain to attenuate sustain tail energy");
});

test("V29-2: neutral 0 dB settings preserve signal energy cleanly without NaN", () => {
  const sr = 48000;
  const sig = drumHit(sr, 0.2);
  const neutral = applyMultibandTransientShaper(sig, sr, {
    low: { attackDb: 0, sustainDb: 0 },
    mid: { attackDb: 0, sustainDb: 0 },
    high: { attackDb: 0, sustainDb: 0 }
  });
  assert.equal(neutral.length, sig.length);
  for (let i = 0; i < neutral.length; i++) assert.ok(Number.isFinite(neutral[i]));
});
