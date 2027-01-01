/**
 * AetherMix Pro — Export Worker Client & Export Pipeline (v1.3 platform)
 *
 * Main-thread side of the export worker: copies channel data into transferable buffers, tracks
 * progress, supports cancellation, and transparently falls back to the main-thread encoder when
 * Workers are unavailable or fail to start (e.g. restrictive CSP or file:// origins).
 *
 * Also provides the high-level master/stem export pipeline used by the platform export bar:
 * offline render (at the chosen sample rate) -> normalize/verify -> resample -> encode.
 */

import {
  encodeWavArrayBuffer,
  normalizeAndVerifyBuffer,
  ExportCancelledError
} from "./exporter.js";
import { resampleBuffer } from "./resample.js";
import { mulberry32, channelsToBufferLike, runEncodeJob } from "./export-worker.js";

export { mulberry32, ExportCancelledError };

export function isWorkerExportSupported() {
  return typeof Worker !== "undefined";
}

/** Copy an AudioBuffer-like object's channels into standalone Float32Arrays. */
export function copyChannels(bufferLike) {
  const out = [];
  for (let ch = 0; ch < bufferLike.numberOfChannels; ch++) {
    const src = bufferLike.getChannelData(ch);
    const copy = new Float32Array(src.length);
    copy.set(src);
    out.push(copy);
  }
  return out;
}

/**
 * Manages a lazily created module worker and in-flight jobs.
 */
export class ExportWorkerClient {
  constructor(opts = {}) {
    this.workerUrl = opts.workerUrl || new URL("./export-worker.js", import.meta.url);
    this.forceMainThread = Boolean(opts.forceMainThread);
    this.worker = null;
    this.workerFailed = false;
    this.seq = 1;
    this.jobs = new Map();
    this.lastBackend = null;
  }

  _ensureWorker() {
    if (this.forceMainThread || this.workerFailed || !isWorkerExportSupported()) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(this.workerUrl, { type: "module", name: "aethermix-export" });
      w.onmessage = (ev) => this._onMessage(ev.data);
      w.onerror = (ev) => {
        // A load/compile failure: fail all jobs over to the main thread on next call.
        this.workerFailed = true;
        for (const [id, job] of this.jobs) {
          if (job.backend === "worker") job.reject(new WorkerUnavailableError(ev.message || "Export worker error"));
        }
        this.jobs.clear();
        try { w.terminate(); } catch {}
        this.worker = null;
      };
      this.worker = w;
      return w;
    } catch (err) {
      this.workerFailed = true;
      return null;
    }
  }

  _onMessage(msg) {
    if (!msg) return;
    const job = this.jobs.get(msg.id);
    if (!job) return;
    if (msg.type === "progress") {
      if (job.onProgress) job.onProgress(msg.value, msg.stage);
      return;
    }
    this.jobs.delete(msg.id);
    if (msg.type === "done") job.resolve(msg);
    else if (msg.type === "cancelled") job.reject(new ExportCancelledError());
    else job.reject(new Error(msg.message || "Export worker failed"));
  }

  /**
   * Normalize/verify + optional resample + WAV encode.
   * @param {{ sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch:number): Float32Array }} bufferLike
   * @param {object} opts bitDepth, dither, seed, normalize, targetLUFS, ceilingDb, enforceCeiling, outSampleRate, onProgress, signal
   * @returns {Promise<{ blob: Blob, wav: ArrayBuffer, verification: object, backend: "worker"|"main", sampleRate: number }>}
   */
  async encode(bufferLike, opts = {}) {
    const id = this.seq++;
    const worker = this._ensureWorker();
    const channels = copyChannels(bufferLike);
    const jobData = {
      id,
      type: "encode",
      channels: channels.map((c) => c.buffer),
      sampleRate: bufferLike.sampleRate,
      bitDepth: opts.bitDepth,
      dither: opts.dither,
      seed: opts.seed,
      normalize: opts.normalize,
      targetLUFS: opts.targetLUFS,
      ceilingDb: opts.ceilingDb,
      enforceCeiling: opts.enforceCeiling,
      outSampleRate: opts.outSampleRate
    };

    if (worker) {
      try {
        const msg = await new Promise((resolve, reject) => {
          const job = { resolve, reject, onProgress: opts.onProgress, backend: "worker" };
          this.jobs.set(id, job);
          if (opts.signal) {
            if (opts.signal.aborted) {
              this.jobs.delete(id);
              reject(new ExportCancelledError());
              return;
            }
            opts.signal.addEventListener("abort", () => {
              try { worker.postMessage({ id, type: "cancel" }); } catch {}
            }, { once: true });
          }
          worker.postMessage(jobData, jobData.channels);
        });
        this.lastBackend = "worker";
        return {
          blob: new Blob([msg.wav], { type: "audio/wav" }),
          wav: msg.wav,
          verification: msg.verification,
          backend: "worker",
          sampleRate: msg.sampleRate
        };
      } catch (err) {
        if (err instanceof ExportCancelledError || (err && err.cancelled)) throw err;
        if (!(err instanceof WorkerUnavailableError)) throw err;
        // fall through to main thread
      }
    }

    const result = await this.encodeOnMainThread(channelsToBufferLike(channels.map((c) => c.buffer), bufferLike.sampleRate), opts);
    this.lastBackend = "main";
    return result;
  }

  /** Main-thread fallback using exactly the same job implementation as the worker. */
  async encodeOnMainThread(bufferLike, opts = {}) {
    let cancelledFlag = Boolean(opts.signal && opts.signal.aborted);
    if (opts.signal) opts.signal.addEventListener("abort", () => { cancelledFlag = true; }, { once: true });
    const channels = copyChannels(bufferLike).map((c) => c.buffer);
    const result = await runEncodeJob(
      { ...opts, channels, sampleRate: bufferLike.sampleRate },
      (stage, value) => { if (opts.onProgress) opts.onProgress(value, stage); },
      () => cancelledFlag || Boolean(opts.signal && opts.signal.aborted)
    );
    // Yield once so the UI can repaint the final progress state.
    await new Promise((r) => setTimeout(r, 0));
    return {
      blob: new Blob([result.wav], { type: "audio/wav" }),
      wav: result.wav,
      verification: result.verification,
      backend: "main",
      sampleRate: result.sampleRate
    };
  }

  /** Terminate the worker (releases memory). */
  dispose() {
    if (this.worker) {
      try { this.worker.terminate(); } catch {}
      this.worker = null;
    }
    this.jobs.clear();
  }
}

