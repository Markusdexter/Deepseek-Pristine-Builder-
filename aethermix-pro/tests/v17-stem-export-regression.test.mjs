import test from "node:test";
import assert from "node:assert/strict";
import { exportStemBatchZip, measureBufferLufs } from "../src/stem-batch-export.js";
import { readWavLoudnessMetadata } from "../src/dsp/spectral-delivery-v14.js";

function makeBuffer(left = 0.05, right = left) {
  const sr = 48000, length = sr;
  const data = [left, right].map(amp => Float32Array.from({ length }, (_, i) => amp * Math.sin(2 * Math.PI * 1000 * i / sr)));
  return { numberOfChannels: 2, sampleRate: sr, length, getChannelData: ch => data[ch] };
}

function zipEntries(bytes) {
  const b = Buffer.from(bytes), entries = {};
  for (let p = 0; b.readUInt32LE(p) === 0x04034b50;) {
    const size = b.readUInt32LE(p + 18), nameLen = b.readUInt16LE(p + 26), extra = b.readUInt16LE(p + 28);
    const name = b.toString("utf8", p + 30, p + 30 + nameLen);
    const start = p + 30 + nameLen + extra;
    entries[name] = b.subarray(start, start + size);
    p = start + size;
  }
  return entries;
}

async function run(buffer, opts) {
  const engine = { tracks: [{ name: "Tone", muted: true, solo: false }], renderOffline: async () => buffer };
  const result = await exportStemBatchZip(engine, { dither: "none", ...opts });
  const entries = zipEntries(result.zipBytes);
  const wav = entries[result.manifest[0].filename];
  const bits = wav.readUInt16LE(34), format = wav.readUInt16LE(20);
  const size = wav.readUInt32LE(40), step = bits / 8;
  const data = [new Float32Array(size / step / 2), new Float32Array(size / step / 2)];
  for (let i = 0; i < size / step; i++) {
    const p = 44 + i * step;
    data[i % 2][Math.floor(i / 2)] = format === 3 ? wav.readFloatLE(p) : wav.readIntLE(p, step) / (2 ** (bits - 1) - 1);
  }
  const decoded = { numberOfChannels: 2, sampleRate: 48000, length: data[0].length, getChannelData: ch => data[ch] };
  const ab = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
  return {
    bits, format, decoded,
    manifest: JSON.parse(entries["manifest.json"].toString()).stems[0],
    metadata: readWavLoudnessMetadata(ab),
    filename: result.manifest[0].filename,
    engine,
  };
}

for (const bitDepth of [16, 24, 32]) {
  test(`stem ZIP export writes requested ${bitDepth}-bit WAV and measured peaks`, async () => {
    const b = makeBuffer(0.05, 0.2);
    const r = await run(b, { bitDepth });
    assert.equal(r.bits, bitDepth);
    assert.equal(r.format, bitDepth === 32 ? 3 : 1);
    assert.equal(r.manifest.bitDepth, bitDepth);
    assert.ok(Math.abs(r.manifest.truePeakDbtp - 20 * Math.log10(0.2)) < 0.1, JSON.stringify(r.manifest));
    assert.ok(Math.abs(r.metadata.bext.maxTruePeakDbTp - r.manifest.truePeakDbtp) < 0.02);
    assert.ok(Math.abs(r.decoded.getChannelData(0)[12] - b.getChannelData(0)[12]) < 0.0001);
    assert.equal(r.engine.tracks[0].muted, true);
  });

  test(`normalized stem ZIP export changes ${bitDepth}-bit audio and records exported levels`, async () => {
    const b = makeBuffer();
    const original = b.getChannelData(0).slice();
    const r = await run(b, { bitDepth, normalizeLufs: -14 });
    assert.equal(r.bits, bitDepth);
    const actual = measureBufferLufs(r.decoded);
    assert.ok(Math.abs(actual + 14) < 0.1, `actual ${actual}`);
    assert.ok(Math.abs(r.manifest.integratedLufs - actual) < 0.1);
    assert.ok(Math.abs(r.metadata.bext.integratedLufs - actual) < 0.1);
    const peak = Math.max(...r.decoded.getChannelData(0).map(Math.abs));
    assert.ok(Math.abs(r.manifest.truePeakDbtp - 20 * Math.log10(peak)) < 0.1);
    assert.deepEqual(b.getChannelData(0), original);
  });
}

test("normalized stem export prevents clipping and handles silent tracks", async () => {
  const spiky = makeBuffer(0.001, 0.001);
  spiky.getChannelData(0)[100] = 0.9;
  const r = await run(spiky, { bitDepth: 24, normalizeLufs: -6 });
  assert.ok(r.manifest.truePeakDbtp <= -0.99, JSON.stringify(r.manifest));
  const silent = await run(makeBuffer(0, 0), { bitDepth: 32, normalizeLufs: -14 });
  assert.equal(silent.manifest.integratedLufs, -70);
  assert.equal(silent.manifest.truePeakDbtp, null);
  assert.ok(silent.decoded.getChannelData(0).every(v => v === 0));
});
