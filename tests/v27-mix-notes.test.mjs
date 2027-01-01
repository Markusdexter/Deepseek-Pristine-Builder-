import test from "node:test";
import assert from "node:assert/strict";
import { MixNotesManager, formatNoteTimecode } from "../src/mix-notes.js";

test("V27-5: MixNotesManager CRUD, sorting by timeSec, filtering, and resolution tracking", () => {
  const mgr = new MixNotesManager("Album Master v3");
  const n2 = mgr.addNote({ timeSec: 75.5, author: "Client", category: "vocal", text: "Lift vocal +1 dB in chorus" });
  const n1 = mgr.addNote({ timeSec: 12.2, author: "Engineer", category: "low-end", text: "Tighten sub at intro" });

  assert.equal(formatNoteTimecode(75.5), "01:15.5");
  const all = mgr.listNotes();
  assert.equal(all.length, 2);
  assert.equal(all[0].id, n1.id);
  assert.equal(all[1].id, n2.id);

  mgr.resolveNote(n1.id, true);
  assert.equal(mgr.listNotes({ resolved: false }).length, 1);
  assert.equal(mgr.listNotes({ category: "vocal" }).length, 1);

  mgr.deleteNote(n2.id);
  assert.equal(mgr.listNotes().length, 1);
});

test("V27-5: exportReviewPack & importReviewPack round-trip with checksum verification and tamper rejection", () => {
  const mgr = new MixNotesManager("Radio Edit");
  mgr.addNote({ timeSec: 32.0, author: "A&R", category: "master", text: "Check -14 LUFS loudness" });
  mgr.addNote({ timeSec: 90.4, author: "Producer", category: "fx", text: "Trim reverb tail before drop" });

  const packJson = mgr.exportReviewPack({ version: "v2.7.0", mixMetadata: { targetLufs: -14 } });
  const parsed = JSON.parse(packJson);
  assert.equal(parsed.schema, "aethermix-review-pack/1.0");
  assert.equal(parsed.notes.length, 2);
  assert.ok(typeof parsed.checksumHex === "string" && parsed.checksumHex.length === 8);

  const mgr2 = new MixNotesManager();
  const imported = mgr2.importReviewPack(packJson);
  assert.equal(imported.importedCount, 2);
  assert.equal(mgr2.projectTitle, "Radio Edit");
  assert.equal(mgr2.listNotes().length, 2);

  // Tamper with note text without updating checksum -> must throw
  parsed.notes[0].text = "TAMPERED";
  assert.throws(() => mgr2.importReviewPack(JSON.stringify(parsed)), /checksum/i);
});
