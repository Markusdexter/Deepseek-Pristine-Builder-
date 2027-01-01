/**
 * AetherMix Pro v3.1 (V31-5) — Cold-Load Performance & Lazy Panel Registry Tests
 */
import test from "node:test";
import assert from "node:assert/strict";
import { LAZY_PANEL_GROUPS, getAllLazySpecifiers, getLazyStats } from "../src/lazy-panels.js";

test("V31-5: Lazy panel registry defers 55+ secondary studio panels across 5 functional groups", () => {
  const groups = Object.keys(LAZY_PANEL_GROUPS);
  assert.deepEqual(groups.sort(), ["analysis", "dsp", "export", "spatial", "workflow"]);
  const all = getAllLazySpecifiers();
  assert.ok(all.length >= 55, `Expected >= 55 lazy panels, got ${all.length}`);
  assert.equal(new Set(all).size, all.length, "All lazy panel specifiers must be unique");
  const stats = getLazyStats();
  assert.equal(stats.total, all.length);
  assert.equal(stats.loaded, 0, "Zero lazy panels should be loaded at module import time");
});
