import test from "node:test";
import assert from "node:assert/strict";
import {
  mergeMixNotesCrdt,
  diffMixNotes,
  mergeSessionStates3Way
} from "../src/collab-session-merge.js";

test("V28-4: mergeMixNotesCrdt is commutative, idempotent, and handles concurrent edits + tombstones", () => {
  const peerA = [
    { id: "n1", timeSec: 10, author: "Alice", text: "Trim 200Hz mud", resolved: false, updatedAt: "2027-01-01T10:00:00Z" },
    { id: "n2", timeSec: 30, author: "Alice", text: "Add vocal air", resolved: false, updatedAt: "2027-01-01T10:01:00Z" }
  ];
  const peerB = [
    { id: "n1", timeSec: 10, author: "Bob", text: "Trim 200Hz mud (-2 dB)", resolved: true, updatedAt: "2027-01-01T10:05:00Z" },
    { id: "n3", timeSec: 45, author: "Bob", text: "Check sub mono", resolved: false, updatedAt: "2027-01-01T10:02:00Z" },
    { id: "n2", timeSec: 30, author: "Bob", text: "Add vocal air", deleted: true, updatedAt: "2027-01-01T10:06:00Z" }
  ];

  const ab = mergeMixNotesCrdt(peerA, peerB);
  const ba = mergeMixNotesCrdt(peerB, peerA);
  // Commutativity
  assert.deepEqual(ab.activeNotes, ba.activeNotes);
  assert.deepEqual(ab.allRecords, ba.allRecords);
  // Idempotency
  const abab = mergeMixNotesCrdt(ab.allRecords, ab.allRecords);
  assert.deepEqual(abab.activeNotes, ab.activeNotes);

  // n1 takes Bob's newer resolved edit; n2 tombstoned; n3 added
  assert.equal(ab.activeNotes.length, 2);
  assert.equal(ab.activeNotes[0].id, "n1");
  assert.equal(ab.activeNotes[0].resolved, true);
  assert.equal(ab.activeNotes[1].id, "n3");

  const d = diffMixNotes(peerA, ab.activeNotes);
  assert.equal(d.added.length, 1);
  assert.equal(d.removed.length, 1);
  assert.equal(d.changed.length, 1);
});

test("V28-4: mergeSessionStates3Way auto-merges disjoint edits and flags true parameter conflicts", () => {
  const base = { master: { targetLufs: -14, ceilingDb: -1.0 }, tracks: { vocal: { gainDb: 0, pan: 0 }, bass: { gainDb: -2, pan: 0 } } };
  const local = { master: { targetLufs: -16, ceilingDb: -1.0 }, tracks: { vocal: { gainDb: 1.5, pan: 0 }, bass: { gainDb: -2, pan: 0 } } };
  const remote = { master: { targetLufs: -14, ceilingDb: -1.5 }, tracks: { vocal: { gainDb: 2.0, pan: 0.1 }, bass: { gainDb: -3, pan: 0 } } };

  const res = mergeSessionStates3Way(base, local, remote, { policy: "prefer-local" });
  // Disjoint edits auto-merged without conflict:
  assert.equal(res.merged.master.targetLufs, -16);
  assert.equal(res.merged.master.ceilingDb, -1.5);
  assert.equal(res.merged.tracks.vocal.pan, 0.1);
  assert.equal(res.merged.tracks.bass.gainDb, -3);
  // True conflict only on tracks.vocal.gainDb (1.5 vs 2.0):
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].path, "tracks.vocal.gainDb");
  assert.equal(res.merged.tracks.vocal.gainDb, 1.5);

  const resRemote = mergeSessionStates3Way(base, local, remote, { policy: "prefer-remote" });
  assert.equal(resRemote.merged.tracks.vocal.gainDb, 2.0);
});
