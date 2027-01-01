/**
 * AetherMix Pro v1.6 Milestone 6 — Delivery Spec Audit, Signal Priority Hierarchy Audit (BP-4),
 * Master A/B Snapshot Compare, and Timeline Markers & Zoom Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  DELIVERY_PROFILES,
  auditDeliveryCompliance,
  auditSignalHierarchy,
} from "../src/analysis/delivery-audit.js";
import {
  MasterABManager,
  TimelineMarkerZoomManager,
} from "../src/v16-studio-ux-core.js";

test("v1.6 M6: auditDeliveryCompliance returns PASS/FAIL per rule for Spotify, Broadcast R128 & Vinyl", () => {
  assert.ok(DELIVERY_PROFILES.spotify && DELIVERY_PROFILES.broadcast_r128 && DELIVERY_PROFILES.vinyl);

  // Compliant Spotify master
  const goodSpotify = auditDeliveryCompliance({
    integratedLufs: -14.1,
    truePeakDbtp: -1.2,
    lraLu: 7.5,
    minCorrelation: 0.45,
    crestDb: 9.0,
  }, "spotify");
  assert.equal(goodSpotify.passed, true);
  assert.equal(goodSpotify.failCount, 0);
  assert.ok(goodSpotify.passCount >= 3);

  // Failing Broadcast R128 master (too loud & clipping TP)
  const badBroadcast = auditDeliveryCompliance({
    integratedLufs: -11.0,
    truePeakDbtp: -0.2,
    lraLu: 3.0,
    minCorrelation: -0.2,
  }, "broadcast_r128");
  assert.equal(badBroadcast.passed, false);
  assert.ok(badBroadcast.failCount >= 2);
  assert.ok(badBroadcast.rules.some((r) => r.id === "lufs" && !r.pass));
  assert.ok(badBroadcast.rules.some((r) => r.id === "truePeak" && !r.pass));
});

test("v1.6 M6 (BP-4): auditSignalHierarchy detects causal chain violations & suggests valid order", () => {
  // Valid order: hpf -> eq -> comp -> tape -> reverb -> limiter
  const valid = auditSignalHierarchy(["hpf", "eq", "comp", "tape", "reverb", "limiter"]);
  assert.equal(valid.passed, true);
  assert.equal(valid.violations.length, 0);

  // Invalid order: limiter before eq and reverb before comp
  const invalid = auditSignalHierarchy(["limiter", "reverb", "comp", "eq"]);
  assert.equal(invalid.passed, false);
  assert.ok(invalid.violations.length >= 2);
  assert.equal(invalid.suggestedOrder[invalid.suggestedOrder.length - 1], "limiter");
  assert.ok(invalid.suggestedOrder.indexOf("eq") < invalid.suggestedOrder.indexOf("reverb"));
});

test("v1.6 M6: MasterABManager saves A/B snapshots, diffs parameters, and toggles cleanly", () => {
  let state = { eq: { lowGain: 0, highGain: 1.5 }, limiter: { ceiling: -1.0 } };
  const ab = new MasterABManager({
    capture: () => structuredClone(state),
    apply: (snap) => { state = structuredClone(snap); },
  });

  ab.saveSlot("A");
  state.eq.highGain = 4.0;
  state.limiter.ceiling = -0.3;
  ab.saveSlot("B");

  const diffs = ab.diff();
  assert.ok(diffs.length >= 2);
  assert.ok(diffs.some((d) => d.path === "eq.highGain" && d.a === 1.5 && d.b === 4.0));

  assert.equal(ab.recall("A"), true);
  assert.equal(ab.activeSlot, "A");
  assert.equal(state.eq.highGain, 1.5);

  const toggled = ab.toggle();
  assert.equal(toggled, "B");
  assert.equal(state.eq.highGain, 4.0);
});

test("v1.6 M6: TimelineMarkerZoomManager manages sorted markers, zoom bounds & visible window", () => {
  const mgr = new TimelineMarkerZoomManager({ durationSec: 120 });
  const m2 = mgr.addMarker(45.5, "Chorus 1");
  const m1 = mgr.addMarker(12.0, "Verse 1");
  const m3 = mgr.addMarker(90.0, "Bridge");

  assert.deepEqual(mgr.getMarkers().map((m) => m.label), ["Verse 1", "Chorus 1", "Bridge"]);
  assert.equal(mgr.renameMarker(m2.id, "Big Chorus"), true);
  assert.equal(mgr.getMarkers()[1].label, "Big Chorus");

  assert.equal(mgr.removeMarker(m1.id), true);
  assert.equal(mgr.getMarkers().length, 2);
  assert.equal(mgr.nextMarker(50)?.id, m3.id);

  // Zoom controls clamped 1x..16x
  assert.equal(mgr.zoom, 1);
  mgr.zoomIn();
  assert.equal(mgr.zoom, 2);
  mgr.setZoom(32);
  assert.equal(mgr.zoom, 16);
  const win = mgr.getVisibleWindow(60);
  assert.ok(win.endSec - win.startSec <= 120 / 16 + 1e-6);
  mgr.zoomFit();
  assert.equal(mgr.zoom, 1);
});
