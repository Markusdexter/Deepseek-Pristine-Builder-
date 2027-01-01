import test from "node:test";
import assert from "node:assert/strict";
import { compileAlbumMaster, buildDdpImageSet, parseDdpImageSet } from "../src/album-sequencer.js";

function makeSineBuf(freq, durSec, sr = 48000, amp = 0.25) {
  const len = Math.round(durSec * sr);
  const ch0 = new Float32Array(len);
  const ch1 = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const s = amp * Math.sin(2 * Math.PI * freq * i / sr);
    ch0[i] = s;
    ch1[i] = s * 0.9;
  }
  return { numberOfChannels: 2, length: len, sampleRate: sr, getChannelData: (c) => (c === 0 ? ch0 : ch1) };
}

test("V19-1: buildDdpImageSet produces valid DDP 2.00 fileset (DDPID, DDPMS, DDPPQ, IMAGE.DAT) at 44.1kHz CDDA sector alignment", () => {
  const tracks = [
    { title: "Opening", performer: "Artist A", isrc: "USRC17607839", buffer: makeSineBuf(440, 1.0, 48000), gapSec: 0 },
    { title: "Second Cut", performer: "Artist A", isrc: "USRC17607840", buffer: makeSineBuf(880, 1.2, 48000), gapSec: 0.5 },
  ];
  const album = compileAlbumMaster(tracks, { title: "Master LP", performer: "Artist A", targetLufs: -14 });
  const ddp = buildDdpImageSet(album, { title: "Master LP", performer: "Artist A", upc: "0123456789012" });

  assert.equal(ddp.sampleRate, 44100);
  assert.equal(ddp.ddpIdBytes.length, 128);
  assert.equal(ddp.ddpMsBytes.length % 128, 0);
  assert.equal(ddp.ddpPqBytes.length % 64, 0);
  assert.equal(ddp.imageDatBytes.length % 2352, 0);
  assert.equal(ddp.imageDatBytes.length, ddp.totalSectors * 2352);
  assert.ok(ddp.totalSectors >= Math.ceil(album.totalDurationSec * 75));
  assert.ok(ddp.zipBytes instanceof Uint8Array && ddp.zipBytes.length > ddp.imageDatBytes.length);

  const parsed = parseDdpImageSet(ddp.zipBytes);
  assert.equal(parsed.ddpVersion, "DDP 2.00");
  assert.equal(parsed.upc, "0123456789012");
  assert.equal(parsed.imageSectors, ddp.totalSectors);
  assert.equal(parsed.tracks.length, 2);
  assert.equal(parsed.tracks[0].trackNumber, 1);
  assert.equal(parsed.tracks[0].index01Frames, 150); // 00:02:00 standard CD lead-in
  assert.equal(parsed.tracks[0].isrc, "USRC17607839");
  assert.equal(parsed.tracks[1].trackNumber, 2);
  assert.ok(parsed.tracks[1].index00Frames < parsed.tracks[1].index01Frames, "pregap INDEX 00 precedes INDEX 01");
  assert.ok(parsed.leadOutFrames >= parsed.tracks[1].index01Frames + 75);
});

test("V19-1: buildDdpImageSet handles native 44.1 kHz input without resampling distortion and preserves audio energy", () => {
  const tracks = [
    { title: "Exact 44.1", buffer: makeSineBuf(1000, 0.5, 44100, 0.5), gapSec: 0 },
  ];
  const album = compileAlbumMaster(tracks, { title: "Single", balanceLoudness: false });
  const ddp = buildDdpImageSet(album, { title: "Single" });
  const dv = new DataView(ddp.imageDatBytes.buffer, ddp.imageDatBytes.byteOffset, ddp.imageDatBytes.byteLength);
  let peak = 0;
  for (let i = 0; i < 44100 * 0.5; i++) {
    const l = Math.abs(dv.getInt16(i * 4, true) / 32768);
    if (l > peak) peak = l;
  }
  assert.ok(peak > 0.48 && peak < 0.52, "expected ~0.5 peak, got " + peak);
});

test("V19-1: parseDdpImageSet rejects corrupted or non-sector-aligned IMAGE.DAT", () => {
  const tracks = [{ title: "T1", buffer: makeSineBuf(440, 0.3, 44100), gapSec: 0 }];
  const album = compileAlbumMaster(tracks, { title: "Test", balanceLoudness: false });
  const ddp = buildDdpImageSet(album, { title: "Test" });
  const badFiles = new Map(ddp.files);
  badFiles.set("IMAGE.DAT", ddp.imageDatBytes.subarray(0, ddp.imageDatBytes.length - 10));
  assert.throws(() => parseDdpImageSet(badFiles), /sector|2352|length/i);
});
