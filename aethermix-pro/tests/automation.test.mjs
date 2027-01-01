/** Unit tests for the v1.3 automation model (pure, DOM-free). */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AutomationLane,
  AutomationStore,
  describeParam,
  shapeFraction,
  sampleSegment,
  thinSamples,
  mergeRecording,
  parseKey
} from "../src/automation.js";

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test("linear interpolation between breakpoints, held outside", () => {
  const l = new AutomationLane("track:t1:volume");
  l.addPoint(1, -12);
  l.addPoint(3, 0);
  near(l.valueAt(0), -12);
  near(l.valueAt(1), -12);
  near(l.valueAt(2), -6);
  near(l.valueAt(2.5), -3);
  near(l.valueAt(3), 0);
  near(l.valueAt(10), 0);
});

test("hold segments step at the next point", () => {
  const l = new AutomationLane("track:t1:pan");
  l.addPoint(0, -1, "hold");
  l.addPoint(2, 1);
  near(l.valueAt(0.5), -1);
  near(l.valueAt(1.999), -1);
  near(l.valueAt(2), 1);
});

test("exponential segments follow the normalised exponential shape", () => {
  const l = new AutomationLane("master:volume");
  l.addPoint(0, 0, "exponential");
  l.addPoint(4, -20);
  const k = 3;
  for (const u of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const s = (Math.exp(k * u) - 1) / (Math.exp(k) - 1);
    near(l.valueAt(4 * u), -20 * s, 1e-9);
  }
  assert.ok(l.valueAt(2) > -10, "exponential shape starts slower than linear");
  near(shapeFraction("linear", 0.3), 0.3);
  near(shapeFraction("hold", 0.99), 0);
});

test("mute lanes are stepped and clamped to 0/1", () => {
  const l = new AutomationLane("track:t1:mute");
  l.addPoint(0, 0);
  l.addPoint(1, 0.8);
  assert.equal(l.points[1].v, 1);
  assert.equal(l.points[0].curve, "hold");
  near(l.valueAt(0.5), 0);
  near(l.valueAt(1), 1);
});

test("empty lane returns null; values are clamped to parameter range", () => {
  const l = new AutomationLane("track:t1:sendReverb");
  assert.equal(l.valueAt(1), null);
  l.addPoint(0, 5);
  near(l.points[0].v, 1);
});

test("schedule from an offset starts mid-segment with the interpolated value", () => {
  const l = new AutomationLane("track:t1:volume");
  l.addPoint(0, 0);
  l.addPoint(4, -40);
  l.points[1].curve = "hold";
  l.addPoint(6, -40);
  l.points[2].curve = "exponential";
  l.addPoint(8, 0);
  const s = l.buildSchedule(2, 10);
  near(s.initial, -20);
  assert.deepEqual(s.events.map((e) => e.type), ["ramp", "set", "curve"]);
  near(s.events[0].time, 4);
  near(s.events[0].value, -40);
  near(s.events[0].v0, -20);
  near(s.events[1].time, 6); // hold steps to the next point
  near(s.events[2].time, 6);
  near(s.events[2].duration, 2);
});

test("schedule before the first point holds the first value; 'to' truncates", () => {
  const l = new AutomationLane("track:t1:volume");
  l.addPoint(2, -6);
  l.addPoint(4, 0);
  const s = l.buildSchedule(0, 3);
  near(s.initial, -6);
  assert.equal(s.events.length, 2);
  assert.equal(s.events[1].type, "ramp");
  near(s.events[1].time, 3);
  near(s.events[1].value, -3);
  const s2 = l.buildSchedule(0);
  assert.equal(s2.events[0].type, "set");
  near(s2.events[0].time, 2);
});

test("sampled exponential curve matches the model and converts units", () => {
  const l = new AutomationLane("master:volume");
  l.addPoint(0, 0, "exponential");
  l.addPoint(2, -12);
  const ev = l.buildSchedule(0.5).events[0];
  const db2g = (db) => Math.pow(10, db / 20);
  const arr = sampleSegment(ev, db2g, 100);
  assert.ok(arr.length > 100);
  near(arr[0], db2g(l.valueAt(0.5)), 1e-6);
  near(arr[arr.length - 1], db2g(-12), 1e-6);
  const mid = arr[Math.floor((arr.length - 1) / 2)];
  near(mid, db2g(l.valueAt(0.5 + 0.75)), 1e-5);
});

