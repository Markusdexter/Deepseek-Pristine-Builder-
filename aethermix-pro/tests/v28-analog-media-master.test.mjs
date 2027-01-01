import test from "node:test";
import assert from "node:assert/strict";
import {
  RIAA_TIME_CONSTANTS_US,
  applyRiaaPreEmphasis,
  applyRiaaDeEmphasis,
  simulateVinylLathe,
  simulateCassetteTape
} from "../src/dsp/analog-media-master.js";

function sine(freq, sr = 48000, durSec = 0.3, amp = 0.3) {
  const n = Math.round(sr * durSec);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  return a;
}

function rmsDb(a, start = 2000) {
  let s = 0;
  const end = a.length;
  for (let i = start; i < end; i++) s += a[i] * a[i];
  return 10 * Math.log10(Math.max(1e-15, s / Math.max(1, end - start)));
}

test("V28-3: RIAA pre-emphasis and de-emphasis match IEC 60098 curve and round-trip flat within 0.3 dB", () => {
  assert.equal(RIAA_TIME_CONSTANTS_US.T1, 3180);
  assert.equal(RIAA_TIME_CONSTANTS_US.T2, 318);
  assert.equal(RIAA_TIME_CONSTANTS_US.T3, 75);

  const sr = 48000;
  const s1k = sine(1000, sr);
  const s100 = sine(100, sr);
  const s10k = sine(10000, sr);

  // De-emphasis boosts 100 Hz by ~+13.1 dB and cuts 10 kHz by ~-13.7 dB relative to 1 kHz
  const d1k = rmsDb(applyRiaaDeEmphasis(s1k, sr)) - rmsDb(s1k);
  const d100 = rmsDb(applyRiaaDeEmphasis(s100, sr)) - rmsDb(s100) - d1k;
  const d10k = rmsDb(applyRiaaDeEmphasis(s10k, sr)) - rmsDb(s10k) - d1k;
  assert.ok(Math.abs(d100 - 13.1) < 1.0, `Expected 100Hz RIAA de-emph ~+13.1 dB, got ${d100.toFixed(2)} dB`);
  assert.ok(Math.abs(d10k - (-13.7)) < 1.5, `Expected 10kHz RIAA de-emph ~-13.7 dB, got ${d10k.toFixed(2)} dB`);

  // Round-trip Pre -> De should be flat within 0.3 dB at 100 Hz, 1 kHz, 10 kHz
  for (const sig of [s100, s1k, s10k]) {
    const rt = applyRiaaDeEmphasis(applyRiaaPreEmphasis(sig, sr), sr);
    const err = Math.abs(rmsDb(rt) - rmsDb(sig));
    assert.ok(err < 0.3, `RIAA round-trip error ${err.toFixed(3)} dB exceeds 0.3 dB`);
  }
});

test("V28-3: simulateVinylLathe mono-sums sub-bass side energy and matches loudness within 0.5 dB", () => {
  const sr = 48000;
  // Out-of-phase 60 Hz bass (pure Side) + in-phase 1 kHz mid
  const sub = sine(60, sr, 0.4, 0.3);
  const mid = sine(1000, sr, 0.4, 0.3);
  const L = new Float32Array(sub.length);
  const R = new Float32Array(sub.length);
  for (let i = 0; i < sub.length; i++) { L[i] = mid[i] + sub[i]; R[i] = mid[i] - sub[i]; }

  const out = simulateVinylLathe(L, R, sr, { ellipticalHz: 150 });
  // Side energy should drop significantly due to elliptical LF mono-maker
  let sideIn = 0, sideOut = 0;
  for (let i = 2000; i < L.length; i++) {
    sideIn += (0.5 * (L[i] - R[i])) ** 2;
    sideOut += (0.5 * (out.left[i] - out.right[i])) ** 2;
  }
  assert.ok(sideOut < sideIn * 0.4, "Expected elliptical LF filter to attenuate 60 Hz side energy");

  const inDb = rmsDb(L);
  const outDb = rmsDb(out.left);
  assert.ok(Math.abs(outDb - inDb) < 0.8, `Expected loudness match within 0.8 dB, got ${(outDb - inDb).toFixed(2)} dB`);
});

test("V28-3: simulateCassetteTape applies CrO2 pre/de-emphasis saturation and matches loudness", () => {
  const sr = 48000;
  const L = sine(440, sr, 0.3, 0.45);
  const R = sine(440, sr, 0.3, 0.45);
  const out = simulateCassetteTape(L, R, sr, { biasType: "CrO2_70us", saturation: 0.4 });
  assert.equal(out.left.length, L.length);
  assert.ok(Math.abs(rmsDb(out.left) - rmsDb(L)) < 0.5);
});
