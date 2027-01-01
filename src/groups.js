import { snapshotClosedLoop, applyClosedLoopOffline } from "./closed-loop-live.js";
/**
 * AetherMix Pro — Subgroup Buses, VCA Groups & Mixer Engine Extension (v1.3 MIXER)
 *
 * GroupBus is a real audio bus: member tracks -> input -> optional EQ / compressor inserts
 * -> pan -> fader -> mute gate -> meter -> master bus.
 *
 * VCA groups carry no audio. Each track owns a dedicated post-fader "VCA gain" node whose
 * gain equals the product of the offsets of all VCAs controlling that track.
 *
 * installMixerEngine() extends an AudioEngine instance (and the Track prototype) with the
 * mixer workflow. It is idempotent and is triggered by the hook lines in audio-engine.js.
 */

import { ParametricEQ, StereoImager, dbToGain, gainToDb } from "./effects.js";
import { computeSessionPdcPlan } from "./pdc.js"; // v1.6 M3: Automatic PDC (#89)
import { Track } from "./audio-engine.js"; // circular, but only used at call time
import {
  MIXER_PALETTE,
  GROUP_COLORS,
  VCA_COLORS,
  MIN_FADER_DB,
  MAX_FADER_DB,
  MIN_TRIM_DB,
  MAX_TRIM_DB,
  clampNumber,
  vcaOffsetDb,
  resolveSoloState,
  reorderIds,
  applyOrder,
  readMixerState,
  readTrackMixerFields,
  sanitizeAssignments
} from "./mixer.js";

/* ========================================================================== *
 * Group bus insert processors (EQ + compressor, mirroring track inserts)
 * ========================================================================== */

/** Simple bypassable compressor insert for group buses. */
class GroupCompressorInsert {
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.bypass = Boolean(opts.bypass ?? false);
    this.threshold = typeof opts.threshold === "number" ? opts.threshold : -16;
    this.ratio = typeof opts.ratio === "number" ? opts.ratio : 3;
    this.attack = typeof opts.attack === "number" ? opts.attack : 0.012;
    this.release = typeof opts.release === "number" ? opts.release : 0.15;
    this.node = ctx.createDynamicsCompressor();
    this.input = this.node;
    this.output = this.node;
    this._apply();
  }

  _apply() {
    const now = this.ctx.currentTime;
    this.node.threshold.setValueAtTime(this.bypass ? 0 : this.threshold, now);
    this.node.ratio.setValueAtTime(this.bypass ? 1 : this.ratio, now);
    this.node.knee.setValueAtTime(6, now);
    this.node.attack.setValueAtTime(this.attack, now);
    this.node.release.setValueAtTime(this.release, now);
  }

  setParams(p = {}) {
    if (typeof p.bypass === "boolean") this.bypass = p.bypass;
    if (typeof p.threshold === "number") this.threshold = p.threshold;
    if (typeof p.ratio === "number") this.ratio = p.ratio;
    if (typeof p.attack === "number") this.attack = p.attack;
    if (typeof p.release === "number") this.release = p.release;
    this._apply();
  }

  setBypass(b) { this.setParams({ bypass: Boolean(b) }); }
  getState() {
    return { bypass: this.bypass, threshold: this.threshold, ratio: this.ratio, attack: this.attack, release: this.release };
  }
  setState(s) { if (s) this.setParams(s); }
}

/** Create a group insert processor ("eq" or "compressor") for a live or offline context. */
export function createGroupInsert(ctx, type, state) {
  if (type === "eq") {
    const eq = new ParametricEQ(ctx, [
      { name: "Low", type: "lowshelf", frequency: 100, gain: 0, Q: 0.707, enabled: true },
      { name: "Mid", type: "peaking", frequency: 1000, gain: 0, Q: 1.0, enabled: true },
      { name: "High", type: "highshelf", frequency: 8000, gain: 0, Q: 0.707, enabled: true }
    ]);
    if (state) eq.setState(state);
    return eq;
  }
  if (type === "compressor") return new GroupCompressorInsert(ctx, state || {});
  throw new Error("Unknown group insert type: " + type);
}

/* ========================================================================== *
 * GroupBus
 * ========================================================================== */

export class GroupBus {
  /**
   * @param {BaseAudioContext} ctx
   * @param {{ id: string, name?: string, color?: string }} opts
   */
  constructor(ctx, { id, name, color }) {
    this.ctx = ctx;
    this.id = id;
    this.name = name || "Group";
    this.color = color || GROUP_COLORS[0];
    this.volumeDb = 0;
    this.pan = 0;
    this.mute = false;
    this.solo = false;
    this.collapsed = false;
    this._audible = true;
    this._insertSeq = 1;

    this.input = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.fader = ctx.createGain();
    this.muteGain = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this._meterBuf = new Float32Array(this.analyser.fftSize);
    this.output = ctx.createGain();

    this.panner.connect(this.fader);
    this.fader.connect(this.muteGain);
    this.muteGain.connect(this.analyser);
    this.analyser.connect(this.output);

    /** @type {Array<{ id: string, type: string, enabled: boolean, processor: any }>} */
    this.inserts = [];
    this._rewire();
  }

