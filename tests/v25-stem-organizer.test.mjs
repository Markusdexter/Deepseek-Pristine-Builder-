import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyStemRole,
  autoColorTracks,
  applyGroupingPreset,
  exportMarkersCsv,
  exportMarkersReaper,
  exportMarkersProTools
} from "../src/stem-organizer.js";

test("V25-5: classifyStemRole & autoColorTracks assign studio roles and hex colors", () => {
  assert.equal(classifyStemRole("Kick Top").role, "Drums");
  assert.equal(classifyStemRole("808 Sub Bass").role, "Bass");
  assert.equal(classifyStemRole("Lead Vox Dry").role, "Vocals");
  assert.equal(classifyStemRole("Rhythm Gtr L").role, "Guitars");
  assert.equal(classifyStemRole("Juno Synth Pad").role, "Keys");
  assert.equal(classifyStemRole("Riser FX").role, "FX");

  const colored = autoColorTracks([{ name: "Snare" }, { name: "Lead Vocal" }, { name: "Mystery" }]);
  assert.equal(colored[0].role, "Drums");
  assert.ok(colored[0].color.startsWith("#"));
  assert.equal(colored[1].role, "Vocals");
  assert.equal(colored[2].role, "Other");
});

test("V25-5: applyGroupingPreset maps tracks into Pop/Rock, Electronic, and Orchestral bus groups", () => {
  const tracks = [{ name: "Kick" }, { name: "808 Sub" }, { name: "Lead Synth" }, { name: "Vocal Hook" }];
  const elec = applyGroupingPreset(tracks, "electronic");
  assert.equal(elec.preset, "electronic");
  assert.ok(elec.groups["Kick/Sub Bus"].includes("Kick"));
  assert.ok(elec.groups["Kick/Sub Bus"].includes("808 Sub"));
  assert.ok(elec.groups["Synths/Leads"].includes("Lead Synth"));
  assert.ok(elec.groups["Vocals"].includes("Vocal Hook"));
});

test("V25-5: Cue-marker exporters produce valid CSV, Reaper, and Pro Tools formats", () => {
  const markers = [
    { name: "Intro", timeSec: 0, color: "#339af0" },
    { name: "Chorus 1", timeSec: 32.5, color: "#ff6b6b" }
  ];
  const csv = exportMarkersCsv(markers);
  assert.ok(csv.includes("#,Name,TimeSec,Timecode,Color"));
  assert.ok(csv.includes("Chorus 1"));

  const reaper = exportMarkersReaper(markers);
  assert.ok(reaper.includes("#,Name,Start,End,Length,Color"));
  assert.ok(reaper.includes("M2,Chorus 1,0:32.500"));

  const pt = exportMarkersProTools(markers, 48000);
  assert.ok(pt.includes("M A R K E R S   L I S T I N G"));
  assert.ok(pt.includes(String(Math.round(32.5 * 48000))));
  assert.ok(pt.includes("Chorus 1"));
});
