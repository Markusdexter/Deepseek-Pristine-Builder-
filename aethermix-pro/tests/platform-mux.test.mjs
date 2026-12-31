import test from "node:test";
import assert from "node:assert/strict";
import { muxWebMOpus, muxOggOpus, buildOpusHead, buildOpusTags, opusPacketSamples, oggCrc32, ebmlSize } from "../src/opus-mux.js";

const str = (u8, off, len) => String.fromCharCode(...u8.subarray(off, off + len));

function fakePackets(count, size = 60) {
  const pk = [];
  for (let i = 0; i < count; i++) {
    const d = new Uint8Array(size);
    d[0] = 0xfc; // CELT fullband, 20 ms, code 0
    for (let j = 1; j < size; j++) d[j] = (i * 7 + j) & 0xff;
    pk.push({ data: d, timestampUs: i * 20000, durationUs: 20000 });
  }
  return pk;
}

function parseOggPages(u8) {
  const pages = [];
  let off = 0;
  while (off < u8.length) {
    assert.equal(str(u8, off, 4), "OggS");
    const v = new DataView(u8.buffer, u8.byteOffset + off);
    const nseg = u8[off + 26];
    let dataLen = 0;
    for (let i = 0; i < nseg; i++) dataLen += u8[off + 27 + i];
    const pageLen = 27 + nseg + dataLen;
    const page = u8.slice(off, off + pageLen);
    const storedCrc = new DataView(page.buffer).getUint32(22, true);
    new DataView(page.buffer).setUint32(22, 0, true);
    pages.push({
      headerType: u8[off + 5],
      granule: Number(v.getBigUint64(6, true)),
      sequence: v.getUint32(18, true),
      crcOk: oggCrc32(page) === storedCrc,
      segments: Array.from(u8.subarray(off + 27, off + 27 + nseg)),
      data: u8.subarray(off + 27 + nseg, off + pageLen)
    });
    off += pageLen;
  }
  return pages;
}

test("OpusHead / OpusTags headers and packet duration parsing", () => {
  const head = buildOpusHead({ channels: 2, preSkip: 312, inputSampleRate: 44100 });
  assert.equal(head.length, 19);
  assert.equal(str(head, 0, 8), "OpusHead");
  assert.equal(head[9], 2);
  assert.equal(new DataView(head.buffer).getUint16(10, true), 312);
  assert.equal(new DataView(head.buffer).getUint32(12, true), 44100);
  assert.equal(str(buildOpusTags(), 0, 8), "OpusTags");
  assert.equal(opusPacketSamples(new Uint8Array([0xfc])), 960);
  assert.equal(opusPacketSamples(new Uint8Array([0xfd])), 1920);
  assert.equal(opusPacketSamples(new Uint8Array([0xfb])), 960);
  assert.equal(opusPacketSamples(new Uint8Array([0xf4])), 480);
  assert.deepEqual(Array.from(ebmlSize(0x20)), [0xa0]);
  assert.deepEqual(Array.from(ebmlSize(200)), [0x40, 0xc8]);
});

test("WebM muxer writes EBML header, Segment, Info, A_OPUS track with OpusHead and SimpleBlocks", () => {
  const packets = fakePackets(10);
  const webm = muxWebMOpus(packets, { channels: 2 });
  assert.deepEqual(Array.from(webm.subarray(0, 4)), [0x1a, 0x45, 0xdf, 0xa3]);
  const text = Buffer.from(webm).toString("latin1");
  assert.ok(text.includes("webm"));
  assert.ok(text.includes("A_OPUS"));
  assert.ok(text.includes("OpusHead"));
  assert.ok(text.includes("AetherMix Pro"));
  // Segment element follows the EBML header
  const segIdx = text.indexOf(String.fromCharCode(0x18, 0x53, 0x80, 0x67));
  assert.ok(segIdx > 4);
  // CodecDelay element 0x56 0xAA present
  assert.ok(text.includes(String.fromCharCode(0x56, 0xaa)));
  // Each packet appears in the file
  for (const p of packets) assert.ok(Buffer.from(webm).includes(Buffer.from(p.data)));
  const blocks = text.split(String.fromCharCode(0xa3)).length - 1;
  assert.ok(blocks >= 10);
});

test("Ogg muxer writes BOS OpusHead, OpusTags, valid CRCs, granule positions and EOS", () => {
  const packets = fakePackets(200, 300); // 300-byte packets -> 2 segments each, forces multiple pages
  const ogg = muxOggOpus(packets, { channels: 2, preSkip: 312 });
  const pages = parseOggPages(ogg);
  assert.ok(pages.length >= 4);
  assert.equal(pages[0].headerType & 0x02, 0x02, "BOS");
  assert.equal(str(pages[0].data, 0, 8), "OpusHead");
  assert.equal(str(pages[1].data, 0, 8), "OpusTags");
  pages.forEach((p, i) => {
    assert.ok(p.crcOk, "crc page " + i);
    assert.equal(p.sequence, i);
  });
  const last = pages[pages.length - 1];
  assert.equal(last.headerType & 0x04, 0x04, "EOS");
  assert.equal(last.granule, 312 + 200 * 960);
  for (let i = 3; i < pages.length; i++) assert.ok(pages[i].granule > pages[i - 1].granule);
});
