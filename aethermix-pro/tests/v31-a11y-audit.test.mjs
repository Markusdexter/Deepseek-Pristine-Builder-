/**
 * AetherMix Pro v3.1 (V31-3) — Accessibility Hardening Unit Tests
 */
import test from "node:test";
import assert from "node:assert/strict";
import { humanizeControlId, wcagContrastRatio, applyA11yHardening } from "../src/a11y-hardening.js";

test("V31-3: humanizeControlId produces clear accessible labels", () => {
  assert.equal(humanizeControlId("auxRevRet"), "Aux Rev Ret");
  assert.equal(humanizeControlId("btnExportWav"), "Export Wav");
  assert.equal(humanizeControlId("fileInput"), "File Input");
});

test("V31-3: wcagContrastRatio validates WCAG 2.1 AA >= 4.5:1 threshold", () => {
  // #9eb0c9 muted text on #0b0f17 dark canvas
  const mutedRatio = wcagContrastRatio({ r: 158, g: 176, b: 201 }, { r: 11, g: 15, b: 23 });
  assert.ok(mutedRatio >= 4.5, `Expected >= 4.5, got ${mutedRatio.toFixed(2)}`);
  // White on dark canvas
  const whiteRatio = wcagContrastRatio({ r: 255, g: 255, b: 255 }, { r: 11, g: 15, b: 23 });
  assert.ok(whiteRatio >= 15);
});

test("V31-3: applyA11yHardening adds aria-label to unlabeled controls and role/aria-labelledby to panels", () => {
  const attrs = new Map();
  const mockCtrl = {
    tagName: "INPUT", id: "auxRevDecay", name: "", type: "range",
    getAttribute: (k) => attrs.get(k) || null,
    setAttribute: (k, v) => attrs.set(k, v),
    previousElementSibling: null,
    closest: () => null
  };
  const panelAttrs = new Map();
  const heading = { id: "", textContent: "Mastering EQ" };
  const mockPanel = {
    id: "eqPanel",
    getAttribute: (k) => panelAttrs.get(k) || null,
    setAttribute: (k, v) => panelAttrs.set(k, v),
    querySelector: () => heading
  };
  const mockRoot = {
    querySelectorAll: (sel) => sel.includes("button") ? [mockCtrl] : [mockPanel],
    querySelector: () => null
  };
  const res = applyA11yHardening(mockRoot);
  assert.equal(res.controlsFixed, 1);
  assert.equal(res.panelsFixed, 1);
  assert.equal(attrs.get("aria-label"), "Aux Rev Decay");
  assert.equal(panelAttrs.get("role"), "region");
  assert.equal(panelAttrs.get("aria-labelledby"), "a11y-hd-eqPanel-title");
});
