import test from "node:test";
import assert from "node:assert/strict";
import { Track } from "../src/audio-engine.js";
import { GroupBus } from "../src/groups.js";

function mockContext() {
  const node = () => {
    const base = {
      connect(d) { return d; },
      disconnect() {},
      value: 0,
      setValueAtTime() {},
      setTargetAtTime() {},
      linearRampToValueAtTime() {},
      cancelScheduledValues() {}
    };
    return new Proxy(base, {
      get(t, k) {
        if (!(k in t)) {
          if (typeof k === "symbol" || k === "then") return undefined;
          t[k] = node();
        }
        return t[k];
      }
    });
  };
  return new Proxy({ sampleRate: 48000, currentTime: 0, destination: node() }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === "string" && k.startsWith("create")) return () => node();
      return undefined;
    }
  });
}

function fakeTrack() {
  const t = Object.create(Track.prototype);
  Object.assign(t, {
    ctx: mockContext(), id: "trk_4", inserts: [], _insertSeq: 1,
    _rewireInserts() {}, _applySlotEnabled(slot, enabled) { slot.enabled = enabled; }
  });
  return t;
}

function fakeGroup() {
  const g = Object.create(GroupBus.prototype);
  Object.assign(g, {
    ctx: mockContext(), id: "grp_1", inserts: [], _insertSeq: 1,
    _rewire() {}, _applyEnabled(slot, enabled) { slot.enabled = enabled; }
  });
  return g;
}

const unique = (slots) => new Set(slots.map((s) => s.id)).size === slots.length;

test("restored track preserves insert ids and new inserts receive unique ids", () => {
  const t = fakeTrack();
  const saved = [
    { id: "ins_trk_4_1", type: "eq", enabled: true, state: { bands: [] } },
    { id: "ins_trk_4_2", type: "compressor", enabled: false, state: {} },
    { id: "ins_trk_4_3", type: "saturator", enabled: true, state: {} },
    { id: "ins_trk_4_4", type: "saturator", enabled: true, state: {} }
  ];
  t.setInsertsState(saved);
  assert.deepEqual(t.inserts.map((s) => s.id), saved.map((s) => s.id));
  const added = t.addInsert("saturator");
  assert.ok(unique(t.inserts), JSON.stringify(t.inserts.map((s) => s.id)));
  assert.equal(t.inserts.find((s) => s.id === added.id), added);
});

test("restored duplicate and missing insert ids are repaired", () => {
  const t = fakeTrack();
  t.setInsertsState([
    { id: "ins_trk_4_3", type: "saturator", enabled: true },
    { id: "ins_trk_4_3", type: "saturator", enabled: true },
    { type: "saturator", enabled: true }
  ]);
  t.addInsert("saturator");
  assert.equal(t.inserts[0].id, "ins_trk_4_3");
  assert.ok(unique(t.inserts), JSON.stringify(t.inserts.map((s) => s.id)));
});

test("restored group inserts do not collide with subsequently added inserts", () => {
  const g = fakeGroup();
  g.setInsertsState([{ id: "gins_grp_1_1", type: "eq", enabled: true, state: { bands: [] } }]);
  g.addInsert("compressor", {});
  assert.equal(g.inserts[0].id, "gins_grp_1_1");
  assert.ok(unique(g.inserts), JSON.stringify(g.inserts.map((s) => s.id)));
});