  _rewire() {
    try { this.input.disconnect(); } catch {}
    for (const s of this.inserts) { try { s.processor.output.disconnect(); } catch {} }
    let prev = this.input;
    for (const s of this.inserts) {
      prev.connect(s.processor.input);
      prev = s.processor.output;
    }
    prev.connect(this.panner);
  }

  addInsert(type, state = null, opts = {}) {
    if (this.inserts.some((s) => s.type === type)) return this.inserts.find((s) => s.type === type);
    const processor = createGroupInsert(this.ctx, type, state);
    const enabled = typeof opts.enabled === "boolean" ? opts.enabled : !(state && state.bypass);
    let id = opts.id;
    if (!id) {
      do {
        id = `gins_${this.id}_${this._insertSeq++}`;
      } while (this.inserts.some((slot) => slot.id === id));
    }
    const slot = { id, type, enabled, processor };
    this._applyEnabled(slot, enabled);
    this.inserts.push(slot);
    this._rewire();
    return slot;
  }

  removeInsert(insertId) {
    const i = this.inserts.findIndex((s) => s.id === insertId);
    if (i === -1) return false;
    const [s] = this.inserts.splice(i, 1);
    try { s.processor.output.disconnect(); } catch {}
    this._rewire();
    return true;
  }

  _applyEnabled(slot, enabled) {
    slot.enabled = Boolean(enabled);
    const p = slot.processor;
    if (typeof p.setBypass === "function") p.setBypass(!slot.enabled);
    else if (typeof p.setParams === "function") p.setParams({ bypass: !slot.enabled });
  }

  setInsertEnabled(insertId, enabled) {
    const slot = this.inserts.find((s) => s.id === insertId);
    if (slot) this._applyEnabled(slot, enabled);
  }

  updateInsertParams(insertId, params) {
    const slot = this.inserts.find((s) => s.id === insertId);
    if (!slot) return;
    if (typeof slot.processor.setParams === "function") slot.processor.setParams(params);
    else if (typeof slot.processor.setState === "function") slot.processor.setState(params);
  }

  getInsertsState() {
    return this.inserts.map((s) => ({
      id: s.id,
      type: s.type,
      enabled: s.enabled,
      state: typeof s.processor.getState === "function" ? s.processor.getState() : {}
    }));
  }

  setInsertsState(states) {
    for (const s of this.inserts) { try { s.processor.output.disconnect(); } catch {} }
    this.inserts = [];
    for (const s of Array.isArray(states) ? states : []) {
      if (!s || (s.type !== "eq" && s.type !== "compressor")) continue;
      try { this.addInsert(s.type, s.state || null, { id: s.id, enabled: s.enabled }); } catch {}
    }
    this._rewire();
  }

  setVolume(db) {
    this.volumeDb = clampNumber(db, MIN_FADER_DB, MAX_FADER_DB, 0);
    const target = this.volumeDb <= MIN_FADER_DB ? 0 : dbToGain(this.volumeDb);
    this.fader.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
  }

  setPan(pan) {
    this.pan = clampNumber(pan, -1, 1, 0);
    this.panner.pan.setTargetAtTime(this.pan, this.ctx.currentTime, 0.01);
  }

  /** Open or close the group's mute gate (driven by the solo resolver). */
  setAudible(audible) {
    this._audible = Boolean(audible);
    this.muteGain.gain.setTargetAtTime(this._audible ? 1 : 0, this.ctx.currentTime, 0.008);
  }

  getPeakDb() {
    this.analyser.getFloatTimeDomainData(this._meterBuf);
    let peak = 0;
    for (let i = 0; i < this._meterBuf.length; i++) {
      const a = Math.abs(this._meterBuf[i]);
      if (a > peak) peak = a;
    }
    return gainToDb(peak);
  }

  getState() {
    return {
      id: this.id,
      name: this.name,
      color: this.color,
      volumeDb: this.volumeDb,
      pan: this.pan,
      mute: this.mute,
      solo: this.solo,
      collapsed: this.collapsed,
      inserts: this.getInsertsState()
    };
  }

  disconnect() {
    try { this.output.disconnect(); } catch {}
  }
}

/* ========================================================================== *
 * Track prototype extension
 * ========================================================================== */

let trackProtoPatched = false;

/**
 * Add trim / polarity / width / VCA nodes to a Track. Called lazily, and from the
 * audio-engine hook right after the Track constructor ran.
 */
export function ensureTrackMixerNodes(track) {
  if (!track || track._mixerNodes) return track;
  const ctx = track.ctx;
  track._mixerNodes = true;
  track.trimDb = typeof track.trimDb === "number" ? track.trimDb : 0;
  track.polarity = Boolean(track.polarity);
  track.width = typeof track.width === "number" ? track.width : 1;
  track.groupId = track.groupId || null;
  track.vcaIds = Array.isArray(track.vcaIds) ? track.vcaIds : [];
  track.armed = Boolean(track.armed);
  track._vcaOffsetDb = 0;

  // Input stage: source -> trim -> polarity -> input (-> inserts)
  track.trimNode = ctx.createGain();
  track.polarityNode = ctx.createGain();
  track.trimNode.gain.value = dbToGain(track.trimDb);
  track.polarityNode.gain.value = track.polarity ? -1 : 1;
  track.trimNode.connect(track.polarityNode);
  track.polarityNode.connect(track.input);

  // Stereo width (M/S) between the insert chain and the panner
  track.widthNode = new StereoImager(ctx);
  track.widthNode.setWidth(track.width);
  track.widthNode.output.connect(track.panner);

  // Post-fader VCA stage: gainNode -> vcaGain -> analyser / sends
  track.vcaGain = ctx.createGain();
  try { track.gainNode.disconnect(); } catch {}
  track.gainNode.connect(track.vcaGain);
  track.vcaGain.connect(track.analyser);
  track.vcaGain.connect(track.sendReverbGain);
  track.vcaGain.connect(track.sendDelayGain);

  rewireTrackWidth(track);
  return track;
}

