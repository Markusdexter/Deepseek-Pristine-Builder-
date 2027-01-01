import test from "node:test";
import assert from "node:assert/strict";
import { AudioEngine } from "../src/audio-engine.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { readWavLoudnessMetadata } from "../src/dsp/spectral-delivery-v14.js";

function makeBuffer(channels = 2, length = 4801) {
  const data = Array.from({ length: channels }, (_, c) =>
    Float32Array.from({ length }, (_, i) => 0.2 * Math.sin(i * (c === 0 ? 0.05 : 0.07))));
  return {
    numberOfChannels: channels,
    sampleRate: 48000,
    length,
    duration: length / 48000,
    getChannelData: (c) => data[c],
  };
}

function origin(wav) {
  const bytes = Buffer.from(wav);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    if (id === "bext") {
      return [
        bytes.toString("ascii", offset + 8 + 320, offset + 8 + 330),
        bytes.toString("ascii", offset + 8 + 330, offset + 8 + 338),
      ];
    }
    offset += 8 + size + (size & 1);
  }
  assert.fail("BWF metadata chunk missing");
}

for (const bits of [16, 24, 32]) {
  test(`master export embeds optional loudness metadata in ${bits}-bit WAV`, async () => {
    const buffer = makeBuffer();
    const engine = { renderOffline: async () => buffer };
    for (const includeBwf of [true, false]) {
      const result = await AudioEngine.prototype.exportWav.call(engine, {
        bitDepth: bits, dither: "none", includeBwf,
      });
      const wav = await result.blob.arrayBuffer();
      const meta = readWavLoudnessMetadata(wav);
      assert.equal(meta.hasBext, includeBwf);
      assert.equal(meta.hasIxml, includeBwf);
      assert.equal(new DataView(wav).getUint32(4, true), wav.byteLength - 8);

      const plain = encodeWavArrayBuffer(result.verification.buffer, bits, { dither: "none" });
      assert.deepEqual(
        Buffer.from(wav).subarray(8, plain.byteLength),
        Buffer.from(plain).subarray(8)
      );
      if (includeBwf) {
        assert.ok(Math.abs(meta.bext.integratedLufs - result.verification.finalLUFS) < 0.02);
        assert.ok(Math.abs(meta.bext.maxTruePeakDbTp - result.verification.verifiedTruePeakDb) < 0.02);
      } else {
        assert.equal(wav.byteLength, plain.byteLength);
      }
    }
  });
}

test("BWF export records the current local date and time unless explicitly supplied", (t) => {
  const buffer = makeBuffer(1, 3);
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2027, 0, 2, 3, 4, 5).getTime() });
  for (const bits of [16, 24, 32]) {
    const current = encodeWavArrayBuffer(buffer, bits, { dither: "none", includeBwf: true });
    assert.deepEqual(origin(current), ["2027-01-02", "03:04:05"]);
    const explicit = encodeWavArrayBuffer(buffer, bits, {
      dither: "none",
      includeBwf: true,
      bwfMetadata: { originationDate: "2025-05-06", originationTime: "07:08:09" },
    });
    assert.deepEqual(origin(explicit), ["2025-05-06", "07:08:09"]);
  }
});
