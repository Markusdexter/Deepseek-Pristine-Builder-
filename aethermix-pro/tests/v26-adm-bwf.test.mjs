import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAdmAxml,
  buildChnaChunk,
  embedAdmBwfChunks,
  verifyAdmBwf
} from "../src/adm-bwf.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";

test("V26-2: buildAdmAxml & buildChnaChunk produce spec-compliant BS.2076 XML and 40-byte chna entries", () => {
  const spec = {
    programmeName: "AetherMix Spatial Master",
    bedLayout: "5.1",
    objects: [
      { name: "Lead Vox", azimuth: 0, elevation: 15, distance: 1.0 },
      { name: "FX Rise", azimuth: -60, elevation: 45, distance: 0.9 }
    ]
  };
  const axml = buildAdmAxml(spec);
  assert.ok(axml.includes("<ebuCoreMain"));
  assert.ok(axml.includes("AetherMix Spatial Master"));
  assert.ok(axml.includes("Lead Vox"));
  assert.ok(axml.includes("ATU_00000008"));

  const chna = buildChnaChunk(spec);
  // 4-byte header (numTracks, numUIDs) + 8 * 40 bytes = 324 bytes
  assert.equal(chna.byteLength, 4 + 8 * 40);
  const dv = new DataView(chna.buffer, chna.byteOffset, chna.byteLength);
  assert.equal(dv.getUint16(0, true), 8);
  assert.equal(dv.getUint16(2, true), 8);
});

test("V26-2: embedAdmBwfChunks & verifyAdmBwf round-trip cleanly on WAV with cross-ref validation", () => {
  const buf = {
    sampleRate: 48000,
    numberOfChannels: 2,
    length: 64,
    getChannelData: () => new Float32Array(64)
  };
  const wav = encodeWavArrayBuffer(buf, 24, "none");
  const admWav = embedAdmBwfChunks(wav, {
    programmeName: "Broadcast ADM QC",
    bedLayout: "5.1",
    objects: [{ name: "Atmos Perc", azimuth: 45, elevation: 30, distance: 1.0 }]
  });
  const rep = verifyAdmBwf(admWav);
  assert.equal(rep.valid, true, JSON.stringify(rep));
  assert.equal(rep.hasChna, true);
  assert.equal(rep.hasAxml, true);
  assert.equal(rep.numTracks, 7); // 6 bed + 1 object
  assert.equal(rep.programmeName, "Broadcast ADM QC");
  assert.equal(rep.errors.length, 0);
});
