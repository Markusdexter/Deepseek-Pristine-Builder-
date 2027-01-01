import test from "node:test";
import assert from "node:assert/strict";
import {
  TRANSLATION_PROFILES,
  simulateTranslation,
  runTranslationReport
} from "../src/analysis/translation-sim.js";

function makeTestMix(sr = 48000, n = 4800) {
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sub = 0.4 * Math.sin(2 * Math.PI * 60 * i / sr);
    const mid = 0.3 * Math.sin(2 * Math.PI * 1000 * i / sr);
    const hi = 0.15 * Math.sin(2 * Math.PI * 6000 * i / sr);
    L[i] = sub + mid + hi;
    R[i] = sub + mid * 0.9 - hi * 0.5;
  }
  return { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V25-3: TRANSLATION_PROFILES defines all 5 calibrated environments", () => {
  const ids = Object.keys(TRANSLATION_PROFILES);
  for (const id of ["car", "phone", "club", "nearfield", "earbuds"]) {
    assert.ok(ids.includes(id), "Missing profile " + id);
  }
});

test("V25-3: smartphone profile folds to mono and strongly attenuates 60 Hz sub-bass", () => {
  const sr = 48000, n = 4800;
  const sub = new Float32Array(n);
  for (let i = 0; i < n; i++) sub[i] = 0.6 * Math.sin(2 * Math.PI * 60 * i / sr);
  const buf = { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: () => sub };

  const phone = simulateTranslation(buf, "phone");
  const club = simulateTranslation(buf, "club");
  // Phone should lose substantial energy on 60 Hz sub compared to Club PA
  assert.ok(phone.rmsDeltaDb < club.rmsDeltaDb - 10,
    `Expected phone delta (${phone.rmsDeltaDb}) << club delta (${club.rmsDeltaDb})`);
  // Phone output L and R are identical (mono)
  const oL = phone.buffer.getChannelData(0), oR = phone.buffer.getChannelData(1);
  assert.equal(oL[100], oR[100]);
});

test("V25-3: runTranslationReport scores all 5 profiles and identifies weakest environment", () => {
  const rep = runTranslationReport(makeTestMix());
  assert.equal(rep.profiles.length, 5);
  assert.ok(rep.averageScore >= 0 && rep.averageScore <= 100);
  assert.ok(typeof rep.weakestProfile === "string" && rep.weakestProfile.length > 0);
});