/** Route the end of the insert chain into the width processor instead of the panner. */
function rewireTrackWidth(track) {
  if (!track._mixerNodes) return;
  for (const slot of track.inserts) { try { slot.processor.output.disconnect(); } catch {} }
  try { track.input.disconnect(); } catch {}
  let prev = track.input;
  for (const slot of track.inserts) {
    prev.connect(slot.processor.input);
    prev = slot.processor.output;
  }
  prev.connect(track.widthNode.input);
}

function patchTrackPrototype(TrackProto) {
  if (trackProtoPatched || !TrackProto) return;
  trackProtoPatched = true;

  const origRewire = TrackProto._rewireInserts;
  TrackProto._rewireInserts = function () {
    origRewire.call(this);
    if (this._mixerNodes) rewireTrackWidth(this);
  };

  const origStart = TrackProto.start;
  TrackProto.start = function (offsetSec = 0, loop = false) {
    if (!this._mixerNodes) return origStart.call(this, offsetSec, loop);
    // Same as the original, but the source feeds the trim/polarity input stage.
    this.stop();
    if (!this.buffer || offsetSec >= this.buffer.duration) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = loop;
    src.connect(this.trimNode);
    src.start(0, Math.max(0, offsetSec));
    this.source = src;
  };

  /** Input trim in dB (-24 .. +24). */
  TrackProto.setTrim = function (db) {
    ensureTrackMixerNodes(this);
    this.trimDb = clampNumber(db, MIN_TRIM_DB, MAX_TRIM_DB, 0);
    this.trimNode.gain.setTargetAtTime(dbToGain(this.trimDb), this.ctx.currentTime, 0.01);
  };

  /** Polarity (phase) invert. */
  TrackProto.setPolarity = function (inverted) {
    ensureTrackMixerNodes(this);
    this.polarity = Boolean(inverted);
    this.polarityNode.gain.setTargetAtTime(this.polarity ? -1 : 1, this.ctx.currentTime, 0.005);
  };

  /** Stereo width: 0 = mono, 1 = unchanged, 2 = extra wide. */
  TrackProto.setWidth = function (width) {
    ensureTrackMixerNodes(this);
    this.width = clampNumber(width, 0, 2, 1);
    this.widthNode.setWidth(this.width);
  };

  /** Apply the summed VCA offset to the dedicated VCA gain node. */
  TrackProto._applyVcaGain = function () {
    if (!this.vcaGain) return;
    this.vcaGain.gain.setTargetAtTime(dbToGain(this._vcaOffsetDb || 0), this.ctx.currentTime, 0.01);
  };

  /** Effective fader level in dB (track fader + VCA offsets). */
  TrackProto.getEffectiveDb = function () {
    return this.volumeDb + (this._vcaOffsetDb || 0);
  };

  /** Linear gain of fader x VCA stage as currently configured (ignoring mute). */
  TrackProto.getEffectiveGain = function () {
    if (this._effectiveMute) return 0;
    return dbToGain(this.volumeDb) * dbToGain(this._vcaOffsetDb || 0);
  };
}

/* ========================================================================== *
 * Engine extension
 * ========================================================================== */

/**
 * Install the mixer workflow on an AudioEngine. Safe to call repeatedly.
 * @param {import("./audio-engine.js").AudioEngine} engine
 */
