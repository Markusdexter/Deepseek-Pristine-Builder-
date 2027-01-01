import { getClosedLoopLive } from "./closed-loop-live.js";
/**
 * AetherMix Pro — Preset Manager & Session Serialization
 *
 *  - Factory genre mastering presets (Pop, EDM, Hip-Hop, Rock, Acoustic, Podcast, Lo-Fi, ...)
 *  - User presets persisted to localStorage
 *  - JSON import / export (single preset or full session)
 *  - Full session state capture/apply used by presets, undo/redo and (future) autosave.
 *
 * The module only touches the engine through public getters/setters, so capture and
 * apply are pure data transforms around the audio graph.
 */

export const SESSION_FORMAT = "aethermix-pro-session";
export const PRESET_FORMAT = "aethermix-pro-preset";
export const SCHEMA_VERSION = 2;
const STORAGE_KEY = "aethermix-pro.userPresets.v2";

/* ------------------------------------------------------------------ *
 * Session state serialization
 * ------------------------------------------------------------------ */

/**
 * Capture the complete serializable session: master chain, master output, and per-track
 * mixer settings. Audio buffers are referenced by track id/name only (not embedded).
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @returns {object}
 */
export function captureSessionState(engine) {
  const master = engine.masterEQ
    ? {
        eq: engine.masterEQ.getState(),
        saturator: engine.masterSaturator.getState(),
        multiband: engine.masterMultiband.getState(),
        imager: engine.masterImager.getState(),
        limiter: engine.masterLimiter.getState(),
        outputDb: engine.masterVolumeDb,
        ...(engine.closedLoopMaster?.stages.length ? { closedLoop: engine.closedLoopMaster.getState() } : {}),
        dsp: engine.masterDsp ? engine.masterDsp.getState() : undefined // v1.3 DSP
      }
    : null;

  const auxBuses = (engine.reverbBus || engine.delayBus)
    ? {
        reverb: engine.reverbBus ? engine.reverbBus.getState() : null,
        delay: engine.delayBus ? engine.delayBus.getState() : null
      }
    : null;

  return {
    format: SESSION_FORMAT,
    version: SCHEMA_VERSION,
    loop: engine.loop,
    master,
    auxBuses,
    automation: engine.automation ? engine.automation.toJSON() : null, // v1.3 AUTOMATION
    tracks: engine.tracks.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      volumeDb: t.volumeDb,
      pan: t.pan,
      mute: t.mute,
      solo: t.solo,
      compBypass: t.compBypass,
      compThreshold: t.compThreshold,
      compRatio: t.compRatio,
      sendReverb: typeof t.sendReverbLevel === "number" ? t.sendReverbLevel : 0,
      sendDelay: typeof t.sendDelayLevel === "number" ? t.sendDelayLevel : 0,
      inserts: typeof t.getInsertsState === "function" ? t.getInsertsState() : null,
      eq: t.eq.getState(),
      // v1.3 MIXER: per-track workflow fields (order follows the engine.tracks array order)
      trimDb: typeof t.trimDb === "number" ? t.trimDb : 0,
      polarity: Boolean(t.polarity),
      width: typeof t.width === "number" ? t.width : 1,
      groupId: t.groupId || null,
      vcaIds: Array.isArray(t.vcaIds) ? [...t.vcaIds] : [],
      armed: Boolean(t.armed)
    })),
    // v1.3 MIXER: subgroup buses, VCA groups, aux solo-safe flags, console view
    mixer: typeof engine.getMixerState === "function" ? engine.getMixerState() : undefined
  };
}

/**
 * Apply a previously captured session state.
 *
 * Track handling:
 *  - Tracks are matched by id.
 *  - Tracks present in the engine but absent from the state are removed. Removed Track
 *    objects are cached (with their AudioBuffers) so that undo can restore them intact.
 *  - Tracks present in the state but missing from the engine are re-created from the cache.
 *
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {object} state
 * @param {{ restoreTracks?: boolean }} [opts]
 */
