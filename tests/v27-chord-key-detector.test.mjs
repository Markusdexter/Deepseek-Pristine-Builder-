import test from "node:test";
import assert from "node:assert/strict";
import {
  computeChromagram,
  detectKeyAndScale,
  detectChordProgression,
  detectHarmonicClashes
} from "../src/analysis/chord-key-detector.js";

function chordSignal(freqs, sr = 48000, durSec = 0.6) {
  const n = Math.round(sr * durSec);
  const a = new Float32Array(n);
  const g = 0.6 / freqs.length;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const f of freqs) s += Math.sin(2 * Math.PI * f * i / sr);
    a[i] = s * g;
  }
  return a;
}

test("V27-1: computeChromagram & detectKeyAndScale identify C major triad and A minor triad accurately", () => {
  // C major: C4 (261.63), E4 (329.63), G4 (392.00)
  const cMaj = chordSignal([261.63, 329.63, 392.00]);
  const chroma = computeChromagram(cMaj, 48000);
  assert.equal(chroma.length, 12);
  // C=0, E=4, G=7 should be top 3 pitch classes
  assert.ok(chroma[0] > 0.2 && chroma[4] > 0.2 && chroma[7] > 0.2);

  const keyC = detectKeyAndScale(cMaj, 48000);
  assert.equal(keyC.key, "C major");

  // A minor: A3 (220), C4 (261.63), E4 (329.63)
  const aMin = chordSignal([220.0, 261.63, 329.63]);
  const keyAm = detectKeyAndScale(aMin, 48000);
  assert.equal(keyAm.key, "A minor");
});

test("V27-1: detectChordProgression tracks chord changes across time windows", () => {
  const sr = 48000;
  const c = chordSignal([261.63, 329.63, 392.00], sr, 0.5);
  const g = chordSignal([196.00, 246.94, 293.66], sr, 0.5);
  const full = new Float32Array(c.length + g.length);
  full.set(c, 0);
  full.set(g, c.length);
  const prog = detectChordProgression(full, sr, 0.5);
  assert.equal(prog.length, 2);
  assert.equal(prog[0].chord, "C");
  assert.equal(prog[1].chord, "G");
});

test("V27-1: detectHarmonicClashes flags semitone clash (C vs C#) and passes consonant fifth (C vs G)", () => {
  const cTone = chordSignal([261.63], 48000, 0.5);
  const csTone = chordSignal([277.18], 48000, 0.5);
  const gTone = chordSignal([392.00], 48000, 0.5);

  const clash = detectHarmonicClashes(cTone, csTone, 48000);
  assert.ok(clash.clashes.length >= 1, "Expected semitone clash warning for C vs C#");
  assert.equal(clash.clashes[0].interval, "minor-2nd");

  const clean = detectHarmonicClashes(cTone, gTone, 48000);
  assert.equal(clean.clashes.length, 0);
});
