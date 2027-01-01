import test from "node:test";
import assert from "node:assert/strict";
import {
  blendReferenceCurves,
  smoothBarkCurve,
  computeMultiRefMatchCurve,
  SpectralMatchBlender
} from "../src/analysis/spectral-match-blender.js";

function sineBuf(freq, amp = 0.4, sr = 48000, durSec = 0.5) {
  const n = Math.round(sr * durSec);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  return { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: () => a };
}

test("V24-1: blendReferenceCurves normalizes weights across up to 3 references", () => {
  const a = new Array(24).fill(-20);
  const b = new Array(24).fill(-10);
  const c = new Array(24).fill(-30);
  const blended = blendReferenceCurves([
    { curveDb: a, weight: 2 },
    { curveDb: b, weight: 2 },
    { curveDb: c, weight: 0 }
  ]);
  assert.equal(blended.length, 24);
  assert.ok(Math.abs(blended[0] - (-15)) < 1e-6);

  const eq3 = blendReferenceCurves([
    { curveDb: a, weight: 1 },
    { curveDb: b, weight: 1 },
    { curveDb: c, weight: 1 }
  ]);
  assert.ok(Math.abs(eq3[12] - (-20)) < 1e-6);
});

test("V24-1: smoothBarkCurve reduces variance monotonically with higher smoothing", () => {
  const jagged = Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? 6 : -6));
  const sLow = smoothBarkCurve(jagged, 0.2);
  const sHigh = smoothBarkCurve(jagged, 0.9);
  const spread = (arr) => Math.max(...arr) - Math.min(...arr);
  assert.ok(spread(sHigh) < spread(sLow));
  assert.ok(spread(sLow) < spread(jagged));
});

test("V24-1: computeMultiRefMatchCurve generates bounded correction & 6-band EQ recommendations", () => {
  const darkMix = sineBuf(120, 0.4);
  const brightRef = sineBuf(4000, 0.4);
  const midRef = sineBuf(1000, 0.4);
  const res = computeMultiRefMatchCurve(darkMix, [
    { label: "Bright", buffer: brightRef, weight: 0.7 },
    { label: "Mid", buffer: midRef, weight: 0.3 }
  ], { amount: 0.8, smoothing: 0.4, maxBoostDb: 6, maxCutDb: 6 });

  assert.equal(res.targetCurveDb.length, 24);
  assert.equal(res.correctionDb.length, 24);
  assert.ok(res.correctionDb.every((g) => g >= -6.0001 && g <= 6.0001));
  assert.equal(res.eqBands.length, 6);
  // Bright target vs dark mix => high-band correction > low-band correction
  assert.ok(res.correctionDb[18] > res.correctionDb[1]);
});

test("V24-1: SpectralMatchBlender enforces 3-slot cap and recomputes cleanly", () => {
  const blender = new SpectralMatchBlender();
  blender.setReference(0, "Ref A", sineBuf(200), 1.0);
  blender.setReference(1, "Ref B", sineBuf(2000), 0.5);
  blender.setReference(2, "Ref C", sineBuf(6000), 0.5);
  assert.throws(() => blender.setReference(3, "Overflow", sineBuf(1000), 1), RangeError);

  const out = blender.compute(sineBuf(500), { amount: 0.5, smoothing: 0.3 });
  assert.equal(out.activeReferences, 3);
  assert.equal(out.eqBands.length, 6);
  blender.removeReference(2);
  const out2 = blender.compute(sineBuf(500), { amount: 0.5, smoothing: 0.3 });
  assert.equal(out2.activeReferences, 2);
});
