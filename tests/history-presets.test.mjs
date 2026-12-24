import { test } from "node:test";
import assert from "node:assert/strict";
import { HistoryManager, deepEqual } from "../src/history.js";
import { PresetManager, FACTORY_PRESETS, validatePreset } from "../src/presets.js";
import { memoryStorage } from "./helpers.mjs";

function makeHistory(initial = { v: 0 }) {
  const state = { current: structuredClone(initial) };
  const h = new HistoryManager({
    capture: () => structuredClone(state.current),
    restore: (s) => { state.current = structuredClone(s); }
  });
  return { h, state };
}

test("History: commit, undo, redo and redo-stack invalidation", () => {
  const { h, state } = makeHistory();
  h.commit("set 1", () => { state.current.v = 1; });
  h.commit("set 2", () => { state.current.v = 2; });
  assert.equal(h.undoStack.length, 2);
  h.undo();
  assert.equal(state.current.v, 1);
  h.undo();
  assert.equal(state.current.v, 0);
  assert.equal(h.canUndo(), false);
  h.redo();
  assert.equal(state.current.v, 1);
  h.commit("set 5", () => { state.current.v = 5; });
  assert.equal(h.canRedo(), false);
});

test("History: unchanged commits are not recorded; gestures coalesce", () => {
  const { h, state } = makeHistory();
  h.commit("noop", () => {});
  assert.equal(h.undoStack.length, 0);
  h.beginGesture("drag");
  for (let i = 1; i <= 20; i++) state.current.v = i;
  h.beginGesture("drag again"); // ignored while a gesture is open
  h.endGesture();
  assert.equal(h.undoStack.length, 1);
  h.undo();
  assert.equal(state.current.v, 0);
});

test("History: transactions form a single undo step; commands supported; limit enforced", () => {
  const { h, state } = makeHistory();
  h.transaction("multi", () => {
    h.commit("a", () => { state.current.v = 1; });
    h.commit("b", () => { state.current.v = 2; });
  });
  assert.equal(h.undoStack.length, 1);
  h.undo();
  assert.equal(state.current.v, 0);
  h.redo();
  assert.equal(state.current.v, 2);

  let x = 0;
  h.pushCommand({ label: "inc", undo: () => { x--; }, redo: () => { x++; } });
  x = 1;
  h.undo();
  assert.equal(x, 0);

  const small = new HistoryManager({ capture: () => 0, restore: () => {}, limit: 3 });
  let k = 0;
  const s2 = { v: 0 };
  const hh = new HistoryManager({ capture: () => ({ ...s2 }), restore: (s) => Object.assign(s2, s), limit: 3 });
  for (let i = 1; i <= 5; i++) hh.commit("c" + i, () => { s2.v = i; });
  assert.equal(hh.undoStack.length, 3);
  void small; void k;
  assert.ok(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }));
  assert.ok(!deepEqual({ a: 1 }, { a: 2 }));
});

test("Presets: factory presets are valid and cover requested genres", () => {
  const genres = FACTORY_PRESETS.map((p) => p.genre);
  for (const g of ["Pop", "EDM", "Hip-Hop", "Rock", "Acoustic", "Podcast", "Lo-Fi"]) assert.ok(genres.includes(g), g);
  for (const p of FACTORY_PRESETS) assert.equal(validatePreset(p), null, p.name);
  const ids = new Set(FACTORY_PRESETS.map((p) => p.id));
  assert.equal(ids.size, FACTORY_PRESETS.length);
});

test("Presets: JSON import/export round trip and validation", () => {
  const storage = memoryStorage();
  const engine = { init() {}, masterEQ: null, tracks: [], masterVolumeDb: 0, loop: true };
  const pm = new PresetManager(engine, { storage });
  const json = pm.exportPresetJson("factory-pop");
  const parsed = pm.parseImport(json);
  assert.equal(parsed.type, "preset");
  assert.deepEqual(parsed.data.master, FACTORY_PRESETS.find((p) => p.id === "factory-pop").master);
  const imported = pm.importJson(json, { apply: false });
  assert.equal(pm.listUser().length, 1);
  assert.ok(imported.data.id.startsWith("user-"));
  assert.throws(() => pm.parseImport("{not json"));
  assert.throws(() => pm.parseImport(JSON.stringify({ foo: 1 })));
  const session = pm.parseImport(JSON.stringify({ format: "aethermix-pro-session", master: { eq: {} }, tracks: [] }));
  assert.equal(session.type, "session");
});
