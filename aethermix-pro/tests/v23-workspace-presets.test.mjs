import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_PRESETS,
  WorkspacePresetManager,
  resolveHotkeyPreset,
} from "../src/workspace-presets.js";

test("V23-5: WorkspacePresetManager resolves Mix/Master/QC/All panel visibility & per-panel collapse overrides", () => {
  const mgr = new WorkspacePresetManager();
  assert.equal(mgr.activePreset, "all");
  assert.equal(mgr.isPanelExpanded("barkCmaPanel"), true);
  assert.equal(mgr.isPanelExpanded("qcReportPanel"), true);

  mgr.setPreset("qc");
  assert.equal(mgr.isPanelExpanded("qcReportPanel"), true);
  assert.equal(mgr.isPanelExpanded("v22ReadinessPanel"), true);
  assert.equal(mgr.isPanelExpanded("v22DeliveryPanel"), true);
  assert.equal(mgr.isPanelExpanded("clipEditPanel"), false);

  mgr.setPreset("master");
  assert.equal(mgr.isPanelExpanded("barkCmaPanel"), true);
  assert.equal(mgr.isPanelExpanded("v23AbcPanel"), true);
  assert.equal(mgr.isPanelExpanded("clipEditPanel"), false);

  // Manual override expands a collapsed panel
  mgr.togglePanel("clipEditPanel");
  assert.equal(mgr.isPanelExpanded("clipEditPanel"), true);

  mgr.setPreset("mix");
  assert.equal(mgr.isPanelExpanded("v23LowLatencyPanel"), true);
  assert.equal(mgr.isPanelExpanded("v22HeadroomPanel"), true);
  assert.equal(mgr.isPanelExpanded("v22DeliveryPanel"), false);

  // Hotkey mapping
  assert.equal(resolveHotkeyPreset({ altKey: true, key: "1" }), "mix");
  assert.equal(resolveHotkeyPreset({ altKey: true, key: "2" }), "master");
  assert.equal(resolveHotkeyPreset({ altKey: true, key: "3" }), "qc");
  assert.equal(resolveHotkeyPreset({ altKey: true, key: "0" }), "all");
  assert.equal(resolveHotkeyPreset({ altKey: false, key: "1" }), null);
  assert.ok(Object.keys(WORKSPACE_PRESETS).length === 4);
});
