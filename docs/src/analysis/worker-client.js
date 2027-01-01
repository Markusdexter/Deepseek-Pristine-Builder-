/**
 * AetherMix Pro v1.3 (analysis stream) — Main-thread client for the analysis worker.
 *
 * Copies AudioBuffer channel data into transferable records and dispatches jobs to a module
 * worker. If workers are unavailable (or fail to start, e.g. some file:// contexts) the same
 * jobs run on the main thread through dynamically imported modules, yielding between steps.
 */

import { channelsOf } from "./dsp-core.js";

/** Convert an AudioBuffer-like object to a transferable record (always copies). */
export function toRecord(buffer, extra = {}) {
  return { ...extra, sampleRate: buffer.sampleRate, channels: channelsOf(buffer, true) };
}

export class AnalysisWorkerClient {
  constructor() {
    this.worker = null;
    this.mode = "uninitialized";
    this._seq = 1;
    this._pending = new Map();
    this._progress = new Map();
    this.jobsRun = 0;
    this.lastElapsedMs = 0;
  }

  _ensureWorker() {
    if (this.mode !== "uninitialized") return;
    if (typeof Worker === "undefined") {
      this.mode = "main-thread";
      return;
    }
    try {
      this.worker = new Worker(new URL("./analysis-worker.js", import.meta.url), { type: "module", name: "aethermix-analysis" });
      this.worker.onmessage = (ev) => this._onMessage(ev.data);
      this.worker.onerror = (ev) => {
        // Worker failed (e.g. blocked). Fall back to main thread for pending and future jobs.
        console.warn("AetherMix analysis worker error, falling back to main thread:", ev.message || ev);
        this.mode = "main-thread";
        const pending = [...this._pending.entries()];
        this._pending.clear();
        for (const [, p] of pending) this._runInline(p.type, p.payload, p.onProgress).then(p.resolve, p.reject);
        try { this.worker.terminate(); } catch {}
        this.worker = null;
      };
      this.mode = "worker";
    } catch (err) {
      console.warn("AetherMix analysis worker unavailable, using main thread:", err);
      this.mode = "main-thread";
    }
  }

  _onMessage(msg) {
    if (!msg) return;
    if (typeof msg.progress === "number") {
      const cb = this._progress.get(msg.id);
      if (cb) cb(msg.progress, msg.label);
      return;
    }
    const p = this._pending.get(msg.id);
    if (!p) return;
    this._pending.delete(msg.id);
    this._progress.delete(msg.id);
    this.lastElapsedMs = msg.elapsedMs || 0;
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
  }

  async _runInline(type, payload, onProgress) {
    const core = await import("./dsp-core.js");
    const progress = onProgress || (() => {});
    const toBuf = (rec) => core.bufferLike(rec.channels, rec.sampleRate);
    await new Promise((r) => setTimeout(r, 0));
    const t0 = Date.now();
    let result;
    if (type === "analyzeSession") {
      const off = await import("./offline-analysis.js");
      result = off.analyzeSession({
        tracks: (payload.tracks || []).map((t) => ({ id: t.id, name: t.name, buffer: toBuf(t) })),
        master: payload.master ? toBuf(payload.master) : null
      }, progress);
    } else if (type === "analyzeOne") {
      const off = await import("./offline-analysis.js");
      result = off.analyzeWholeFile(toBuf(payload), { id: payload.id, name: payload.name, role: payload.role });
    } else if (type === "spectrogram") {
      const sp = await import("./spectrogram.js");
      result = sp.computeSpectrogram(toBuf(payload), payload.opts || {});
    } else if (type === "masking") {
      const mk = await import("./masking.js");
      const tracks = (payload.tracks || []).map((t) => ({ id: t.id, name: t.name, buffer: toBuf(t), gainDb: t.gainDb, active: t.active }));
      const pairs = mk.analyzeMasking(tracks, payload.opts || {});
      result = { ...pairs, againstRest: tracks.length > 1 ? mk.maskingAgainstRest(tracks, payload.opts || {}) : [] };
    } else if (type === "rhythm") {
      const rh = await import("./rhythm.js");
      const r = rh.analyzeRhythm(core.monoSum(toBuf(payload)), payload.sampleRate);
      result = { bpm: r.bpm, confidence: r.confidence, onsetCount: r.onsetCount, candidates: r.candidates };
    } else {
      throw new Error("Unknown analysis job: " + type);
    }
    this.lastElapsedMs = Date.now() - t0;
    return result;
  }

  /**
   * Run a job.
   * @param {string} type
   * @param {object} payload
   * @param {(p:number, label:string)=>void} [onProgress]
   */
  run(type, payload, onProgress) {
    this._ensureWorker();
    this.jobsRun++;
    if (this.mode !== "worker" || !this.worker) return this._runInline(type, payload, onProgress);
    const id = this._seq++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject, type, payload, onProgress });
      if (onProgress) this._progress.set(id, onProgress);
      const transfer = [];
      const collect = (rec) => { if (rec && Array.isArray(rec.channels)) for (const c of rec.channels) transfer.push(c.buffer); };
      if (payload) {
        collect(payload);
        collect(payload.master);
        if (Array.isArray(payload.tracks)) payload.tracks.forEach(collect);
      }
      this.worker.postMessage({ id, type, payload }, transfer);
    });
  }

  analyzeSession(tracks, master, onProgress) {
    return this.run("analyzeSession", {
      tracks: tracks.map((t) => toRecord(t.buffer, { id: t.id, name: t.name })),
      master: master ? toRecord(master) : null
    }, onProgress);
  }

  spectrogram(buffer, opts = {}) {
    return this.run("spectrogram", toRecord(buffer, { opts }));
  }

  masking(tracks, opts = {}, onProgress) {
    return this.run("masking", {
      tracks: tracks.map((t) => toRecord(t.buffer, { id: t.id, name: t.name, gainDb: t.gainDb, active: t.active })),
      opts
    }, onProgress);
  }

  terminate() {
    if (this.worker) this.worker.terminate();
    this.worker = null;
    this.mode = "uninitialized";
  }
}
