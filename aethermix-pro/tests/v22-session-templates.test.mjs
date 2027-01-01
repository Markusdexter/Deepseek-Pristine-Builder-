import test from "node:test";
import assert from "node:assert/strict";
import {
  GENRE_MASTERING_TEMPLATES,
  listGenreTemplates,
  exportTemplateAsFmx,
  importTemplateFromFmx,
  applyTemplateToEngine,
} from "../src/session-templates.js";
import { FMX_MAX_BYTES } from "../src/fmx-snapshot.js";

test("V22-3: All genre mastering templates serialize to valid < 15 KB .fmx snapshots and round-trip cleanly", () => {
  const list = listGenreTemplates();
  assert.ok(list.length >= 6, "At least 6 genre templates");

  for (const tpl of list) {
    const fmx = exportTemplateAsFmx(tpl.id);
    assert.ok(fmx.length < FMX_MAX_BYTES, tpl.id + " .fmx must be < 15 KB");
    const parsed = importTemplateFromFmx(fmx);
    assert.equal(parsed.name, tpl.name);
    assert.equal(parsed.targetLufs, tpl.targetLufs);
    assert.equal(parsed.ceilingDb, tpl.ceilingDb);
    assert.equal(parsed.barkCurveDb.length, 24);
    assert.ok(parsed.chain && typeof parsed.chain === "object");
  }
});

test("V22-3: applyTemplateToEngine applies template chain and returns summary", () => {
  let appliedChain = null;
  const fakeLive = { applyChain: (c) => { appliedChain = c; } };
  const fakeEngine = { masterLimiter: { setCeiling: () => {} } };
  const res = applyTemplateToEngine("club-edm", fakeEngine, fakeLive);
  assert.equal(res.ok, true);
  assert.equal(res.targetLufs, GENRE_MASTERING_TEMPLATES["club-edm"].targetLufs);
  assert.ok(appliedChain && Number.isFinite(appliedChain.limiterCeilingDb));
});