export class WorkerUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "WorkerUnavailableError";
  }
}

let sharedClient = null;
export function getExportWorkerClient() {
  if (!sharedClient) sharedClient = new ExportWorkerClient();
  return sharedClient;
}

/**
 * Render + encode the master mix.
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {object} opts
 * @param {(value:number, stage:string)=>void} [opts.onProgress]
 * @param {AbortSignal} [opts.signal]
 */
export async function exportMasterWav(engine, opts = {}) {
  const progress = (v, stage) => { if (opts.onProgress) opts.onProgress(v, stage); };
  const throwIfCancelled = () => { if (opts.signal && opts.signal.aborted) throw new ExportCancelledError(); };
  progress(0.01, "render");
  throwIfCancelled();
  const targetRate = Number(opts.sampleRate) || 0;
  // Render at the context rate; convert with the windowed-sinc resampler afterwards so the
  // conversion is deterministic and testable (and identical on worker and main thread).
  const rendered = await engine.renderOffline();
  progress(0.2, "render");
  throwIfCancelled();
  const client = opts.client || getExportWorkerClient();
  const res = await client.encode(rendered, {
    bitDepth: opts.bitDepth,
    dither: opts.dither,
    seed: opts.seed,
    normalize: opts.normalize,
    targetLUFS: opts.targetLUFS,
    ceilingDb: typeof opts.ceilingDb === "number" ? opts.ceilingDb : (engine.masterLimiter ? engine.masterLimiter.ceilingDb : -1.0),
    enforceCeiling: opts.enforceCeiling,
    outSampleRate: targetRate && targetRate !== rendered.sampleRate ? targetRate : undefined,
    signal: opts.signal,
    onProgress: (v, stage) => progress(0.2 + 0.8 * v, stage)
  });
  progress(1, "done");
  return res;
}

/**
 * Render + encode each track as a WAV stem (worker-encoded), honouring the export sample rate.
 */
export async function exportStemsWav(engine, opts = {}) {
  if (engine.tracks.length === 0) throw new Error("No tracks loaded to export.");
  const client = opts.client || getExportWorkerClient();
  const tracks = engine.tracks.filter((t) => t.buffer);
  const results = [];
  for (let i = 0; i < tracks.length; i++) {
    if (opts.signal && opts.signal.aborted) throw new ExportCancelledError();
    const tr = tracks[i];
    const buf = await engine.renderStemOffline(tr, { includeSends: opts.includeSends });
    const targetRate = Number(opts.sampleRate) || 0;
    const res = await client.encode(buf, {
      bitDepth: opts.bitDepth,
      dither: opts.dither,
      normalize: false,
      outSampleRate: targetRate && targetRate !== buf.sampleRate ? targetRate : undefined,
      signal: opts.signal,
      onProgress: (v) => { if (opts.onProgress) opts.onProgress((i + v) / tracks.length, "stem " + (i + 1)); }
    });
    results.push({ trackId: tr.id, name: tr.name, blob: res.blob, backend: res.backend, sampleRate: res.sampleRate });
  }
  return results;
}

// Re-exported for tests that want to compare the legacy synchronous path.
export { encodeWavArrayBuffer, normalizeAndVerifyBuffer, resampleBuffer };