test("serialization round trip preserves lanes, points, curves, mode and visibility", () => {
  const store = new AutomationStore();
  const a = store.getLane("track:trk_1:volume", true);
  a.visible = true;
  a.addPoint(0, 0);
  a.addPoint(1.5, -9, "exponential");
  a.addPoint(3, -3, "hold");
  store.getLane("master:limCeiling", true).addPoint(2, -2);
  store.setMode("off");
  store.snap = true;
  const json = JSON.parse(JSON.stringify(store.toJSON()));
  const copy = new AutomationStore();
  copy.fromJSON(json);
  assert.deepEqual(copy.toJSON(), store.toJSON());
  assert.equal(copy.mode, "off");
  assert.equal(copy.getLane("track:trk_1:volume").visible, true);
  near(copy.getLane("track:trk_1:volume").valueAt(0.75), a.valueAt(0.75));
});

test("loading null (older session) resets automation; write modes reload as read", () => {
  const store = new AutomationStore();
  store.getLane("master:volume", true).addPoint(0, -3);
  store.fromJSON(null);
  assert.equal(store.lanes.size, 0);
  assert.equal(store.mode, "read");
  store.fromJSON({ version: 1, mode: "latch", lanes: [] });
  assert.equal(store.mode, "read");
});

test("key remapping drops lanes for unmatched tracks", () => {
  const store = new AutomationStore();
  store.fromJSON({
    lanes: [
      { key: "track:old_1:volume", points: [{ t: 0, v: -1 }] },
      { key: "track:old_2:pan", points: [{ t: 0, v: 0.5 }] },
      { key: "master:volume", points: [{ t: 0, v: -2 }] }
    ]
  }, { keyMap: (k) => (k === "track:old_1:volume" ? "track:new_9:volume" : k.startsWith("master:") ? k : null) });
  assert.deepEqual([...store.lanes.keys()].sort(), ["master:volume", "track:new_9:volume"]);
});

test("moving points cannot cross neighbours; removing works", () => {
  const l = new AutomationLane("track:t1:volume");
  const a = l.addPoint(1, 0);
  const b = l.addPoint(2, -3);
  l.movePoint(a.id, 5, -6);
  assert.ok(a.t < b.t);
  near(a.v, -6);
  assert.equal(l.removePoints([a.id, "missing"]), 1);
  assert.equal(l.length, 1);
});

test("thinning keeps endpoints and corners", () => {
  const s = [];
  for (let i = 0; i <= 100; i++) s.push({ t: i / 100, v: i <= 50 ? i / 50 : 1 - (i - 50) / 50 });
  const thin = thinSamples(s, 0.01);
  assert.equal(thin.length, 3);
  near(thin[1].t, 0.5);
});

test("mergeRecording replaces the written range and keeps surrounding automation", () => {
  const l = new AutomationLane("track:t1:volume");
  l.addPoint(0, 0);
  l.addPoint(10, -20);
  const samples = [];
  for (let t = 4; t <= 6; t += 0.05) samples.push({ t, v: -30 });
  assert.ok(mergeRecording(l, samples, 4, 6, { tolerance: 0.1 }));
  near(l.valueAt(2), -4, 0.01);
  near(l.valueAt(5), -30, 1e-6);
  near(l.valueAt(10), -20);
  near(l.valueAt(8), -25, 0.01); // ramps from the last written value to the next existing point
  assert.ok(l.points.length < 8);
});

test("parameter descriptors map values to normalized lane positions", () => {
  const f = describeParam("track:t:eq1freq");
  near(f.toNorm(f.fromNorm(0.37)), 0.37, 1e-9);
  assert.equal(f.log, true);
  const v = describeParam("master:volume");
  near(v.toNorm(-60), 0);
  near(v.toNorm(12), 1);
  assert.deepEqual(parseKey("track:trk_3:eq2gain"), { scope: "track", trackId: "trk_3", param: "eq2gain" });
  assert.equal(describeParam("track:t:mute").format(1), "Muted");
});
