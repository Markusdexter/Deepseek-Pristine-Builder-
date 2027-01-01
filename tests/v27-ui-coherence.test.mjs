import test from "node:test";
import assert from "node:assert/strict";
import {
  STUDIO_CATEGORIES,
  classifyPanelCategory,
  detectRectOverlaps
} from "../src/ui-coherence.js";

test("V27-UI: classifyPanelCategory maps v2.x studio panels into clean functional categories", () => {
  assert.equal(STUDIO_CATEGORIES.length, 5);
  assert.equal(classifyPanelCategory("v27ChordKeyPanel", "Chord & Key"), "analysis");
  assert.equal(classifyPanelCategory("v27BroadcastPanel", "Broadcast Loudness"), "analysis");
  assert.equal(classifyPanelCategory("v27DereverbPanel", "Spectral De-Reverb"), "mastering");
  assert.equal(classifyPanelCategory("v27SpatialPannerPanel", "3D Spatial Object Panner"), "mastering");
  assert.equal(classifyPanelCategory("v26BinauralHrtfPanel", "Binaural HRTF"), "mastering");
  assert.equal(classifyPanelCategory("v27MixNotesPanel", "Mix Notes"), "session");
  assert.equal(classifyPanelCategory("v26AdmBwfPanel", "ADM BWF"), "session");
  assert.equal(classifyPanelCategory("v26CompingPanel", "Comping Lanes"), "mixing");
});

test("V27-UI: detectRectOverlaps returns 0 for clean non-overlapping grid and flags overlapping boxes", () => {
  const clean = [
    { id: "a", left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200 },
    { id: "b", left: 416, top: 0, right: 816, bottom: 200, width: 400, height: 200 },
    { id: "c", left: 0, top: 216, right: 400, bottom: 416, width: 400, height: 200 }
  ];
  assert.equal(detectRectOverlaps(clean).length, 0);

  const overlapping = [
    { id: "a", left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200 },
    { id: "b", left: 350, top: 150, right: 750, bottom: 350, width: 400, height: 200 }
  ];
  const hits = detectRectOverlaps(overlapping);
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0], ["a", "b"]);
});
