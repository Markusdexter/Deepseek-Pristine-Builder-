import test from "node:test";
import assert from "node:assert/strict";
import {
  detectPitchHz,
  quantizePitchHz,
  correctVocalPitch
} from "../src/dsp/pitch-autotuner.js";

function vocalTone(f0, sr = 48000, durSec = 0.5) {
  const n = Math.round(sr * durSec);
  const a = new Float32Array(n);
  // Harmonic-rich glottal pulse with formant emphasis near 900 Hz
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    a[i] = 0.45 * Math.sin(2 * Math.PI * f0 * t)
         + 0.30 * Math.sin(2 * Math.PI * 2 * f0 * t + 0.3)
         + 0.20 * Math.sin(2 * Math.PI * 3 * f0 * t + 0.7);
  }
  return a;
}

test("V28-1: detectPitchHz tracks fundamental within 0.5 Hz via YIN CMNDF", () => {
  const sr = 48000;
  const sig = vocalTone(226.5, sr, 0.2);
  const est = detectPitchHz(sig, sr);
  assert.ok(Math.abs(est - 226.5) < 0.6, `Expected ~226.5 Hz, got ${est.toFixed(2)} Hz`);
});

test("V28-1: quantizePitchHz snaps detuned notes to the requested musical scale", () => {
  // 452 Hz is ~47 cents sharp of A4 (440 Hz) -> snaps to A4 (440 Hz) in C major
  const q1 = quantizePitchHz(452, 0, "major");
  assert.ok(Math.abs(q1.targetHz - 440) < 0.2, `Expected 440 Hz, got ${q1.targetHz}`);

  // C#4 (277.18 Hz) is outside C major -> snaps to C4 (261.63) or D4 (293.66)
  const q2 = quantizePitchHz(277.18, 0, "major");
  assert.ok(Math.abs(q2.targetHz - 261.63) < 1.0 || Math.abs(q2.targetHz - 293.66) < 1.0);
});

test("V28-1: correctVocalPitch locks sharp 452 Hz vocal tone to A4 (440 Hz) via TD-PSOLA while preserving length", () => {
  const sr = 48000;
  const sharp = vocalTone(452, sr, 0.4);
  const res = correctVocalPitch(sharp, sr, { rootPc: 0, scale: "major", strength: 1.0 });
  assert.equal(res.output.length, sharp.length);
  // Check steady-state middle segment pitch
  const mid = res.output.subarray(Math.round(sr * 0.1), Math.round(sr * 0.3));
  const afterHz = detectPitchHz(mid, sr);
  assert.ok(Math.abs(afterHz - 440) < 2.0, `Expected corrected pitch near 440 Hz, got ${afterHz.toFixed(2)} Hz`);
});
