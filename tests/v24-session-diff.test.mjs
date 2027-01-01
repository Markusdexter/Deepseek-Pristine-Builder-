import test from "node:test";
import assert from "node:assert/strict";
import {
  diffSessionSnapshots,
  cherryPickTrackChain,
  SnapshotHistoryBrowser
} from "../src/session-diff.js";

const snapA = {
  version: "2.4",
  master: { volumeDb: 0, limiterCeilingDb: -1.0, eq: [{ freq: 100, gain: 0 }] },
  tracks: [
    { name: "Kick", volumeDb: -2, pan: 0, inserts: [{ type: "comp", threshold: -18 }] },
    { name: "Bass", volumeDb: -4, pan: 0, inserts: [{ type: "eq", lowCut: 35 }] }
  ]
};

const snapB = {
  version: "2.4",
  master: { volumeDb: -0.5, limiterCeilingDb: -0.5, eq: [{ freq: 100, gain: 1.5 }] },
  tracks: [
    { name: "Kick", volumeDb: -1, pan: 0, inserts: [{ type: "comp", threshold: -14 }] },
    { name: "Vocal", volumeDb: 0, pan: 0, inserts: [{ type: "deesser", threshold: -24 }] }
  ]
};

test("V24-5: diffSessionSnapshots detects master changes, added/removed/modified tracks", () => {
  const diff = diffSessionSnapshots(snapA, snapB);
  assert.ok(diff.masterChanges.length >= 3);
  assert.deepEqual(diff.trackChanges.added, ["Vocal"]);
  assert.deepEqual(diff.trackChanges.removed, ["Bass"]);
  assert.equal(diff.trackChanges.modified.length, 1);
  assert.equal(diff.trackChanges.modified[0].trackName, "Kick");
  assert.ok(diff.summary.totalChanges >= 5);
});

test("V24-5: cherryPickTrackChain copies a track chain non-destructively onto target session", () => {
  const merged = cherryPickTrackChain(snapA, snapB, "Kick");
  // Original snapA is untouched
  assert.equal(snapA.tracks[0].volumeDb, -2);
  assert.equal(snapA.tracks[0].inserts[0].threshold, -18);
  // Merged has snapB's Kick chain, while preserving snapA's Bass track
  const kick = merged.tracks.find((t) => t.name === "Kick");
  const bass = merged.tracks.find((t) => t.name === "Bass");
  assert.equal(kick.volumeDb, -1);
  assert.equal(kick.inserts[0].threshold, -14);
  assert.ok(bass);

  // Cherry-picking a track absent from target appends it
  const withVocal = cherryPickTrackChain(snapA, snapB, "Vocal");
  assert.ok(withVocal.tracks.some((t) => t.name === "Vocal"));
});

test("V24-5: SnapshotHistoryBrowser stores revisions, diffs by ID, and cherry-picks from history", () => {
  const hist = new SnapshotHistoryBrowser();
  const r1 = hist.commitSnapshot("Initial Mix", snapA);
  const r2 = hist.commitSnapshot("Bright Master", snapB);
  assert.equal(hist.listSnapshots().length, 2);

  const d = hist.diffByIds(r1.id, r2.id);
  assert.equal(d.trackChanges.added[0], "Vocal");

  const picked = hist.cherryPickFromSnapshot(snapA, r2.id, "Kick");
  assert.equal(picked.tracks.find((t) => t.name === "Kick").volumeDb, -1);
});
