import { packProjectArchive, unpackProjectArchive, decodeProjectAudio } from "./project-archive.js";
import { captureSessionState, applySessionState, SESSION_FORMAT } from "./presets.js";
import { DSP_INSERT_TYPES } from "./dsp/processors.js";
import { installMasterDsp } from "./dsp/dsp-host.js";

const INSERT_TYPES = new Set(["eq", "compressor", "saturator", "delay", "reverb", ...DSP_INSERT_TYPES]);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

export async function saveEngineProjectArchive(engine, name, extras = {}) {
  engine.init();
  if (!engine.masterDsp) await installMasterDsp(engine);
  const tracks = engine.tracks || [];
  for (const t of tracks) {
    if (!t.buffer) throw new Error("Track has no audio: " + (t.name || t.id));
  }
  const fullState = clone(captureSessionState(engine));
  const session = {
    masterVolumeDb: engine.masterVolumeDb ?? 0,
    masterDsp: engine.masterDsp ? clone(engine.masterDsp.getState()) : null,
    automation: fullState.automation,
    fullState,
  };
  if (extras.sidechainRouter) {
    session.sidechainRoutes = extras.sidechainRouter.listRoutes().map(
      ({ sourceTrackId, targetTrackId, insertId }) => ({ sourceTrackId, targetTrackId, insertId })
    );
  }
  const originalBuffers = new Map();
  const fades = extras.clipEditing;
  if (fades) {
    for (const t of tracks) {
      if (fades._originals.has(t.id)) originalBuffers.set(t.id, fades._originals.get(t.id));
    }
    session.clipEditing = {
      bpm: fades.bpm, snapEnabled: fades.snapEnabled, subdivision: fades.subdivision,
    };
  }
  const audioFormat = extras.audioFormat === "flac" ? "flac" : "wav";
  const bitDepth = audioFormat === "flac" ? 24 : 32;
  return packProjectArchive({ name }, session, tracks, { audioFormat, bitDepth, originalBuffers });
}

function validateTrack(t) {
  if (!isObject(t) || typeof t.id !== "string" || !t.id) {
    throw new Error("Project archive contains an invalid track.");
  }
  for (const key of ["volumeDb", "pan"]) {
    if (t[key] !== undefined && !Number.isFinite(t[key])) {
      throw new Error("Project archive contains an invalid track setting: " + key);
    }
  }
  if (t.inserts != null) {
    if (!Array.isArray(t.inserts)) throw new Error("Invalid track inserts in project archive.");
    for (const ins of t.inserts) {
      if (!isObject(ins) || !INSERT_TYPES.has(ins.type)) {
        throw new Error("Unknown insert type in project archive.");
      }
    }
  }
}

function prepare(bytes) {
  const unpacked = unpackProjectArchive(bytes);
  const { session, tracks, meta } = unpacked;
  if (!isObject(session) || !Array.isArray(tracks)) {
    throw new Error("Invalid project archive session.");
  }
  const ids = new Set();
  const audio = [];
  const originals = new Map();
  const legacy = meta.audioEncoding !== "wav-v2" && meta.audioEncoding !== "flac-v1";
  if (!legacy && !isObject(session.fullState)) {
    throw new Error("This archive does not contain a complete session.");
  }
  for (const t of tracks) {
    validateTrack(t);
    if (ids.has(t.id)) throw new Error("Duplicate track in project archive.");
    ids.add(t.id);
    if (!t.audioPath) throw new Error("Project archive is missing audio for track: " + (t.name || t.id));
    audio.push({
      id: t.id, name: t.name || "Track", color: t.color,
      audio: decodeProjectAudio(unpacked.audioFiles.get(t.audioPath), { allowLegacy: legacy }),
    });
    if (t.originalAudioPath) {
      originals.set(t.id, decodeProjectAudio(
        unpacked.originalAudioFiles.get(t.originalAudioPath), { allowLegacy: legacy }
      ));
    }
  }

  let state;
  if (!legacy) {
    state = clone(session.fullState);
    if (state.format !== SESSION_FORMAT || !Array.isArray(state.tracks) ||
        state.tracks.length !== tracks.length ||
        state.tracks.some((t, i) => !isObject(t) || t.id !== tracks[i].id)) {
      throw new Error("Project archive session does not match its tracks.");
    }
    state.tracks.forEach((t, i) => {
      validateTrack(t);
      audio[i].color = t.color;
    });
    for (const group of state.mixer?.groups || []) {
      validateTrack({ id: String(group?.id || ""), inserts: group?.inserts });
    }
  } else {
    state = {
      format: SESSION_FORMAT,
      tracks: tracks.map((t) => ({
        id: t.id, name: t.name, volumeDb: t.volumeDb ?? 0, pan: t.pan ?? 0,
        mute: Boolean(t.mute), solo: Boolean(t.solo), inserts: t.inserts || null,
      })),
      automation: session.automation || null,
    };
  }
  if (state.automation != null) {
    if (!isObject(state.automation) ||
        (state.automation.lanes !== undefined && !Array.isArray(state.automation.lanes))) {
      throw new Error("Invalid automation in project archive.");
    }
  }
  const routes = session.sidechainRoutes || [];
  if (!Array.isArray(routes) || routes.some((r) =>
      !isObject(r) || !ids.has(r.sourceTrackId) || !ids.has(r.targetTrackId) ||
      r.sourceTrackId === r.targetTrackId || typeof r.insertId !== "string")) {
    throw new Error("Invalid sidechain routing in project archive.");
  }
  return { unpacked, legacy, state, audio, originals, routes };
}