export function installMixerEngine(engine) {
  if (!engine || engine._mixerInstalled) return engine;
  engine._mixerInstalled = true;

  engine.groups = engine.groups || [];
  engine.vcas = engine.vcas || [];
  engine.auxSoloSafe = engine.auxSoloSafe || { reverb: true, delay: true };
  engine.mixerConsoleView = Boolean(engine.mixerConsoleView);
  engine._groupSeq = engine._groupSeq || 1;
  engine._vcaSeq = engine._vcaSeq || 1;
  engine._trackCloneSeq = 1;

  if (Track && Track.prototype) patchTrackPrototype(Track.prototype);
  if (engine.tracks.length) patchTrackPrototype(Object.getPrototypeOf(engine.tracks[0]));

  /* ---------------- routing ---------------- */

  /** Destination node for a track's main output (its group bus input or the master bus). */
  engine.trackDestination = function (track) {
    const g = track.groupId ? this.groups.find((x) => x.id === track.groupId) : null;
    return g ? g.input : this.masterBus;
  };

  /** (Re)connect a track's output to its group bus or to the master bus. */
  engine.routeTrack = function (track) {
    if (!this.masterBus) return;
    try { track.output.disconnect(); } catch {}
    try { track.output.connect(this.trackDestination(track)); } catch {}
  };

  engine.routeAllTracks = function () {
    for (const t of this.tracks) this.routeTrack(t);
  };

  const origConnect = engine._connectTrackToBuses.bind(engine);
  engine._connectTrackToBuses = function (track) {
    origConnect(track);
    ensureTrackMixerNodes(track);
    patchTrackPrototype(Object.getPrototypeOf(track));
    // Restored tracks keep their previous assignment only if the group still exists.
    if (track.groupId && !this.groups.some((g) => g.id === track.groupId)) track.groupId = null;
    this.routeTrack(track);
    this._refreshVcaOffsets();
  };

  const origAdd = engine.addTrack.bind(engine);
  engine.addTrack = function (name, buffer, opts = {}) {
    const t = origAdd(name, buffer, opts);
    ensureTrackMixerNodes(t);
    patchTrackPrototype(Object.getPrototypeOf(t));
    return t;
  };

  const origRemove = engine.removeTrack.bind(engine);
  engine.removeTrack = function (trackId) {
    origRemove(trackId);
  };

  /* ---------------- groups ---------------- */

  engine.createGroup = function (name, opts = {}) {
    this.init();
    const id = opts.id || `grp_${this._groupSeq++}`;
    const existing = this.groups.find((g) => g.id === id);
    if (existing) return existing;
    const color = opts.color || GROUP_COLORS[this.groups.length % GROUP_COLORS.length];
    const g = new GroupBus(this.ctx, { id, name: name || `Group ${this.groups.length + 1}`, color });
    g.output.connect(this.masterBus);
    this.groups.push(g);
    this.updateMuteSolo();
    this._notify();
    return g;
  };

  engine.removeGroup = function (groupId) {
    const i = this.groups.findIndex((g) => g.id === groupId);
    if (i === -1) return false;
    const [g] = this.groups.splice(i, 1);
    for (const t of this.tracks) {
      if (t.groupId === groupId) {
        t.groupId = null;
        this.routeTrack(t);
      }
    }
    // Removed groups are cached so undo can bring back their insert nodes/settings.
    if (!this._removedGroupCache) this._removedGroupCache = new Map();
    this._removedGroupCache.set(groupId, g);
    g.disconnect();
    this.updateMuteSolo();
    this._notify();
    return true;
  };

  engine.assignTrackToGroup = function (trackId, groupId) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t) return false;
    const gid = groupId && this.groups.some((g) => g.id === groupId) ? groupId : null;
    t.groupId = gid;
    this.routeTrack(t);
    this.updateMuteSolo();
    this._notify();
    return true;
  };

  engine.getGroupMembers = function (groupId) {
    return this.tracks.filter((t) => t.groupId === groupId);
  };

  /* ---------------- VCAs ---------------- */

  engine.createVca = function (name, opts = {}) {
    const id = opts.id || `vca_${this._vcaSeq++}`;
    const existing = this.vcas.find((v) => v.id === id);
    if (existing) return existing;
    const v = {
      id,
      name: name || `VCA ${this.vcas.length + 1}`,
      color: opts.color || VCA_COLORS[this.vcas.length % VCA_COLORS.length],
      gainDb: 0,
      mute: false,
      solo: false
    };
    this.vcas.push(v);
    this._notify();
    return v;
  };

  engine.removeVca = function (vcaId) {
    const i = this.vcas.findIndex((v) => v.id === vcaId);
    if (i === -1) return false;
    this.vcas.splice(i, 1);
    for (const t of this.allKnownTracks()) t.vcaIds = (t.vcaIds || []).filter((id) => id !== vcaId);
    this._refreshVcaOffsets();
    this.updateMuteSolo();
    this._notify();
    return true;
  };

  engine.setVcaGain = function (vcaId, db) {
    const v = this.vcas.find((x) => x.id === vcaId);
    if (!v) return;
    v.gainDb = clampNumber(db, MIN_FADER_DB, MAX_FADER_DB, 0);
    this._refreshVcaOffsets();
    this._notify();
  };

  engine.assignTrackToVca = function (trackId, vcaId, assigned = true) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t || !this.vcas.some((v) => v.id === vcaId)) return false;
    ensureTrackMixerNodes(t);
    const set = new Set(t.vcaIds || []);
    if (assigned) set.add(vcaId); else set.delete(vcaId);
    t.vcaIds = [...set];
    this._refreshVcaOffsets();
    this.updateMuteSolo();
    this._notify();
    return true;
  };

  engine.getVcaMembers = function (vcaId) {
    return this.tracks.filter((t) => (t.vcaIds || []).includes(vcaId));
  };

  /** Tracks currently in the session plus tracks cached for undo. */
  engine.allKnownTracks = function () {
    const list = [...this.tracks];
    if (this._removedTrackCache) for (const t of this._removedTrackCache.values()) if (!list.includes(t)) list.push(t);
    return list;
  };

  engine._refreshVcaOffsets = function () {
    for (const t of this.allKnownTracks()) {
      ensureTrackMixerNodes(t);
      t._vcaOffsetDb = vcaOffsetDb(t.vcaIds, this.vcas);
      t._applyVcaGain();
    }
  };

  /* ---------------- solo / mute ---------------- */

  /** Build the plain model consumed by the pure solo resolver. */
  engine.getSoloModel = function () {
    return {
      tracks: this.tracks.map((t) => ({
        id: t.id, mute: t.mute, solo: t.solo, groupId: t.groupId || null, vcaIds: t.vcaIds || []
      })),
      groups: this.groups.map((g) => ({ id: g.id, mute: g.mute, solo: g.solo })),
      vcas: this.vcas.map((v) => ({ id: v.id, mute: v.mute, solo: v.solo })),
      aux: {
        reverb: { bypass: Boolean(this.reverbBus && this.reverbBus.bypass), soloSafe: this.auxSoloSafe.reverb !== false },
        delay: { bypass: Boolean(this.delayBus && this.delayBus.bypass), soloSafe: this.auxSoloSafe.delay !== false }
      }
    };
  };

  engine.resolveSolo = function () {
    return resolveSoloState(this.getSoloModel());
  };

  engine.updateMuteSolo = function () {
    const res = resolveSoloState(this.getSoloModel());
    this._soloResolution = res;
    for (const t of this.tracks) t.setEffectiveMute(!res.tracks[t.id]);
    for (const g of this.groups) g.setAudible(Boolean(res.groups[g.id]));
    if (this.ctx && this.masterBus) {
      this._installAuxGates();
      for (const [key, gate] of Object.entries(this._auxGates || {})) {
        gate.gain.setTargetAtTime(res.aux[key] === false && !(key === "reverb" ? this.reverbBus : this.delayBus)?.bypass ? 0 : 1, this.ctx.currentTime, 0.008);
      }
    }
    return res;
  };

  engine.setGroupMute = function (groupId, mute) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return;
    g.mute = Boolean(mute);
    this.updateMuteSolo();
    this._notify();
  };

  engine.setGroupSolo = function (groupId, solo) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return;
    g.solo = Boolean(solo);
    this.updateMuteSolo();
    this._notify();
  };

  engine.setVcaMute = function (vcaId, mute) {
    const v = this.vcas.find((x) => x.id === vcaId);
    if (!v) return;
    v.mute = Boolean(mute);
    this.updateMuteSolo();
    this._notify();
  };

  engine.setVcaSolo = function (vcaId, solo) {
    const v = this.vcas.find((x) => x.id === vcaId);
    if (!v) return;
    v.solo = Boolean(solo);
    this.updateMuteSolo();
    this._notify();
  };

  engine.setAuxSoloSafe = function (which, safe) {
    if (which !== "reverb" && which !== "delay") return;
    this.auxSoloSafe[which] = Boolean(safe);
    this._notify();
  };

  /* ---------------- order, naming, colour, duplicate ---------------- */

  /** Reorder the UI/saved track order. Audio routing does not depend on order. */
  engine.reorderTracks = function (ids) {
    this.tracks = applyOrder(this.tracks, ids);
    this._notify();
    return this.tracks.map((t) => t.id);
  };

  engine.moveTrack = function (dragId, targetId, place = "before") {
    return this.reorderTracks(reorderIds(this.tracks.map((t) => t.id), dragId, targetId, place));
  };

  engine.renameTrack = function (trackId, name) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t) return false;
    const clean = String(name || "").trim().slice(0, 64);
    if (!clean) return false;
    t.name = clean;
    this._notify();
    return true;
  };

  engine.setTrackColor = function (trackId, color) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t || typeof color !== "string") return false;
    t.color = color;
    this._notify();
    return true;
  };

  /**
   * Duplicate a track (same audio buffer, inserts, sends and mixer settings) and place the
   * copy right after the original.
   */
  engine.duplicateTrack = function (trackId) {
    const src = this.tracks.find((x) => x.id === trackId);
    if (!src) return null;
    let id;
    do { id = `${src.id}_dup${this._trackCloneSeq++}`; } while (this.allKnownTracks().some((t) => t.id === id));
    const copy = this.addTrack(src.name + " copy", src.buffer, { id, color: src.color });
    copy.setVolume(src.volumeDb);
    copy.setPan(src.pan);
    copy.mute = src.mute;
    copy.solo = false;
    copy.setInsertsState(src.getInsertsState().map((s) => ({ ...s, id: undefined })));
    copy.setSendReverb(src.sendReverbLevel || 0);
    copy.setSendDelay(src.sendDelayLevel || 0);
    copy.setTrim(src.trimDb || 0);
    copy.setPolarity(Boolean(src.polarity));
    copy.setWidth(typeof src.width === "number" ? src.width : 1);
    copy.vcaIds = [...(src.vcaIds || [])];
    if (src.groupId) this.assignTrackToGroup(copy.id, src.groupId);
    const ids = this.tracks.map((t) => t.id).filter((x) => x !== copy.id);
    ids.splice(ids.indexOf(src.id) + 1, 0, copy.id);
    this.reorderTracks(ids);
    this._refreshVcaOffsets();
    this.updateMuteSolo();
    return copy;
  };

  /* ---------------- state ---------------- */

  engine.getMixerState = function () {
    return {
      groups: this.groups.map((g) => g.getState()),
      vcas: this.vcas.map((v) => ({ ...v })),
      auxSoloSafe: { ...this.auxSoloSafe },
      consoleView: Boolean(this.mixerConsoleView)
    };
  };

  /**
   * Apply saved groups/VCAs. Groups are matched by id and reused so their nodes survive
   * undo/redo; groups missing from the state are removed (and cached).
   */
  engine.applyMixerState = function (state) {
    this.init();
    const m = readMixerState(state);
    if (!this._removedGroupCache) this._removedGroupCache = new Map();

    const wanted = new Set(m.groups.map((g) => g.id));
    for (const g of [...this.groups]) {
      if (!wanted.has(g.id)) {
        this.groups.splice(this.groups.indexOf(g), 1);
        this._removedGroupCache.set(g.id, g);
        g.disconnect();
      }
    }
    const ordered = [];
    for (const gs of m.groups) {
      let g = this.groups.find((x) => x.id === gs.id);
      if (!g && this._removedGroupCache.has(gs.id)) {
        g = this._removedGroupCache.get(gs.id);
        this._removedGroupCache.delete(gs.id);
        g.output.connect(this.masterBus);
      }
      if (!g) {
        g = new GroupBus(this.ctx, { id: gs.id, name: gs.name, color: gs.color });
        g.output.connect(this.masterBus);
        const n = /^grp_(\d+)$/.exec(gs.id);
        if (n) this._groupSeq = Math.max(this._groupSeq, Number(n[1]) + 1);
      }
      g.name = gs.name;
      g.color = gs.color;
      g.setVolume(gs.volumeDb);
      g.setPan(gs.pan);
      g.mute = gs.mute;
      g.solo = gs.solo;
      g.collapsed = gs.collapsed;
      g.setInsertsState(gs.inserts);
      ordered.push(g);
    }
    this.groups = ordered;

    this.vcas = m.vcas.map((v) => ({ ...v }));
    for (const v of this.vcas) {
      const n = /^vca_(\d+)$/.exec(v.id);
      if (n) this._vcaSeq = Math.max(this._vcaSeq, Number(n[1]) + 1);
    }
    this.auxSoloSafe = { ...m.auxSoloSafe };
    this.mixerConsoleView = m.consoleView;

    // Per-track mixer fields (defaults keep pre-v1.3 sessions sounding identical).
    const saved = Array.isArray(state?.tracks) ? state.tracks : [];
    const byId = state?.__matchByName !== true;
    const cleaned = sanitizeAssignments(saved.map((ts) => ({ ...ts, ...readTrackMixerFields(ts) })), this.groups, this.vcas);
    for (const ts of cleaned) {
      const t = byId
        ? this.allKnownTracks().find((x) => x.id === ts.id) || this.tracks.find((x) => x.name === ts.name)
        : this.tracks.find((x) => x.name === ts.name);
      if (!t) continue;
      ensureTrackMixerNodes(t);
      t.setTrim(ts.trimDb);
      t.setPolarity(ts.polarity);
      t.setWidth(ts.width);
      t.groupId = ts.groupId;
      t.vcaIds = [...ts.vcaIds];
      t.armed = ts.armed;
      if (ts.color) t.color = ts.color;
    }
    // Tracks absent from the saved state (or stale assignments) must not point at missing groups.
    const gIds = new Set(this.groups.map((g) => g.id));
    const vIds = new Set(this.vcas.map((v) => v.id));
    for (const t of this.allKnownTracks()) {
      if (t.groupId && !gIds.has(t.groupId)) t.groupId = null;
      t.vcaIds = (t.vcaIds || []).filter((id) => vIds.has(id));
    }
    this.routeAllTracks();
    this._refreshVcaOffsets();
    this.updateMuteSolo();
  };

  /* ---------------- offline rendering ---------------- */

  /**
   * Build group buses inside an OfflineAudioContext.
   * @returns {Map<string, GainNode>} group id -> group input node
   */
  engine._buildOfflineGroups = function (offline, masterBus, resolution) {
    const map = new Map();
    for (const g of this.groups) {
      const input = offline.createGain();
      let prev = input;
      for (const slot of g.inserts) {
        const proc = createGroupInsert(offline, slot.type, typeof slot.processor.getState === "function" ? slot.processor.getState() : null);
        if (!slot.enabled) {
          if (typeof proc.setBypass === "function") proc.setBypass(true);
          else if (typeof proc.setParams === "function") proc.setParams({ bypass: true });
        }
        prev.connect(proc.input);
        prev = proc.output;
      }
      const pan = offline.createStereoPanner();
      pan.pan.value = g.pan;
      const fader = offline.createGain();
      fader.gain.value = g.volumeDb <= MIN_FADER_DB ? 0 : dbToGain(g.volumeDb);
      const gate = offline.createGain();
      gate.gain.value = resolution.groups[g.id] ? 1 : 0;
      prev.connect(pan);
      pan.connect(fader);
      fader.connect(gate);
      gate.connect(masterBus);
      map.set(g.id, input);
    }
    return map;
  };

  /**
   * Full offline mix including trim, polarity, width, VCA offsets, group buses and
   * group-aware solo/mute. Sessions that use none of the mixer features keep the
   * original v1.2 renderer, so their renders stay bit-identical.
   */
  engine.renderOfflineWithMixer = async function (opts, legacyRender) {
    const usesMixer = this.groups.length > 0 || this.tracks.some((t) =>
      t.groupId || (t.vcaIds && t.vcaIds.length) || t.polarity ||
      (t.trimDb && t.trimDb !== 0) || (typeof t.width === "number" && t.width !== 1));
    if (!usesMixer) return legacyRender(opts);
    return renderMixOffline(this, opts);
  };

  /** True when any group bus exists. */
  engine.hasGroupedTracks = function () {
    return this.groups.length > 0;
  };

  installStemHelpers(engine);
  for (const t of engine.tracks) ensureTrackMixerNodes(t);
  return engine;
}