export function applySessionState(engine, state, opts = {}) {
  if (!state || typeof state !== "object") throw new Error("Invalid session state.");
  engine.init();
  const restoreTracks = opts.restoreTracks !== false;

  if (!engine._removedTrackCache) engine._removedTrackCache = new Map();
  const cache = engine._removedTrackCache;

  if (restoreTracks && Array.isArray(state.tracks)) {
    const wanted = state.tracks;
    const wantedIds = new Set(wanted.map((t) => t.id));

    for (const t of [...engine.tracks]) {
      if (!wantedIds.has(t.id)) {
        cache.set(t.id, t);
        engine.removeTrack(t.id);
      }
    }

    const ordered = [];
    for (const ts of wanted) {
      let track = engine.tracks.find((t) => t.id === ts.id);
      if (!track && cache.has(ts.id)) {
        track = cache.get(ts.id);
        cache.delete(ts.id);
        if (typeof engine._connectTrackToBuses === "function") engine._connectTrackToBuses(track);
        else { try { track.output.connect(engine.masterBus); } catch {} }
        engine.tracks.push(track);
      }
      if (!track) continue; // audio for this track is no longer available
      ordered.push(track);
      applyTrackState(engine, track, ts);
    }
    for (const t of engine.tracks) if (!ordered.includes(t)) ordered.push(t);
    engine.tracks = ordered;
    engine.updateMuteSolo();
  } else if (Array.isArray(state.tracks)) {
    // Imported session: match by name (ids differ between sessions) and apply settings only.
    for (const ts of state.tracks) {
      const track = engine.tracks.find((t) => t.name === ts.name);
      if (track) applyTrackState(engine, track, ts);
    }
    engine.updateMuteSolo();
  }

  // v1.3 MIXER: restore groups/VCAs and per-track mixer fields (defaults for older sessions)
  if (typeof engine.applyMixerState === "function") {
    const byName = !(restoreTracks && Array.isArray(state.tracks));
    engine.applyMixerState(byName ? { ...state, __matchByName: true } : state);
  }

  if (state.master) applyMasterState(engine, state.master);
  if (state.master) {
    if (Array.isArray(state.master.closedLoop) && state.master.closedLoop.length) {
      getClosedLoopLive(engine).setState(state.master.closedLoop);
    } else if (engine.closedLoopMaster) {
      engine.closedLoopMaster.setState([]);
    }
  }
  if (state.auxBuses) {
    if (state.auxBuses.reverb && engine.reverbBus) engine.reverbBus.setState(state.auxBuses.reverb);
    if (state.auxBuses.delay && engine.delayBus) engine.delayBus.setState(state.auxBuses.delay);
  }
  if (typeof state.loop === "boolean") engine.loop = state.loop;
  // v1.3 AUTOMATION: restore automation lanes (older sessions without automation load with none).
  // Imported sessions match tracks by name, so lane keys are remapped from saved ids to live ids.
  if (engine.automation) {
    if (state.automation && typeof state.automation === "object") {
      let keyMap;
      if (!restoreTracks && Array.isArray(state.tracks)) {
        const idToLive = new Map();
        for (const ts of state.tracks) {
          const live = engine.tracks.find((t) => t.name === ts.name);
          if (live) idToLive.set(ts.id, live.id);
        }
        keyMap = (key) => {
          const parts = String(key).split(":");
          if (parts[0] !== "track") return key;
          const liveId = idToLive.get(parts[1]);
          return liveId ? "track:" + liveId + ":" + parts.slice(2).join(":") : null;
        };
      }
      engine.automation.fromJSON(state.automation, { keyMap });
    } else {
      engine.automation.fromJSON(null);
    }
  }
  engine._notify();
}

