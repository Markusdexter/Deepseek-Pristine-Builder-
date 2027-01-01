import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeBarkCollision,
  applyDynamicDemasking
} from "../src/dsp/demasking-autoeq.js";

function sine(freq, amp, n, sr = 48000) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  return a;
}

test("V26-3: analyzeBarkCollision identifies overlapping frequency bands between vocal and instrument", () => {
  const sr = 48000, n = 9600;
  // Both vocal and instrument clash strongly at 1500 Hz
  const vocal = sine(1500, 0.45, n, sr);
  const inst = sine(1500, 0.55, n, sr);
  const res = analyzeBarkCollision(vocal, inst, sr, { maxCutDb: 6, maxBands: 4 });
  assert.ok(res.cuts.length >= 1, "Expected at least 1 colliding band near 1500 Hz");
  assert.ok(res.cuts.some((c) => c.centerHz >= 1200 && c.centerHz <= 2000),
    `Expected cut near 1500 Hz, got ${JSON.stringify(res.cuts)}`);
  assert.ok(res.cuts.every((c) => c.cutDb <= 0 && c.cutDb >= -6));
});

test("V26-3: applyDynamicDemasking carves colliding band energy & reduces vocal-instrument masking", () => {
  const sr = 48000, n = 9600;
  const vocal = sine(1500, 0.4, n, sr);
  const inst = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    inst[i] = 0.5 * Math.sin(2 * Math.PI * 1500 * i / sr) + 0.3 * Math.sin(2 * Math.PI * 250 * i / sr);
  }
  const out = applyDynamicDemasking(vocal, inst, sr, { maxCutDb: 6, sensitivity: 1.0 });
  assert.equal(out.output.length, n);
  assert.ok(out.cuts.length >= 1);
  assert.ok(out.afterMaskingDb < out.beforeMaskingDb,
    `Expected masking to decrease: before=${out.beforeMaskingDb} after=${out.afterMaskingDb}`);
});
