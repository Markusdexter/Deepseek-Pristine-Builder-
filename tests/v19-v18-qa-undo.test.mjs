import test from "node:test";
import assert from "node:assert/strict";
import { SidechainRouter } from "../src/sidechain-router.js";
import { HistoryManager } from "../src/history.js";
import { saveEngineProjectArchive, restoreEngineProjectArchive } from "../src/project-archive-session.js";

test("V19-4: SidechainRouter connectWithHistory & disconnectWithHistory support full undo/redo", () => {
  const links = [];
  const makeGain = (name) => ({
    name,
    connect(dst) { links.push([name, dst.name]); },
    disconnect(dst) {
      const idx = links.findIndex(([a, b]) => a === name && b === dst.name);
      if (idx >= 0) links.splice(idx, 1);
    },
  });
  const srcTrack = { id: "trk_1", name: "Kick", output: makeGain("kickOut"), inserts: [] };
  const scIn = makeGain("bassScIn");
  const tgtTrack = {
    id: "trk_2",
    name: "Bass",
    output: makeGain("bassOut"),
    inserts: [{ id: "ins_1", type: "specproc", processor: { supportsSidechain: true, sidechainInput: scIn } }],
  };
  const engine = { tracks: [srcTrack, tgtTrack] };
  const router = new SidechainRouter(engine);
  const history = new HistoryManager({ capture: () => ({}), restore: () => {} });

  const r1 = router.connectWithHistory("trk_1", "trk_2", "ins_1", history);
  assert.equal(r1.ok, true);
  assert.equal(router.listRoutes().length, 1);
  assert.equal(history.canUndo(), true);

  assert.equal(history.undo(), true);
  assert.equal(router.listRoutes().length, 0);
  assert.equal(links.length, 0);

  assert.equal(history.redo(), true);
  assert.equal(router.listRoutes().length, 1);
  assert.equal(links.length, 1);

  const d1 = router.disconnectWithHistory("trk_2", "ins_1", history);
  assert.equal(d1, true);
  assert.equal(router.listRoutes().length, 0);

  assert.equal(history.undo(), true);
  assert.equal(router.listRoutes().length, 1);
  assert.equal(history.redo(), true);
  assert.equal(router.listRoutes().length, 0);
});

test("V19-4: restoreEngineProjectArchive pushes undoable command that restores prior tracks on undo and re-imports on redo", async () => {
  const makeBuf = (val) => {
    const ch = new Float32Array(64).fill(val);
    return { numberOfChannels: 1, sampleRate: 48000, length: 64, duration: 64 / 48000, getChannelData: () => ch };
  };
  const noopProc = () => ({ getState: () => ({}), setState: () => {} });
  const makeTrack = (id, name, buffer) => ({
    id, name, buffer, volumeDb: 0, pan: 0, mute: false, solo: false, inserts: [], eq: noopProc(), compressor: noopProc(), saturator: noopProc(), delay: noopProc(), reverb: noopProc(),
    reverbSend: 0, delaySend: 0,
    setVolume(v) { this.volumeDb = v; },
    setPan(p) { this.pan = p; },
    setMute(m) { this.mute = m; },
    setSolo(s) { this.solo = s; },
    setReverbSend(v) { this.reverbSend = v; },
    setDelaySend(v) { this.delaySend = v; },
    setCompressor() {},
    setEQ() {},
    getInsertsState() { return []; },
    setInsertsState() {},
  });
  const engine = {
    ctx: {
      createBuffer: (nc, len, sr) => {
        const arrs = Array.from({ length: nc }, () => new Float32Array(len));
        return { numberOfChannels: nc, length: len, sampleRate: sr, duration: len / sr, getChannelData: (c) => arrs[c] };
      },
    },
    tracks: [makeTrack("trk_9", "Imported Lead", makeBuf(0.6))],
    masterVolumeDb: -3,
    loop: true,
    masterDsp: noopProc(),
    masterEQ: noopProc(),
    masterSaturator: noopProc(),
    masterMultiband: noopProc(),
    masterImager: noopProc(),
    masterLimiter: noopProc(),
    automation: { toJSON: () => ({ lanes: [] }), fromJSON: () => {} },
    _removedTrackCache: new Map(),
    init() {},
    stop() {},
    setMasterVolume(v) { this.masterVolumeDb = v; },
    addTrack(name, buffer, opts = {}) {
      const t = makeTrack(opts.id || "trk_99", name, buffer);
      this.tracks.push(t);
      return t;
    },
    removeTrack(id) { this.tracks = this.tracks.filter((t) => t.id !== id); },
    updateMuteSolo() {},
    _notify() {},
  };

  const archiveBytes = await saveEngineProjectArchive(engine, "Imported Project");
  engine.tracks = [makeTrack("trk_1", "Original Mix", makeBuf(0.2))];
  engine.masterVolumeDb = 0;

  const history = new HistoryManager({ capture: () => ({}), restore: () => {} });
  await restoreEngineProjectArchive(engine, archiveBytes, { history });
  assert.equal(engine.tracks[0].name, "Imported Lead");
  assert.equal(history.canUndo(), true);

  assert.equal(history.undo(), true);
  assert.equal(engine.tracks[0].name, "Original Mix");

  assert.equal(history.redo(), true);
  assert.equal(engine.tracks[0].name, "Imported Lead");
});
