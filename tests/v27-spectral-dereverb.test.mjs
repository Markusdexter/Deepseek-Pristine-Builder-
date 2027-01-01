import test from "node:test";
import assert from "node:assert/strict";
import { applySpectralDereverb, estimateReverbReductionDb } from "../src/dsp/spectral-dereverb.js";

test("V27-2: applySpectralDereverb attenuates synthetic room tail by >= 6 dB while preserving dry burst", () => {
  const sr = 48000;
  const n = sr; // 1.0 second
  const sig = new Float32Array(n);
  // 0..80 ms: dry percussive tone burst
  const burstEnd = Math.round(sr * 0.08);
  for (let i = 0; i < burstEnd; i++) {
    const env = Math.sin(Math.PI * i / burstEnd);
    sig[i] = 0.7 * env * (Math.sin(2 * Math.PI * 500 * i / sr) + 0.5 * Math.sin(2 * Math.PI * 1300 * i / sr));
  }
  // 80..600 ms: late reverb tail decaying exponentially from same frequencies
  for (let i = burstEnd; i < Math.round(sr * 0.6); i++) {
    const t = (i - burstEnd) / sr;
    const decay = 0.22 * Math.exp(-t / 0.18);
    sig[i] = decay * (Math.sin(2 * Math.PI * 500 * i / sr + 0.7) + 0.5 * Math.sin(2 * Math.PI * 1300 * i / sr + 1.3));
  }

  const out = applySpectralDereverb(sig, sr, { strength: 0.9, tailMs: 220, floorDb: -24, dryWet: 1.0 });
  assert.equal(out.length, sig.length);

  // Tail energy (150ms..450ms) should be attenuated >= 6 dB
  const redDb = estimateReverbReductionDb(sig, out, Math.round(sr * 0.15), Math.round(sr * 0.45));
  assert.ok(redDb >= 6.0, `Expected >= 6 dB tail attenuation, got ${redDb.toFixed(2)} dB`);

  // Dry burst peak (0..80ms) should stay preserved within 2 dB
  let pkIn = 0, pkOut = 0;
  for (let i = 0; i < burstEnd; i++) {
    pkIn = Math.max(pkIn, Math.abs(sig[i]));
    pkOut = Math.max(pkOut, Math.abs(out[i]));
  }
  const attackLossDb = 20 * Math.log10(pkIn / Math.max(1e-9, pkOut));
  assert.ok(attackLossDb < 2.0, `Attack transient lost ${attackLossDb.toFixed(2)} dB`);
});

test("V27-2: applySpectralDereverb handles bypass and empty buffers cleanly", () => {
  const empty = applySpectralDereverb(new Float32Array(0), 48000);
  assert.equal(empty.length, 0);

  const sr = 48000;
  const sig = new Float32Array(2048);
  for (let i = 0; i < sig.length; i++) sig[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
  const bypass = applySpectralDereverb(sig, sr, { strength: 0, dryWet: 1 });
  let maxErr = 0;
  for (let i = 0; i < sig.length; i++) maxErr = Math.max(maxErr, Math.abs(bypass[i] - sig[i]));
  assert.ok(maxErr < 1e-6);
});
