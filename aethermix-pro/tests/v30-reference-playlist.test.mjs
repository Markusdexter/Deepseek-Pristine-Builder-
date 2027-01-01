import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyGenreTarget,
  ReferencePlaylistManager
} from "../src/reference-playlist.js";

test("V30-4: classifyGenreTarget maps club/EDM, acoustic/jazz, and broadcast profiles accurately", () => {
  const edm = classifyGenreTarget({ lufs: -8.5, crestDb: 6.2, subEnergyRatio: 0.42 });
  assert.equal(edm.targetId, "club");

  const acoustic = classifyGenreTarget({ lufs: -18.0, crestDb: 15.5, subEnergyRatio: 0.12 });
  assert.equal(acoustic.targetId, "audiophile_acoustic");

  const broadcast = classifyGenreTarget({ lufs: -23.0, crestDb: 11.0, subEnergyRatio: 0.05 });
  assert.equal(broadcast.targetId, "broadcast");

  const pop = classifyGenreTarget({ lufs: -13.5, crestDb: 9.2, subEnergyRatio: 0.24 });
  assert.equal(pop.targetId, "spotify");
});

test("V30-4: ReferencePlaylistManager normalizes playback trimDb to anchor LUFS and cycles playlist", () => {
  const pl = new ReferencePlaylistManager(-14.0);
  pl.addTrack({ id: "r1", title: "Club Ref", lufs: -8.0, crestDb: 6.5, subEnergyRatio: 0.40 });
  pl.addTrack({ id: "r2", title: "Acoustic Ref", lufs: -18.5, crestDb: 15.0, subEnergyRatio: 0.10 });

  const first = pl.getActiveTrack();
  assert.equal(first.id, "r1");
  assert.equal(first.trimDb, -6.0);
  assert.equal(first.recommendedTarget.targetId, "club");

  const second = pl.next();
  assert.equal(second.id, "r2");
  assert.equal(second.trimDb, 4.5);
  assert.equal(second.recommendedTarget.targetId, "audiophile_acoustic");

  pl.setAnchorLufs(-16.0);
  assert.equal(pl.getActiveTrack().trimDb, 2.5);
});