/** Apply per-track mixer settings. */
export function applyTrackState(engine, track, ts) {
  if (typeof ts.name === "string") track.name = ts.name;
  if (typeof ts.volumeDb === "number") track.setVolume(ts.volumeDb);
  if (typeof ts.pan === "number") track.setPan(ts.pan);
  if (typeof ts.mute === "boolean") track.mute = ts.mute;
  if (typeof ts.solo === "boolean") track.solo = ts.solo;
  track.setCompressor({
    bypass: typeof ts.compBypass === "boolean" ? ts.compBypass : undefined,
    threshold: typeof ts.compThreshold === "number" ? ts.compThreshold : undefined,
    ratio: typeof ts.compRatio === "number" ? ts.compRatio : undefined
  });
  if (Array.isArray(ts.inserts) && typeof track.setInsertsState === "function") {
    track.setInsertsState(ts.inserts);
  } else if (ts.eq && track.eq) {
    track.eq.setState(ts.eq);
  }
  if (typeof ts.sendReverb === "number" && typeof track.setSendReverb === "function") {
    track.setSendReverb(ts.sendReverb);
  }
  if (typeof ts.sendDelay === "number" && typeof track.setSendDelay === "function") {
    track.setSendDelay(ts.sendDelay);
  }
}

/**
 * Apply master-chain settings (used by presets and session restore).
 * Missing sections are left untouched, so a preset may define only part of the chain.
 */
export function applyMasterState(engine, m) {
  if (!m) return;
  engine.init();
  if (m.eq) engine.masterEQ.setState(m.eq);
  if (m.saturator) engine.masterSaturator.setState(m.saturator);
  if (m.multiband) engine.masterMultiband.setState(m.multiband);
  if (m.imager) engine.masterImager.setState(m.imager);
  if (m.limiter) engine.masterLimiter.setState(m.limiter);
  // v1.3 DSP: restore master DSP rack; older sessions/presets without it reset to bypassed defaults
  if (engine.masterDsp) {
    if (m.dsp) engine.masterDsp.setState(m.dsp);
    else engine.masterDsp.resetToDefaults();
  }
  if (typeof m.outputDb === "number") engine.setMasterVolume(m.outputDb);
}

/* ------------------------------------------------------------------ *
 * Factory presets
 * ------------------------------------------------------------------ */

/** Build a 6-band master EQ state from per-band overrides keyed by band index. */
function eqState(overrides = {}) {
  const bands = [
    { name: "HPF", type: "highpass", frequency: 30, gain: 0, Q: 0.707, enabled: true },
    { name: "Low Shelf", type: "lowshelf", frequency: 90, gain: 0, Q: 0.707, enabled: true },
    { name: "Low Mid", type: "peaking", frequency: 320, gain: 0, Q: 1.2, enabled: true },
    { name: "High Mid", type: "peaking", frequency: 1400, gain: 0, Q: 1.2, enabled: true },
    { name: "Presence", type: "peaking", frequency: 4800, gain: 0, Q: 1.0, enabled: true },
    { name: "Air Shelf", type: "highshelf", frequency: 10500, gain: 0, Q: 0.707, enabled: true }
  ];
  for (const [idx, patch] of Object.entries(overrides)) Object.assign(bands[Number(idx)], patch);
  return { bypass: false, bands };
}

function mbState({ lowX = 250, highX = 3200, low = {}, mid = {}, high = {}, bypass = false } = {}) {
  const base = [
    { name: "Low", threshold: -18, ratio: 3.0, attack: 0.015, release: 0.18, makeupDb: 0, solo: false, bypass: false },
    { name: "Mid", threshold: -16, ratio: 2.5, attack: 0.010, release: 0.14, makeupDb: 0, solo: false, bypass: false },
    { name: "High", threshold: -14, ratio: 2.5, attack: 0.005, release: 0.10, makeupDb: 0, solo: false, bypass: false }
  ];
  Object.assign(base[0], low);
  Object.assign(base[1], mid);
  Object.assign(base[2], high);
  return { bypass, lowCrossover: lowX, highCrossover: highX, bands: base };
}

/**
 * Factory mastering presets. "target" documents the intended delivery loudness.
 */
