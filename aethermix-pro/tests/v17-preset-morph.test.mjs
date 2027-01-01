/**
 * AetherMix Pro v1.7 Milestone 6 (V17-6) — Continuous Master Preset Morphing &
 * Genre-Target Mix-Bus Calibration Plan Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  CALIBRATION_GENRES,
  morphParameterObjects,
  computeCalibrationPlan,
} from "../src/preset-morph.js";

test("v1.7 M6 (V17-6): morphParameterObjects interpolates nested numeric params and snaps enums at 0.5", () => {
  const a = { gain: 0, eq: { low: -2, high: 4 }, mode: "soft", enabled: false };
  const b = { gain: 6, eq: { low: 2, high: 0 }, mode: "hard", enabled: true };

  const m0 = morphParameterObjects(a, b, 0);
  assert.deepEqual(m0, a);

  const m1 = morphParameterObjects(a, b, 1);
  assert.deepEqual(m1, b);

  const mid = morphParameterObjects(a, b, 0.25);
  assert.ok(Math.abs(mid.gain - 1.5) < 1e-9);
  assert.ok(Math.abs(mid.eq.low - (-1.0)) < 1e-9);
  assert.ok(Math.abs(mid.eq.high - 3.0) < 1e-9);
  assert.equal(mid.mode, "soft");
  assert.equal(mid.enabled, false);

  const hi = morphParameterObjects(a, b, 0.75);
  assert.equal(hi.mode, "hard");
  assert.equal(hi.enabled, true);
});

test("v1.7 M6 (V17-6): computeCalibrationPlan generates bounded, headroom-safe master moves per genre", () => {
  assert.ok(CALIBRATION_GENRES.streaming_pop && CALIBRATION_GENRES.club_edm && CALIBRATION_GENRES.vinyl_master);

  // Quiet, dark, wide-bass mix targeting Streaming Pop (-14 LUFS, -1.0 dBTP)
  const plan = computeCalibrationPlan({
    integratedLufs: -19.0,
    truePeakDbtp: -4.5,
    spectralTiltDb: -2.5,
    lowCorrelation: 0.1,
  }, "streaming_pop");

  assert.equal(plan.genre.id, "streaming_pop");
  assert.ok(plan.moves.limiterDriveDeltaDb > 0 && plan.moves.limiterDriveDeltaDb <= 6, "bounded drive boost");
  assert.equal(plan.moves.ceilingDbtp, -1.0);
  assert.ok(plan.moves.tiltDb > 0, "brightens dark mix");
  assert.ok(plan.moves.bassMonoHz >= 100, "tightens wide sub-bass");
  assert.ok(plan.predictedLufs > -19.0);
  assert.ok(plan.summary.length > 10);
});
