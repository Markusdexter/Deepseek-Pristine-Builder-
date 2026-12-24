/**
 * AetherMix Pro — Session & Audio Persistence via IndexedDB (v1.2)
 *
 *  - Serializes full sessions (state + track PCM audio + undo/redo snapshot history)
 *  - Pure DOM/IndexedDB-free serialization helpers for Node unit testing
 *  - IndexedDB store ("aethermix-pro-v1") with named sessions list & automatic autosave
 */

import { captureSessionState, applySessionState } from "./presets.js";
import { deepClone } from "./history.js";

export const STORAGE_FORMAT = "aethermix-pro-idb-session";
export const STORAGE_VERSION = 1;
export const AUTOSAVE_ID = "__autosave__";
const DB_NAME = "aethermix-pro-v1";
const STORE_NAME = "sessions";

/* ========================================================================== *
 * Pure, IndexedDB-free serialization helpers (testable in Node)
 * ========================================================================== */

/**
 * Copy an AudioBuffer's channel data into a plain structured-cloneable record.
 * @param {{ sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch: number): Float32Array }} audioBuffer
 * @returns {{ sampleRate: number, numberOfChannels: number, length: number, channels: Float32Array[] }}
 */
export function encodeAudioBufferToRecord(audioBuffer) {
  if (!audioBuffer || !audioBuffer.numberOfChannels || !audioBuffer.length) {
    throw new Error("Invalid AudioBuffer to encode.");
  }
  const channels = [];
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const src = audioBuffer.getChannelData(ch);
    const copy = new Float32Array(src.length);
    copy.set(src);
    channels.push(copy);
  }
  return {
    sampleRate: audioBuffer.sampleRate,
    numberOfChannels: audioBuffer.numberOfChannels,
    length: audioBuffer.length,
    channels
  };
}

/**
 * Reconstruct an AudioBuffer from a stored channel record.
 * Works with any AudioContext or mock context providing createBuffer(ch, len, sr).
 * @param {{ createBuffer(ch: number, len: number, sr: number): any }} ctx
 * @param {{ sampleRate: number, numberOfChannels: number, length: number, channels: Array<Float32Array | ArrayBuffer> }} record
 * @returns {AudioBuffer}
 */
export function decodeRecordToAudioBuffer(ctx, record) {
  if (!record || !Array.isArray(record.channels) || record.channels.length === 0) {
    throw new Error("Invalid audio record.");
  }
  const buf = ctx.createBuffer(record.numberOfChannels, record.length, record.sampleRate);
  for (let ch = 0; ch < record.numberOfChannels; ch++) {
    const raw = record.channels[ch];
    const f32 = raw instanceof Float32Array ? raw : new Float32Array(raw);
    buf.getChannelData(ch).set(f32);
  }
  return buf;
}

/**
 * Serialize a HistoryManager's snapshot stacks for persistence.
 * Command entries (which hold closures) are skipped; snapshots are deep-cloned and capped.
 * @param {import("./history.js").HistoryManager | null} history
 * @param {number} [maxSteps=40]
 * @returns {{ undoStack: Array<{kind:string, label:string, before:any, after:any, at:number}>, redoStack: Array<any> }}
 */
export function serializeHistory(history, maxSteps = 40) {
  if (!history) return { undoStack: [], redoStack: [] };
  const filterSnaps = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .filter((e) => e && e.kind === "snapshot" && e.before && e.after)
      .slice(-maxSteps)
      .map((e) => ({
        kind: "snapshot",
        label: String(e.label || "Change"),
        before: deepClone(e.before),
        after: deepClone(e.after),
        at: typeof e.at === "number" ? e.at : Date.now()
      }));
  return {
    undoStack: filterSnaps(history.undoStack),
    redoStack: filterSnaps(history.redoStack)
  };
}

/**
 * Restore serialized snapshot stacks into a HistoryManager.
 * @param {import("./history.js").HistoryManager} history
 * @param {{ undoStack?: any[], redoStack?: any[] } | null} data
 */
export function restoreHistory(history, data) {
  if (!history || !data) return;
  const toSnaps = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .filter((e) => e && e.kind === "snapshot" && e.before && e.after)
      .map((e) => ({
        kind: "snapshot",
        label: String(e.label || "Change"),
        before: deepClone(e.before),
        after: deepClone(e.after),
        at: typeof e.at === "number" ? e.at : Date.now()
      }));
  history.undoStack = toSnaps(data.undoStack);
  history.redoStack = toSnaps(data.redoStack);
  if (typeof history._emit === "function") history._emit("restore");
}

/**
 * Build a complete storable session record (mixer state + track audio + undo history).
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {{ id?: string, name?: string, history?: any, savedAt?: number }} [opts]
 * @returns {object}
 */
