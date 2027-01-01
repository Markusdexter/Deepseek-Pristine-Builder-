import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeWavArrayBuffer, encodeWavBlob } from "../src/audio-engine.js";
import { makeBuffer, sine } from "./helpers.mjs";

const str = (view, off, len) => String.fromCharCode(...Array.from({ length: len }, (_, i) => view.getUint8(off + i)));

for (const bits of [16, 24]) {
  test("WAV header is correct for " + bits + "-bit stereo PCM", async () => {
    const sr = 44100;
    const L = sine(440, sr, 0.25, 0.5);
    const R = sine(660, sr, 0.25, 0.5);
    const buf = makeBuffer([L, R], sr);
    const ab = encodeWavArrayBuffer(buf, bits, { dither: false });
    const v = new DataView(ab);
    const bytesPerSample = bits / 8;
    const dataSize = buf.length * 2 * bytesPerSample;

    assert.equal(ab.byteLength, 44 + dataSize);
    assert.equal(str(v, 0, 4), "RIFF");
    assert.equal(v.getUint32(4, true), 36 + dataSize);
    assert.equal(str(v, 8, 4), "WAVE");
    assert.equal(str(v, 12, 4), "fmt ");
    assert.equal(v.getUint32(16, true), 16);
    assert.equal(v.getUint16(20, true), 1, "PCM format");
    assert.equal(v.getUint16(22, true), 2, "channels");
    assert.equal(v.getUint32(24, true), sr, "sample rate");
    assert.equal(v.getUint32(28, true), sr * 2 * bytesPerSample, "byte rate");
    assert.equal(v.getUint16(32, true), 2 * bytesPerSample, "block align");
    assert.equal(v.getUint16(34, true), bits, "bits per sample");
    assert.equal(str(v, 36, 4), "data");
    assert.equal(v.getUint32(40, true), dataSize);

    // Sample content round-trips (no dither) within 1 LSB, interleaved L/R.
    const maxInt = bits === 16 ? 32767 : 8388607;
    for (let i = 0; i < buf.length; i += 97) {
      for (let c = 0; c < 2; c++) {
        const off = 44 + (i * 2 + c) * bytesPerSample;
        let val;
        if (bits === 16) val = v.getInt16(off, true);
        else {
          val = v.getUint8(off) | (v.getUint8(off + 1) << 8) | (v.getUint8(off + 2) << 16);
          if (val & 0x800000) val -= 0x1000000;
        }
        const expected = Math.round((c === 0 ? L[i] : R[i]) * maxInt);
        assert.ok(Math.abs(val - expected) <= 1, "sample mismatch at " + i + "/" + c);
      }
    }
  });
}

test("WAV encoding clamps overs and Blob wrapper has audio/wav type", async () => {
  const sr = 48000;
  const L = new Float32Array([1.5, -1.5, 0]);
  const ab = encodeWavArrayBuffer(makeBuffer([L], sr), 16, { dither: false });
  const v = new DataView(ab);
  assert.equal(v.getInt16(44, true), 32767);
  assert.equal(v.getInt16(46, true), -32767);
  const blob = encodeWavBlob(makeBuffer([L, L], sr), 24);
  assert.equal(blob.type, "audio/wav");
  assert.equal(blob.size, 44 + 3 * 2 * 3);
});
