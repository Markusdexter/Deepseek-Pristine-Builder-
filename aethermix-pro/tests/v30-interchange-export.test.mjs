import test from "node:test";
import assert from "node:assert/strict";
import { exportOpenTimelineIO, exportDawprojectXml } from "../src/interchange-export.js";

const sampleSession = {
  title: "AetherMix <v3.0> Master",
  sampleRate: 48000,
  bpm: 124,
  tracks: [
    { id: "t1", name: "Drums & Perc", durationSec: 12.5, gainDb: -1.5, pan: 0, file: "stems/drums.wav" },
    { id: "t2", name: "Lead Vocal", durationSec: 12.5, gainDb: 0.5, pan: 0.05, file: "stems/vocal.wav" }
  ],
  markers: [
    { name: "Chorus Drop", timeSec: 4.0 }
  ]
};

test("V30-3: exportOpenTimelineIO produces schema-valid Timeline.1 OTIO JSON with RationalTime & Markers", () => {
  const jsonStr = exportOpenTimelineIO(sampleSession);
  const otio = JSON.parse(jsonStr);
  assert.equal(otio.OTIO_SCHEMA, "Timeline.1");
  assert.equal(otio.tracks.OTIO_SCHEMA, "Stack.1");
  assert.equal(otio.tracks.children.length, 2);
  assert.equal(otio.tracks.children[0].OTIO_SCHEMA, "Track.1");
  assert.equal(otio.tracks.children[0].kind, "Audio");
  assert.equal(otio.tracks.children[0].children[0].OTIO_SCHEMA, "Clip.1");
  assert.equal(otio.tracks.children[0].children[0].source_range.duration.value, 12.5 * 48000);
  assert.equal(otio.tracks.markers.length, 1);
  assert.equal(otio.tracks.markers[0].OTIO_SCHEMA, "Marker.2");
});

test("V30-3: exportDawprojectXml produces well-formed DAWproject v1.0 XML with escaped attributes", () => {
  const xml = exportDawprojectXml(sampleSession);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(xml.includes('<Project version="1.0">'));
  assert.ok(xml.includes('name="AetherMix &lt;v3.0&gt; Master"'));
  assert.ok(xml.includes('name="Drums &amp; Perc"'));
  assert.ok(xml.includes('value="124"'));
  assert.ok(xml.includes("</Project>"));
});
