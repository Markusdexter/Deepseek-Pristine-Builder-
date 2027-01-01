import test from "node:test";
import assert from "node:assert/strict";
import {
  bilinearMorphValue,
  MacroMorphPad,
  MAX_MACRO_PARAMS
} from "../src/macro-morph-pad.js";

test("V24-4: bilinearMorphValue matches all 4 corners and exact center average", () => {
  const c = { nw: 0, ne: 10, sw: 20, se: 30 };
  assert.equal(bilinearMorphValue(c, 0, 0), 0);
  assert.equal(bilinearMorphValue(c, 1, 0), 10);
  assert.equal(bilinearMorphValue(c, 0, 1), 20);
  assert.equal(bilinearMorphValue(c, 1, 1), 30);
  assert.equal(bilinearMorphValue(c, 0.5, 0.5), 15);
});

test("V24-4: MacroMorphPad enforces 8-parameter limit and computes morphed values", () => {
  const pad = new MacroMorphPad();
  for (let i = 0; i < MAX_MACRO_PARAMS; i++) {
    pad.bindParameter({
      id: "p" + i,
      label: "Param " + i,
      corners: { nw: 0, ne: 10 * (i + 1), sw: -5, se: 5 }
    });
  }
  assert.throws(() => pad.bindParameter({ id: "p8", corners: { nw: 0, ne: 1, sw: 0, se: 1 } }), RangeError);

  const vals = pad.setPosition(1, 0);
  assert.equal(vals.p0, 10);
  assert.equal(vals.p7, 80);
});

test("V24-4: MacroMorphPad records automation keyframes, interpolates playback, and exports lanes", () => {
  const pad = new MacroMorphPad();
  pad.bindParameter({ id: "airDb", label: "Air Shelf", corners: { nw: 0, ne: 4, sw: 0, se: 4 } });
  pad.bindParameter({ id: "width", label: "Stereo Width", corners: { nw: 100, ne: 100, sw: 140, se: 140 } });

  pad.startRecording();
  pad.setPosition(0, 0, 0.0);
  pad.setPosition(1, 0.5, 2.0);
  pad.setPosition(0.5, 1.0, 4.0);
  pad.stopRecording();

  assert.equal(pad.getKeyframes().length, 3);
  const mid = pad.evaluateAtTime(1.0);
  assert.ok(Math.abs(mid.x - 0.5) < 1e-6);
  assert.ok(Math.abs(mid.y - 0.25) < 1e-6);
  assert.ok(Math.abs(mid.values.airDb - 2.0) < 1e-6);
  assert.ok(Math.abs(mid.values.width - 110.0) < 1e-6);

  const lanes = pad.exportAutomationLanes();
  assert.equal(lanes.xLane.length, 3);
  assert.equal(lanes.parameterLanes.airDb.length, 3);
});
