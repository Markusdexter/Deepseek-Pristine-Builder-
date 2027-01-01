import test from "node:test";
import assert from "node:assert/strict";
import {
  STEM_ROLE_TARGETS,
  optimizeStemBalance
} from "../src/stem-loudness-optimizer.js";

function makeToneBuf(freq, amp, sr = 48000, durSec = 1.0) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = amp * Math.sin(2 * Math.PI * freq * i / sr);
    L[i] = s; R[i] = s;
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V29-3: optimizeStemBalance balances mismatched stems to role targets and hits master LUFS + TP ceiling", () => {
  assert.ok(STEM_ROLE_TARGETS.vocals && STEM_ROLE_TARGETS.drums && STEM_ROLE_TARGETS.bass);
  const stems = [
    { name: "Lead Vox", role: "vocals", buffer: makeToneBuf(600, 0.04) }, // way too quiet
    { name: "Sub Bass", role: "bass",   buffer: makeToneBuf(90, 0.70) },  // way too loud
    { name: "Synth Pad", role: "music", buffer: makeToneBuf(330, 0.25) }
  ];

  const res = optimizeStemBalance(stems, { masterTargetLufs: -14.0, ceilingDb: -1.0 });
  assert.equal(res.stemReports.length, 3);
  // Vocal stem should get positive gain trim; hot bass stem should get negative trim
  assert.ok(res.stemReports[0].appliedGainDb > 3, `Expected vocal boost, got ${res.stemReports[0].appliedGainDb} dB`);
  assert.ok(res.stemReports[1].appliedGainDb < -3, `Expected bass cut, got ${res.stemReports[1].appliedGainDb} dB`);
  // Combined master bus should land near -14.0 ± 0.6 LUFS and <= -1.0 dBTP
  assert.ok(Math.abs(res.masterAfterLufs - (-14.0)) <= 0.6, `Expected master -14 ± 0.6 LUFS, got ${res.masterAfterLufs}`);
  assert.ok(res.masterAfterTruePeakDb <= -1.0 + 0.05, `Expected TP <= -1.0, got ${res.masterAfterTruePeakDb}`);
});