/**
 * Offline renderer used when the session uses any mixer-workflow feature.
 * Mirrors AudioEngine.renderOffline (master chain, aux returns, worklet limiter) and adds
 * the per-track input stage, width, VCA stage and subgroup buses.
 */
async function renderMixOffline(engine, opts = {}) {
  const duration = engine.getDuration();
  if (duration <= 0) throw new Error("No audio tracks loaded to render.");
  const sampleRate = opts.sampleRate || (engine.ctx ? engine.ctx.sampleRate : 48000);
  const frameCount = Math.ceil(duration * sampleRate);
  const offline = new OfflineAudioContext(2, frameCount, sampleRate);
  const bus = offline.createGain();

  const { AuxReturnBus } = await import("./fx-extra.js");
  const { ConvolutionReverb, StereoDelay } = await import("./fx-extra.js");
  const { Saturator, MultibandCompressor, TruePeakLimiter } = await import("./effects.js");

  let offRev = null;
  let offDly = null;
  if (engine.reverbBus) {
    offRev = new AuxReturnBus(offline, new ConvolutionReverb(offline, engine.reverbBus.effect.getState()), engine.reverbBus.returnDb);
    offRev.setState(engine.reverbBus.getState());
    offRev.output.connect(bus);
  }
  if (engine.delayBus) {
    offDly = new AuxReturnBus(offline, new StereoDelay(offline, engine.delayBus.effect.getState()), engine.delayBus.returnDb);
    offDly.setState(engine.delayBus.getState());
    offDly.output.connect(bus);
  }

  const eq = new ParametricEQ(offline);
  eq.setState(engine.masterEQ.getState());
  const sat = new Saturator(offline);
  sat.setState(engine.masterSaturator.getState());
  const mb = new MultibandCompressor(offline);
  mb.setState(engine.masterMultiband.getState());
  const img = new StereoImager(offline);
  img.setState(engine.masterImager.getState());
  let lim = new TruePeakLimiter(offline);
  lim.setState(engine.masterLimiter.getState());
  if (engine.limiterKind === "worklet-lookahead" && opts.workletLimiter !== false) {
    try {
      const { createLimiter } = await import("./worklet-host.js");
      const wl = await Promise.race([
        createLimiter(offline),
        new Promise((res) => setTimeout(() => res(null), 3000))
      ]);
      if (wl && wl.kind === "worklet-lookahead") {
        wl.setState(engine.masterLimiter.getState());
        lim = wl;
      }
    } catch (err) {
      console.warn("AetherMix: offline worklet limiter unavailable, using fallback.", err);
    }
  }
  const outGain = offline.createGain();
  outGain.gain.value = dbToGain(engine.masterVolumeDb);

  bus.connect(eq.input);
  eq.output.connect(sat.input);
  sat.output.connect(mb.input);
  mb.output.connect(img.input);
  img.output.connect(lim.input);
  lim.output.connect(outGain);
  outGain.connect(offline.destination);

  const resolution = engine.resolveSolo();
  const groupInputs = engine._buildOfflineGroups(offline, bus, resolution);

  for (const tr of engine.tracks) {
    if (!tr.buffer) continue;
    if (!resolution.tracks[tr.id]) continue;
    const dest = (tr.groupId && groupInputs.get(tr.groupId)) || bus;
    buildOfflineTrackMixer(engine, offline, tr, dest, offRev, offDly);
  }
  const closedLoopStages = snapshotClosedLoop(engine);
  const rendered = await offline.startRendering();
  return applyClosedLoopOffline(rendered, closedLoopStages);
}