function bufferFromRecord(ctx, r) {
  const b = ctx.createBuffer(r.numberOfChannels, r.length, r.sampleRate);
  r.channels.forEach((ch, i) => b.getChannelData(i).set(ch));
  return b;
}

export async function restoreEngineProjectArchive(engine, bytes, extras = {}) {
  // Validate and decode everything before changing the current session.
  const p = prepare(bytes);
  engine.init();
  if (!engine.masterDsp) await installMasterDsp(engine);
  if (engine.workletsReady) await engine.workletsReady;

  // AudioBuffer validates sample rates and channel counts when created.
  const decoded = p.audio.map((a) => ({ ...a, buffer: bufferFromRecord(engine.ctx, a.audio) }));
  const originals = new Map(
    [...p.originals].map(([id, r]) => [id, bufferFromRecord(engine.ctx, r)])
  );

  const router = extras.sidechainRouter;
  const fades = extras.clipEditing;
  const previous = {
    state: clone(captureSessionState(engine)),
    tracks: engine.tracks.map((t) => ({ name: t.name, id: t.id, color: t.color, buffer: t.buffer })),
    routes: router ? router.listRoutes() : [],
    fades: fades ? {
      originals: new Map(fades._originals),
      bpm: fades.bpm, snapEnabled: fades.snapEnabled, subdivision: fades.subdivision,
    } : null,
  };

  const apply = (tracks, state, legacy = false) => {
    if (router) router.clearAll();
    engine.stop();
    for (const t of [...engine.tracks]) {
      engine.removeTrack(t.id);
      try { t.dispose?.(); } catch {}
    }
    engine._removedTrackCache?.clear();
    let maxSeq = 1;
    for (const t of tracks) {
      engine.addTrack(t.name || "Track", t.buffer, { id: t.id, color: t.color });
      const m = /^trk_(\d+)$/.exec(t.id);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]) + 1);
    }
    engine._trackSeq = maxSeq;
    applySessionState(engine, state, { restoreTracks: true });
    if (legacy) {
      if (Number.isFinite(p.unpacked.session.masterVolumeDb)) {
        engine.setMasterVolume(p.unpacked.session.masterVolumeDb);
      }
      if (engine.masterDsp && p.unpacked.session.masterDsp) {
        engine.masterDsp.setState(p.unpacked.session.masterDsp);
      }
    }
  };

  const connectRoutes = (routes) => {
    if (!routes.length) return;
    if (!router) throw new Error("Sidechain routing is not ready. Try importing again.");
    for (const r of routes) {
      const result = router.connect(r.sourceTrackId, r.targetTrackId, r.insertId);
      if (!result.ok) throw new Error("Could not restore sidechain: " + result.error);
    }
  };

  const restoreFades = (fadeSnap) => {
    if (!fades || !fadeSnap) return;
    fades._originals = new Map(fadeSnap.originals);
    fades.bpm = fadeSnap.bpm;
    fades.snapEnabled = fadeSnap.snapEnabled;
    fades.subdivision = fadeSnap.subdivision;
  };

  const nextFadeSnap = fades ? {
    originals: new Map(originals),
    bpm: isObject(p.unpacked.session.clipEditing) && Number.isFinite(p.unpacked.session.clipEditing.bpm)
      ? p.unpacked.session.clipEditing.bpm : fades.bpm,
    snapEnabled: isObject(p.unpacked.session.clipEditing) && typeof p.unpacked.session.clipEditing.snapEnabled === "boolean"
      ? p.unpacked.session.clipEditing.snapEnabled : fades.snapEnabled,
    subdivision: isObject(p.unpacked.session.clipEditing) && Number.isFinite(p.unpacked.session.clipEditing.subdivision)
      ? p.unpacked.session.clipEditing.subdivision : fades.subdivision,
  } : null;

  try {
    apply(decoded, p.state, p.legacy);
    connectRoutes(p.routes);
    restoreFades(nextFadeSnap);
    extras.syncUI?.();
  } catch (err) {
    apply(previous.tracks, previous.state);
    connectRoutes(previous.routes);
    restoreFades(previous.fades);
    try { extras.syncUI?.(); } catch {}
    throw err;
  }

  if (extras.history && typeof extras.history.pushCommand === "function") {
    const label = "Import .aethermix: " + (p.unpacked.meta.name || "Project");
    extras.history.pushCommand({
      label,
      undo: () => {
        apply(previous.tracks, previous.state, false);
        connectRoutes(previous.routes);
        restoreFades(previous.fades);
        try { extras.syncUI?.(); } catch {}
        engine._notify();
      },
      redo: () => {
        apply(decoded, p.state, p.legacy);
        connectRoutes(p.routes);
        restoreFades(nextFadeSnap);
        try { extras.syncUI?.(); } catch {}
        engine._notify();
      },
    });
  } else {
    extras.history?.clear();
  }
  engine._notify();
  return p.unpacked;
}