export const FACTORY_PRESETS = [
  {
    id: "factory-init", name: "Init (Flat)", genre: "Utility",
    description: "Neutral chain: all processing at defaults, -1 dBTP ceiling.",
    target: { lufs: -14, truePeak: -1 },
    master: {
      eq: eqState(), saturator: { bypass: false, drive: 0.25, mix: 0 },
      multiband: mbState({ low: { ratio: 1 }, mid: { ratio: 1 }, high: { ratio: 1 } }),
      imager: { bypass: false, width: 1.0 }, limiter: { bypass: false, driveDb: 0, ceilingDb: -1, release: 0.08 }, outputDb: 0
    }
  },
  {
    id: "factory-pop", name: "Pop Master", genre: "Pop",
    description: "Bright, polished and loud. Gentle low shelf, presence lift, tight multiband glue.",
    target: { lufs: -9, truePeak: -1 },
    master: {
      eq: eqState({ 1: { gain: 1.0 }, 2: { gain: -0.8 }, 4: { gain: 1.2 }, 5: { gain: 1.5 } }),
      saturator: { bypass: false, drive: 0.22, mix: 0.25 },
      multiband: mbState({ low: { threshold: -20, ratio: 3 }, mid: { threshold: -18, ratio: 2.5 }, high: { threshold: -16, ratio: 2.2 } }),
      imager: { bypass: false, width: 1.15 }, limiter: { bypass: false, driveDb: 4, ceilingDb: -1, release: 0.07 }, outputDb: 0
    }
  },
  {
    id: "factory-edm", name: "EDM Club", genre: "EDM",
    description: "Maximum impact: sub weight, scooped low-mids, wide highs, aggressive limiting.",
    target: { lufs: -7, truePeak: -0.5 },
    master: {
      eq: eqState({ 0: { frequency: 25 }, 1: { frequency: 70, gain: 2.0 }, 2: { frequency: 300, gain: -1.5 }, 5: { gain: 2.0 } }),
      saturator: { bypass: false, drive: 0.35, mix: 0.35 },
      multiband: mbState({ lowX: 150, highX: 4000, low: { threshold: -22, ratio: 4, release: 0.12 }, mid: { threshold: -18, ratio: 3 }, high: { threshold: -16, ratio: 2.5 } }),
      imager: { bypass: false, width: 1.3 }, limiter: { bypass: false, driveDb: 6, ceilingDb: -0.5, release: 0.05 }, outputDb: 0
    }
  },
  {
    id: "factory-hiphop", name: "Hip-Hop / Trap", genre: "Hip-Hop",
    description: "Heavy controlled 808 lows, clear vocal mids, smooth top end.",
    target: { lufs: -8, truePeak: -1 },
    master: {
      eq: eqState({ 1: { frequency: 60, gain: 2.5 }, 2: { frequency: 250, gain: -1.0 }, 3: { frequency: 1800, gain: 0.8 }, 5: { gain: 0.8 } }),
      saturator: { bypass: false, drive: 0.3, mix: 0.3 },
      multiband: mbState({ lowX: 120, low: { threshold: -22, ratio: 4.5, attack: 0.02 }, mid: { threshold: -17, ratio: 2.5 } }),
      imager: { bypass: false, width: 1.05 }, limiter: { bypass: false, driveDb: 5, ceilingDb: -1, release: 0.09 }, outputDb: 0
    }
  },
  {
    id: "factory-rock", name: "Rock Punch", genre: "Rock",
    description: "Punchy mids, controlled lows, moderate loudness to preserve dynamics.",
    target: { lufs: -10, truePeak: -1 },
    master: {
      eq: eqState({ 1: { gain: 0.8 }, 2: { frequency: 400, gain: -0.6 }, 3: { frequency: 2200, gain: 1.0 }, 4: { gain: 0.6 } }),
      saturator: { bypass: false, drive: 0.28, mix: 0.3 },
      multiband: mbState({ low: { threshold: -18, ratio: 3 }, mid: { threshold: -16, ratio: 2.8 }, high: { threshold: -15, ratio: 2 } }),
      imager: { bypass: false, width: 1.1 }, limiter: { bypass: false, driveDb: 3, ceilingDb: -1, release: 0.1 }, outputDb: 0
    }
  },
  {
    id: "factory-acoustic", name: "Acoustic / Folk", genre: "Acoustic",
    description: "Transparent and natural. Minimal compression, airy top, dynamics preserved.",
    target: { lufs: -14, truePeak: -1 },
    master: {
      eq: eqState({ 0: { frequency: 35 }, 2: { frequency: 280, gain: -0.5 }, 5: { frequency: 12000, gain: 1.0 } }),
      saturator: { bypass: false, drive: 0.12, mix: 0.15 },
      multiband: mbState({ low: { threshold: -14, ratio: 1.6 }, mid: { threshold: -12, ratio: 1.5 }, high: { threshold: -12, ratio: 1.4 } }),
      imager: { bypass: false, width: 1.05 }, limiter: { bypass: false, driveDb: 1, ceilingDb: -1, release: 0.15 }, outputDb: 0
    }
  },
  {
    id: "factory-podcast", name: "Podcast / Voice", genre: "Podcast",
    description: "Speech-focused: rumble HPF, mud cut, presence boost, mono-leaning image, -16 LUFS.",
    target: { lufs: -16, truePeak: -1.5 },
    master: {
      eq: eqState({ 0: { frequency: 80 }, 2: { frequency: 300, gain: -2.0 }, 3: { frequency: 3000, gain: 2.0 }, 5: { gain: -0.5 } }),
      saturator: { bypass: true, drive: 0.1, mix: 0.1 },
      multiband: mbState({ lowX: 200, low: { threshold: -24, ratio: 3.5 }, mid: { threshold: -20, ratio: 3 }, high: { threshold: -20, ratio: 2.5, bypass: true } }),
      imager: { bypass: false, width: 0.6 }, limiter: { bypass: false, driveDb: 2, ceilingDb: -1.5, release: 0.12 }, outputDb: 0
    }
  },
  {
    id: "factory-lofi", name: "Lo-Fi Tape", genre: "Lo-Fi",
    description: "Warm, rolled-off highs, strong tape saturation, soft compression, narrower image.",
    target: { lufs: -12, truePeak: -1 },
    master: {
      eq: eqState({ 0: { frequency: 40 }, 1: { frequency: 120, gain: 1.5 }, 4: { gain: -1.0 }, 5: { frequency: 8000, gain: -4.0 } }),
      saturator: { bypass: false, drive: 0.6, mix: 0.6 },
      multiband: mbState({ highX: 2800, low: { threshold: -18, ratio: 2.5 }, high: { threshold: -20, ratio: 3 } }),
      imager: { bypass: false, width: 0.85 }, limiter: { bypass: false, driveDb: 2, ceilingDb: -1, release: 0.14 }, outputDb: 0
    }
  },
  {
    id: "factory-jazz", name: "Jazz / Classical", genre: "Jazz",
    description: "High dynamic range, very light touch, natural stereo image.",
    target: { lufs: -18, truePeak: -1 },
    master: {
      eq: eqState({ 5: { gain: 0.5 } }),
      saturator: { bypass: true, drive: 0.1, mix: 0.1 },
      multiband: mbState({ low: { ratio: 1.3, threshold: -10 }, mid: { ratio: 1.3, threshold: -10 }, high: { ratio: 1.2, threshold: -10 } }),
      imager: { bypass: false, width: 1.0 }, limiter: { bypass: false, driveDb: 0, ceilingDb: -1, release: 0.2 }, outputDb: 0
    }
  },
  {
    id: "factory-rnb", name: "R&B / Soul", genre: "R&B",
    description: "Smooth low end, silky highs, moderate glue and gentle width.",
    target: { lufs: -10, truePeak: -1 },
    master: {
      eq: eqState({ 1: { frequency: 80, gain: 1.5 }, 2: { frequency: 350, gain: -0.7 }, 4: { frequency: 5000, gain: 0.6 }, 5: { gain: 1.2 } }),
      saturator: { bypass: false, drive: 0.25, mix: 0.28 },
      multiband: mbState({ low: { threshold: -19, ratio: 2.8 }, mid: { threshold: -17, ratio: 2.2 }, high: { threshold: -16, ratio: 2 } }),
      imager: { bypass: false, width: 1.12 }, limiter: { bypass: false, driveDb: 3.5, ceilingDb: -1, release: 0.1 }, outputDb: 0
    }
  },
  {
    id: "factory-streaming", name: "Streaming -14 LUFS", genre: "Utility",
    description: "Balanced master aimed at streaming normalization (-14 LUFS, -1 dBTP).",
    target: { lufs: -14, truePeak: -1 },
    master: {
      eq: eqState({ 2: { gain: -0.5 }, 5: { gain: 0.6 } }),
      saturator: { bypass: false, drive: 0.18, mix: 0.2 },
      multiband: mbState({ low: { threshold: -18, ratio: 2 }, mid: { threshold: -16, ratio: 2 }, high: { threshold: -15, ratio: 1.8 } }),
      imager: { bypass: false, width: 1.05 }, limiter: { bypass: false, driveDb: 1.5, ceilingDb: -1, release: 0.1 }, outputDb: 0
    }
  }
];

