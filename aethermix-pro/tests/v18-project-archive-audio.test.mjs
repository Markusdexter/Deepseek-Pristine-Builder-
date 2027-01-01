import test from "node:test";
import assert from "node:assert/strict";
import { packProjectArchive, unpackProjectArchive, decodeProjectWav } from "../src/project-archive.js";
import { buildStoreZip } from "../src/stem-batch-export.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { restoreEngineProjectArchive } from "../src/project-archive-session.js";

const samples = new Float32Array([0, 0.25, -0.5, 1.25, -1.5, 0.000123]);
const mono = { numberOfChannels: 1, sampleRate: 44100, length: samples.length, getChannelData: () => samples };

for (const bitDepth of [16, 24, 32]) {
  test(`project archive writes and reads valid ${bitDepth}-bit WAV audio`, () => {
    const archive = unpackProjectArchive(packProjectArchive({}, {}, [{ id: "trk_1", name: "Mono", buffer: mono }], { bitDepth }));
    const wav = archive.audioFiles.get("audio/trk_1.wav");
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    assert.equal(view.getUint16(20, true), bitDepth === 32 ? 3 : 1);
    assert.equal(view.getUint16(34, true), bitDepth);
    const audio = decodeProjectWav(wav);
    assert.equal(audio.sampleRate, 44100);
    assert.equal(audio.numberOfChannels, 1);
    if (bitDepth === 32) assert.deepEqual(audio.channels[0], samples);
    else {
      const tolerance = bitDepth === 16 ? 1 / 32767 : 1 / 8388607;
      samples.forEach((s, i) => assert.ok(Math.abs(audio.channels[0][i] - Math.max(-1, Math.min(1, s))) <= tolerance));
    }
    assert.deepEqual([...samples], [...new Float32Array([0, 0.25, -0.5, 1.25, -1.5, 0.000123])]);
  });
}

test("project archive decodes audio from the initial v1.8 writer", () => {
  const wav = Buffer.from(encodeWavArrayBuffer(mono, 24, "none"));
  wav.writeUInt16LE(0, 34);
  assert.throws(() => decodeProjectWav(wav), /Unsupported/);
  const decoded = decodeProjectWav(wav, { allowLegacy: true });
  assert.ok(Math.abs(decoded.channels[0][1] - 0.25) < 1e-6);
  assert.ok(Math.abs(decoded.channels[0][2] + 0.5) < 1e-6);
});

test("invalid project archive audio or tracks leave the current session untouched", async () => {
  const current = { id: "current" };
  let initialized = false;
  const engine = { tracks: [current], init() { initialized = true; } };
  const good = unpackProjectArchive(packProjectArchive({}, {}, [], { bitDepth: 32 }));
  const make = (entries) => buildStoreZip(entries);

  const missing = make([{
    name: "project.json",
    data: new TextEncoder().encode(JSON.stringify({
      meta: { format: "aethermix-archive-v1" },
      session: {},
      tracks: [{ id: "trk_1", name: "Missing", audioPath: "audio/trk_1.wav" }],
    })),
  }]);
  await assert.rejects(restoreEngineProjectArchive(engine, missing), /missing/i);

  const valid = packProjectArchive({}, {}, [{ id: "trk_1", name: "Mono", buffer: mono }], { bitDepth: 32 });
  const bad = valid.slice();
  bad[45] ^= 255;
  await assert.rejects(restoreEngineProjectArchive(engine, bad), /CRC-32/);

  const unknown = make([
    {
      name: "project.json",
      data: new TextEncoder().encode(JSON.stringify({
        meta: { format: "aethermix-archive-v1" },
        session: good.session,
        tracks: [{ id: "trk_1", audioPath: "audio/trk_1.wav", inserts: [{ type: "unknown" }] }],
      })),
    },
    { name: "audio/trk_1.wav", data: new Uint8Array(encodeWavArrayBuffer(mono, 32, "none")) },
  ]);
  await assert.rejects(restoreEngineProjectArchive(engine, unknown), /Unknown insert/);
  assert.equal(engine.tracks[0], current);
  assert.equal(initialized, false);
});