/**
 * Build one track's offline chain:
 * source -> trim/polarity -> inserts -> width -> pan -> fader -> VCA -> destination (+ sends)
 */
export function buildOfflineTrackMixer(engine, offline, tr, dest, offRev, offDly, opts = {}) {
  const src = offline.createBufferSource();
  src.buffer = tr.buffer;

  const inputStage = offline.createGain();
  const trimLin = dbToGain(typeof tr.trimDb === "number" ? tr.trimDb : 0);
  inputStage.gain.value = (tr.polarity ? -1 : 1) * trimLin;
  src.connect(inputStage);

  let prev = inputStage;
  if (insertFactory) {
    for (const slot of tr.inserts) {
      const proc = insertFactory(offline, slot);
      prev.connect(proc.input);
      prev = proc.output;
    }
  }

  const width = new StereoImager(offline);
  width.setWidth(typeof tr.width === "number" ? tr.width : 1);
  prev.connect(width.input);

  const panner = offline.createStereoPanner();
  panner.pan.value = tr.pan;
  width.output.connect(panner);

  const fader = offline.createGain();
  fader.gain.value = dbToGain(tr.volumeDb);
  panner.connect(fader);

  const vca = offline.createGain();
  vca.gain.value = dbToGain(vcaOffsetDb(tr.vcaIds, engine.vcas));
  fader.connect(vca);
  const pdcPlan = engine.pdcEnabled !== false ? computeSessionPdcPlan(engine) : null;
  const pdcSec = pdcPlan && pdcPlan.tracks.has(tr.id) ? pdcPlan.tracks.get(tr.id).compensationSec : 0;
  if (pdcSec > 0 && typeof offline.createDelay === "function") {
    const pdcNode = offline.createDelay(Math.max(1.0, pdcSec + 0.05));
    pdcNode.delayTime.value = pdcSec;
    vca.connect(pdcNode);
    pdcNode.connect(dest);
  } else {
    vca.connect(dest);
  }

  if (opts.includeSends !== false) {
    if (offRev && tr.sendReverbLevel > 0) {
      const sr = offline.createGain();
      sr.gain.value = tr.sendReverbLevel;
      vca.connect(sr);
      sr.connect(offRev.input);
    }
    if (offDly && tr.sendDelayLevel > 0) {
      const sd = offline.createGain();
      sd.gain.value = tr.sendDelayLevel;
      vca.connect(sd);
      sd.connect(offDly.input);
    }
  }
  src.start(0);
}