export function serializeSessionRecord(engine, opts = {}) {
  const id = opts.id || ("sess-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6));
  const name = String(opts.name || "Untitled Session").trim() || "Untitled Session";
  const savedAt = typeof opts.savedAt === "number" ? opts.savedAt : Date.now();
  const state = captureSessionState(engine);

  const tracksAudio = [];
  const seen = new Set();
  for (const t of engine.tracks) {
    if (!t.buffer) continue;
    seen.add(t.id);
    tracksAudio.push({
      id: t.id,
      name: t.name,
      color: t.color,
      audio: encodeAudioBufferToRecord(t.buffer)
    });
  }

  return {
    format: STORAGE_FORMAT,
    version: STORAGE_VERSION,
    id,
    name,
    savedAt,
    trackCount: tracksAudio.length,
    durationSec: typeof engine.getDuration === "function" ? engine.getDuration() : 0,
    state,
    tracksAudio,
    history: serializeHistory(opts.history || null)
  };
}

/**
 * Validate a stored session record. Returns null if valid, or an error message string.
 * @param {any} rec
 * @returns {string | null}
 */
export function validateSessionRecord(rec) {
  if (!rec || typeof rec !== "object") return "Record is not an object.";
  if (rec.format !== STORAGE_FORMAT) return "Unrecognized session storage format.";
  if (typeof rec.id !== "string" || !rec.id) return "Session record missing id.";
  if (!rec.state || typeof rec.state !== "object") return "Session record missing state.";
  if (!Array.isArray(rec.tracksAudio)) return "Session record missing tracksAudio array.";
  for (const ta of rec.tracksAudio) {
    if (!ta || !ta.id || !ta.audio || !Array.isArray(ta.audio.channels)) {
      return "Invalid track audio entry in session record.";
    }
  }
  return null;
}

/**
 * Restore a stored session record (including its audio buffers and undo history) into an AudioEngine.
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {object} record
 * @param {{ history?: import("./history.js").HistoryManager, syncUI?: () => void }} [opts]
 */
export function applyStoredSession(engine, record, opts = {}) {
  const err = validateSessionRecord(record);
  if (err) throw new Error(err);

  engine.init();
  engine.stop();

  // Clear existing tracks and cache
  while (engine.tracks.length > 0) engine.removeTrack(engine.tracks[0].id);
  if (engine._removedTrackCache) engine._removedTrackCache.clear();

  // Recreate each track with its exact saved id and decoded AudioBuffer
  let maxSeq = engine._trackSeq || 1;
  for (const ta of record.tracksAudio) {
    const buf = decodeRecordToAudioBuffer(engine.ctx, ta.audio);
    const tr = engine.addTrack(ta.name || "Track", buf, { id: ta.id, color: ta.color });
    const m = /^trk_(d+)$/.exec(tr.id);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]) + 1);
  }
  engine._trackSeq = maxSeq;

  applySessionState(engine, record.state, { restoreTracks: true });
  if (opts.history && record.history) {
    restoreHistory(opts.history, record.history);
  }
  if (typeof opts.syncUI === "function") opts.syncUI();
}

/* ========================================================================== *
 * IndexedDB Storage Adapter
 * ========================================================================== */

export class SessionStorage {
  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
    /** @type {IDBDatabase | null} */
    this._db = null;
  }

  /** @returns {boolean} */
  isSupported() {
    return typeof indexedDB !== "undefined";
  }

  /** @returns {Promise<IDBDatabase>} */
  open() {
    if (this._db) return Promise.resolve(this._db);
    if (!this.isSupported()) return Promise.reject(new Error("IndexedDB is not available."));
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => {
        this._db = req.result;
        resolve(this._db);
      };
      req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB."));
    });
  }

  async _tx(mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      let result;
      try {
        result = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      if (result && typeof result.onsuccess !== "undefined") {
        result.onsuccess = () => resolve(result.result);
        result.onerror = () => reject(result.error);
      } else {
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
      }
    });
  }

  /** Save a full session record (overwrites if id exists). */
  async saveSession(record) {
    const err = validateSessionRecord(record);
    if (err) throw new Error(err);
    await this._tx("readwrite", (s) => s.put(record));
    return record.id;
  }

  /** Load a full session record by id. */
  async loadSession(id) {
    return this._tx("readonly", (s) => s.get(id));
  }

  /** Delete a saved session by id. */
  async deleteSession(id) {
    return this._tx("readwrite", (s) => s.delete(id));
  }

  /** List metadata for all named sessions (excluding autosave), newest first. */
  async listSessions() {
    const all = await this._tx("readonly", (s) => s.getAll());
    return (all || [])
      .filter((r) => r && r.id !== AUTOSAVE_ID)
      .map((r) => ({
        id: r.id,
        name: r.name || "Untitled Session",
        savedAt: r.savedAt || 0,
        trackCount: r.trackCount ?? (r.tracksAudio ? r.tracksAudio.length : 0),
        durationSec: r.durationSec || 0
      }))
      .sort((a, b) => b.savedAt - a.savedAt);
  }

  /** Save the current session to the dedicated autosave slot. */
  async saveAutosave(record) {
    const rec = { ...record, id: AUTOSAVE_ID, name: record.name || "Autosave" };
    return this.saveSession(rec);
  }

  /** Load the autosaved session record, or null if none exists. */
  async loadAutosave() {
    const rec = await this.loadSession(AUTOSAVE_ID);
    return rec || null;
  }

  /** Clear the autosave slot. */
  async clearAutosave() {
    return this.deleteSession(AUTOSAVE_ID);
  }
}
