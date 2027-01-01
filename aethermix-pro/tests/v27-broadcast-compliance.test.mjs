import test from "node:test";
import assert from "node:assert/strict";
import {
  BROADCAST_STANDARDS,
  auditBroadcastCompliance,
  autoFixBroadcastCompliance
} from "../src/broadcast-compliance.js";

function makeStereoBuffer(amp = 0.85, sr = 48000, durSec = 1.2) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = amp * (0.7 * Math.sin(2 * Math.PI * 440 * i / sr) + 0.3 * Math.sin(2 * Math.PI * 1000 * i / sr));
    L[i] = s;
    R[i] = s * 0.98;
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V27-4: BROADCAST_STANDARDS defines exact targets and tolerances for EBU R128, ATSC A/85, ARIB TR-B32, OP-59", () => {
  assert.equal(BROADCAST_STANDARDS.EBU_R128.targetLufs, -23.0);
  assert.equal(BROADCAST_STANDARDS.EBU_R128.toleranceLu, 0.5);
  assert.equal(BROADCAST_STANDARDS.EBU_R128.maxTruePeakDbTP, -1.0);

  assert.equal(BROADCAST_STANDARDS.ATSC_A85.targetLufs, -24.0);
  assert.equal(BROADCAST_STANDARDS.ATSC_A85.toleranceLu, 2.0);
  assert.equal(BROADCAST_STANDARDS.ATSC_A85.maxTruePeakDbTP, -2.0);

  assert.equal(BROADCAST_STANDARDS.ARIB_TR_B32.targetLufs, -24.0);
  assert.equal(BROADCAST_STANDARDS.ARIB_TR_B32.toleranceLu, 1.0);
  assert.equal(BROADCAST_STANDARDS.ARIB_TR_B32.maxTruePeakDbTP, -1.0);

  assert.equal(BROADCAST_STANDARDS.OP_59.targetLufs, -24.0);
  assert.equal(BROADCAST_STANDARDS.OP_59.toleranceLu, 1.0);
  assert.equal(BROADCAST_STANDARDS.OP_59.maxTruePeakDbTP, -2.0);
});

test("V27-4: auditBroadcastCompliance detects non-compliant hot master and autoFixBroadcastCompliance passes all 4 specs", () => {
  const hot = makeStereoBuffer(0.95);
  const before = auditBroadcastCompliance(hot, "EBU_R128");
  assert.equal(before.compliant, false);
  assert.ok(before.violations.length >= 1);

  for (const id of Object.keys(BROADCAST_STANDARDS)) {
    const res = autoFixBroadcastCompliance(hot, id);
    assert.equal(res.after.compliant, true, `${id} failed compliance after auto-fix: ${JSON.stringify(res.after)}`);
    assert.ok(Math.abs(res.after.measuredLufs - BROADCAST_STANDARDS[id].targetLufs) <= BROADCAST_STANDARDS[id].toleranceLu);
    assert.ok(res.after.measuredTruePeakDbTP <= BROADCAST_STANDARDS[id].maxTruePeakDbTP + 0.05);
  }
});

test("V27-4: autoFixBroadcastCompliance boosts quiet audio with transient spike without breaching True Peak ceiling", () => {
  const quiet = makeStereoBuffer(0.03);
  // Inject a sharp transient spike
  quiet.getChannelData(0)[10000] = 0.8;
  quiet.getChannelData(1)[10000] = 0.8;

  const res = autoFixBroadcastCompliance(quiet, "OP_59");
  assert.equal(res.after.compliant, true, `OP_59 quiet+spike failed: ${JSON.stringify(res.after)}`);
  assert.ok(res.after.measuredTruePeakDbTP <= -2.0 + 0.05);
});
