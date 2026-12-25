/**
 * AetherMix Pro — Export Web Worker (v1.3 platform)
 *
 * Runs loudness normalization + true-peak verification, optional sample-rate conversion and
 * WAV encoding (16/24-bit with TPDF / noise-shaped dither, 32-bit float) off the main thread.
 * Channel data arrives as transferable ArrayBuffers; the finished WAV ArrayBuffer is transferred
 * back. The encoder is the very same encodeWavArrayBuffer() used on the main thread, so output is
 * bit-identical for identical dither random streams.
 *
 * Protocol (main -> worker):
 *   { id, type: "encode", channels: ArrayBuffer[], sampleRate, bitDepth, dither, seed?,
 *     normalize?, targetLUFS?, ceilingDb?, enforceCeiling?, outSampleRate? }
 *   { id, type: "cancel" }
 * Protocol (worker -> main):
 *   { id, type: "progress", stage, value }
 *   { id, type: "done", wav: ArrayBuffer, verification, sampleRate, length, numberOfChannels }
 *   { id, type: "cancelled" } | { id, type: "error", message }
 */

import { encodeWavArrayBuffer, normalizeAndVerifyBuffer, ExportCancelledError } from "./exporter.js";
import { resampleBuffer } from "./resample.js";

/** Deterministic 32-bit PRNG (mulberry32) so seeded exports are reproducible. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Wrap transferred channel arrays as an AudioBuffer-like object. */
export function channelsToBufferLike(channels, sampleRate) {
  const arrays = channels.map((c) => (c instanceof Float32Array ? c : new Float32Array(c)));
  const length = arrays.length ? arrays[0].length : 0;
  return {
    sampleRate,
    numberOfChannels: arrays.length,
    length,
    duration: sampleRate ? length / sampleRate : 0,
    getChannelData(ch) { return arrays[ch]; }
  };
}

const cancelled = new Set();

function yieldToMessages() {
  // Let queued cancel messages be delivered between stages.
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Execute one encode job. Pure apart from progress callbacks.
 * @param {object} job
 * @param {(stage: string, value: number) => void} [onProgress]
 * @param {() => boolean} [isCancelled]
 */
export async function runEncodeJob(job, onProgress = () => {}, isCancelled = () => false) {
  const checkCancel = () => {
    if (isCancelled()) throw new ExportCancelledError();
  };
  onProgress("prepare", 0.02);
  let buffer = channelsToBufferLike(job.channels, job.sampleRate);
  checkCancel();

  onProgress("normalize", 0.1);
  const verification = normalizeAndVerifyBuffer(buffer, {
    normalize: Boolean(job.normalize),
    targetLUFS: typeof job.targetLUFS === "number" ? job.targetLUFS : -14,
    ceilingDb: typeof job.ceilingDb === "number" ? job.ceilingDb : -1.0,
    enforceCeiling: job.enforceCeiling !== false
  });
  buffer = verification.buffer;
  await yieldToMessages();
  checkCancel();

  const outRate = Number(job.outSampleRate) || buffer.sampleRate;
  if (outRate !== buffer.sampleRate) {
    onProgress("resample", 0.3);
    buffer = resampleBuffer(buffer, outRate, {
      onProgress: (p) => onProgress("resample", 0.3 + 0.2 * p)
    });
    await yieldToMessages();
    checkCancel();
  }

  onProgress("encode", 0.5);
  const bitDepth = job.bitDepth === 16 || job.bitDepth === 32 ? job.bitDepth : 24;
  const ditherOpts = {
    dither: job.dither || "tpdf",
    onProgress: (p) => onProgress("encode", 0.5 + 0.48 * p),
    shouldCancel: isCancelled
  };
  if (Number.isFinite(job.seed)) ditherOpts.random = mulberry32(job.seed);
  const wav = encodeWavArrayBuffer(buffer, bitDepth, ditherOpts);
  onProgress("done", 1);

  const { buffer: _b, ...ver } = verification;
  return {
    wav,
    verification: { ...ver, outputSampleRate: buffer.sampleRate },
    sampleRate: buffer.sampleRate,
    length: buffer.length,
    numberOfChannels: buffer.numberOfChannels
  };
}

async function handleMessage(data, post) {
  if (!data || typeof data !== "object") return;
  if (data.type === "cancel") {
    cancelled.add(data.id);
    return;
  }
  if (data.type !== "encode") return;
  const id = data.id;
  try {
    const result = await runEncodeJob(
      data,
      (stage, value) => post({ id, type: "progress", stage, value }),
      () => cancelled.has(id)
    );
    post({ id, type: "done", ...result }, [result.wav]);
  } catch (err) {
    if (err && (err.cancelled || err.name === "ExportCancelledError")) post({ id, type: "cancelled" });
    else post({ id, type: "error", message: err && err.message ? err.message : String(err) });
  } finally {
    cancelled.delete(id);
  }
}

// Worker global wiring (skipped when imported by Node tests).
const g = globalThis;
const inDedicatedWorker = typeof WorkerGlobalScope !== "undefined" && g instanceof WorkerGlobalScope;
if (inDedicatedWorker) {
  g.onmessage = (ev) => {
    handleMessage(ev.data, (msg, transfer) => g.postMessage(msg, transfer || []));
  };
} else if (typeof process !== "undefined" && process.versions && process.versions.node) {
  // Node worker_threads support lets unit tests exercise the real message protocol.
  try {
    const wt = await import("node:worker_threads");
    if (wt.parentPort && !wt.isMainThread) {
      wt.parentPort.on("message", (data) => {
        handleMessage(data, (msg, transfer) => wt.parentPort.postMessage(msg, transfer || []));
      });
    }
  } catch {}
}

export { handleMessage };