/* ------------------------------------------------------------------ *
 * Preset manager
 * ------------------------------------------------------------------ */

function safeStorage() {
  try {
    if (typeof localStorage === "undefined") return null;
    const k = "__aethermix_probe__";
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    return null;
  }
}

/** Validate that an object looks like a preset. @returns {string | null} error message */
export function validatePreset(p) {
  if (!p || typeof p !== "object") return "Preset is not an object.";
  if (!p.master || typeof p.master !== "object") return "Preset has no master chain settings.";
  const sections = ["eq", "saturator", "multiband", "imager", "limiter"];
  if (!sections.some((s) => p.master[s])) return "Preset master chain is empty.";
  return null;
}

function newId() {
  return "user-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
}

export class PresetManager {
  /**
   * @param {import("./audio-engine.js").AudioEngine} engine
   * @param {{ storage?: Storage | null }} [opts]
   */
  constructor(engine, opts = {}) {
    this.engine = engine;
    this.storage = opts.storage !== undefined ? opts.storage : safeStorage();
    /** In-memory fallback when localStorage is unavailable. */
    this._memory = [];
    this.currentPresetId = null;
  }

  listFactory() {
    return FACTORY_PRESETS.map((p) => ({ ...p, factory: true }));
  }

  listUser() {
    if (!this.storage) return this._memory.map((p) => ({ ...p, factory: false }));
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map((p) => ({ ...p, factory: false })) : [];
    } catch (err) {
      console.warn("Could not read user presets:", err);
      return [];
    }
  }

  listAll() {
    return [...this.listFactory(), ...this.listUser()];
  }

  _writeUser(list) {
    const clean = list.map(({ factory, ...rest }) => rest);
    if (!this.storage) { this._memory = clean; return; }
    this.storage.setItem(STORAGE_KEY, JSON.stringify(clean));
  }

  find(id) {
    return this.listAll().find((p) => p.id === id) || null;
  }

  /**
   * Save the current master chain as a user preset (overwrites a user preset with the same name).
   * @param {string} name
   */
  saveCurrent(name) {
    const users = this.listUser();
    const trimmed = String(name || "").trim() || ("User Preset " + (users.length + 1));
    const session = captureSessionState(this.engine);
    const preset = {
      format: PRESET_FORMAT,
      version: SCHEMA_VERSION,
      id: newId(),
      name: trimmed,
      genre: "User",
      description: "Saved from current master chain.",
      createdAt: new Date().toISOString(),
      master: session.master,
      automation: session.automation && Array.isArray(session.automation.lanes)
        ? { ...session.automation, lanes: session.automation.lanes.filter((l) => String(l.key).startsWith("master:")) }
        : null // v1.3 AUTOMATION: master-chain automation travels with master-chain presets
    };
    const existingIdx = users.findIndex((p) => p.name.toLowerCase() === trimmed.toLowerCase());
    if (existingIdx >= 0) {
      preset.id = users[existingIdx].id;
      users[existingIdx] = preset;
    } else {
      users.push(preset);
    }
    this._writeUser(users);
    this.currentPresetId = preset.id;
    return preset;
  }

  deleteUser(id) {
    const users = this.listUser();
    const next = users.filter((p) => p.id !== id);
    this._writeUser(next);
    return next.length !== users.length;
  }

  /** Apply a preset's master chain. */
  apply(idOrPreset) {
    const preset = typeof idOrPreset === "string" ? this.find(idOrPreset) : idOrPreset;
    if (!preset) throw new Error("Preset not found.");
    const err = validatePreset(preset);
    if (err) throw new Error(err);
    applyMasterState(this.engine, preset.master);
    // v1.3 AUTOMATION: presets that carry master automation replace the master lanes only
    if (preset.automation && this.engine.automation) {
      const store = this.engine.automation;
      for (const k of [...store.lanes.keys()]) if (k.startsWith("master:")) store.lanes.delete(k);
      for (const ld of preset.automation.lanes || []) {
        if (!String(ld.key).startsWith("master:")) continue;
        const lane = store.getLane(ld.key, true);
        lane.setPoints(ld.points);
        lane.visible = Boolean(ld.visible);
      }
      store.emit("data");
    }
    this.currentPresetId = preset.id || null;
    return preset;
  }

  /** Serialize a preset (or the current chain if no id) to pretty JSON. */
  exportPresetJson(id) {
    const preset = id ? this.find(id) : {
      format: PRESET_FORMAT, version: SCHEMA_VERSION, id: "exported", name: "Current Chain",
      genre: "User", master: captureSessionState(this.engine).master
    };
    if (!preset) throw new Error("Preset not found.");
    const { factory, ...clean } = preset;
    return JSON.stringify({ ...clean, format: PRESET_FORMAT, version: SCHEMA_VERSION }, null, 2);
  }

  /** Serialize the full session (master + track settings) to JSON. */
  exportSessionJson() {
    return JSON.stringify({ ...captureSessionState(this.engine), savedAt: new Date().toISOString() }, null, 2);
  }

  /**
   * Parse imported JSON. Returns { type: "preset" | "session", data }.
   * Accepts a bare master-chain object as a preset for convenience.
   */
  parseImport(jsonText) {
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch (err) {
      throw new Error("Invalid JSON: " + err.message);
    }
    if (data && data.format === SESSION_FORMAT) return { type: "session", data };
    if (data && data.format === PRESET_FORMAT) {
      const err = validatePreset(data);
      if (err) throw new Error(err);
      return { type: "preset", data };
    }
    if (data && data.master) {
      const err = validatePreset(data);
      if (err) throw new Error(err);
      return { type: Array.isArray(data.tracks) ? "session" : "preset", data };
    }
    if (data && (data.eq || data.multiband || data.limiter)) {
      return { type: "preset", data: { name: "Imported Chain", master: data } };
    }
    throw new Error("Unrecognized file: expected an AetherMix Pro preset or session.");
  }

  /**
   * Import JSON text. Presets are stored as user presets and applied; sessions are applied
   * (master chain plus track settings matched by track name).
   */
  importJson(jsonText, { apply = true, store = true } = {}) {
    const result = this.parseImport(jsonText);
    if (result.type === "preset") {
      const p = { ...result.data };
      if (!p.id || String(p.id).startsWith("factory-") || this.find(p.id)) p.id = newId();
      p.name = p.name || "Imported Preset";
      if (store) {
        const users = this.listUser();
        users.push(p);
        this._writeUser(users);
      }
      if (apply) this.apply(p);
      result.data = p;
    } else if (apply) {
      applySessionState(this.engine, result.data, { restoreTracks: false });
    }
    return result;
  }
}

/** Trigger a browser download of a JSON string. */
export function downloadJson(filename, jsonText) {
  const blob = new Blob([jsonText], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