/** Set by the audio-engine hook, which owns the private createInsertProcessor(). */
let insertFactory = null;
export function setOfflineInsertFactory(fn) { insertFactory = fn; }

/* ========================================================================== *
 * Stem rendering with mixer features (called from audio-engine.js hooks)
 * ========================================================================== */

/** Attach stem/aux helpers to an installed engine. */
export function installStemHelpers(engine) {
  /** Whether a stem must go through the mixer-aware builder. */
  engine._stemNeedsMixer = function (track) {
    if (!track) return false;
    return Boolean(
      track.groupId || (track.vcaIds && track.vcaIds.length) || track.polarity ||
      (track.trimDb && track.trimDb !== 0) || (typeof track.width === "number" && track.width !== 1)
    );
  };

  /**
   * Render a track stem through trim/polarity, inserts, width, pan, fader and VCA.
   * When the track is routed to a group, the stem continues through that group's inserts,
   * pan and fader (group mute/solo are ignored for stems, like track mute).
   * The OfflineAudioContext and aux buses were already created by renderStemOffline.
   */
  engine._renderStemWithMixer = async function (track, opts, offline, bus, offRevBus, offDlyBus) {
    const group = track.groupId ? this.groups.find((g) => g.id === track.groupId) : null;
    let dest = bus;
    if (group) {
      const res = { groups: { [group.id]: true } };
      const inputs = this._buildOfflineGroups(offline, bus, res);
      dest = inputs.get(group.id) || bus;
    }
    buildOfflineTrackMixer(this, offline, track, dest, offRevBus, offDlyBus, { includeSends: opts.includeSends !== false });
    bus.connect(offline.destination);
    return offline.startRendering();
  };

  /**
   * Render one stem per subgroup bus: all audible-independent members (mute ignored) summed
   * through the group's inserts, pan and fader.
   */
  engine.renderGroupStems = async function ({ bitDepth = 24, dither = "tpdf" } = {}) {
    const { encodeWavBlob } = await import("./exporter.js");
    const out = [];
    for (const g of this.groups) {
      const members = this.tracks.filter((t) => t.groupId === g.id && t.buffer);
      if (members.length === 0) continue;
      const duration = this.getDuration();
      const sampleRate = this.ctx ? this.ctx.sampleRate : 48000;
      const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
      const bus = offline.createGain();
      const inputs = this._buildOfflineGroups(offline, bus, { groups: { [g.id]: true } });
      for (const tr of members) buildOfflineTrackMixer(this, offline, tr, inputs.get(g.id), null, null, { includeSends: false });
      bus.connect(offline.destination);
      const buf = await offline.startRendering();
      out.push({ trackId: g.id, name: "Group_" + g.name, blob: encodeWavBlob(buf, bitDepth, { dither }) });
    }
    return out;
  };

  /* ---------------- aux return solo-safe gates ---------------- */

  /**
   * Aux returns are solo-safe by default. Insert a gate after each aux return output so a
   * return can optionally be solo-unsafe (silenced whenever any solo is active).
   */
  engine._installAuxGates = function () {
    if (this._auxGates || !this.masterBus) return;
    this._auxGates = {};
    for (const [key, busObj] of [["reverb", this.reverbBus], ["delay", this.delayBus]]) {
      if (!busObj) continue;
      const gate = this.ctx.createGain();
      try { busObj.output.disconnect(this.masterBus); } catch {}
      busObj.output.connect(gate);
      gate.connect(this.masterBus);
      this._auxGates[key] = gate;
    }
  };
}
