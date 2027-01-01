/**
 * AetherMix Pro v2.3 Milestone 6 (V23-6) — Web Worker Export Client
 * Offloads streaming FLAC & multi-platform batch renders to an ES Module Web Worker
 * with progress reporting, cancellation (AbortSignal), and pure-JS headless fallback.
 */

import { exportStreamingFlacBytes } from "../delivery-verifier.js";
import { renderMultiPlatformBatchZip } from "../multi-platform-batch.js";

let nextJobId = 1;

function extractChannels(audioBuffer) {
  const numCh = Math.max(1, Math.min(2, audioBuffer.numberOfChannels || 1));
  const out = [];
  for (let c = 0; c < numCh; c++) out.push(new Float32Array(audioBuffer.getChannelData(c)));
  return out;
}

function runViaWorker(op, audioBuffer, opts = {}) {
  const signal = opts.signal || null;
  if (signal?.aborted) return Promise.reject(new Error("Export job cancelled."));

  if (typeof Worker === "undefined") {
    // Headless Node fallback with identical progress + cancellation contract
    return new Promise((resolve, reject) => {
      try {
        if (op === "flac-stream") {
          const res = exportStreamingFlacBytes(audioBuffer, opts.bitsPerSample ?? 24, {
            blockSize: opts.blockSize ?? 4096,
            onProgress: (done, total) => {
              if (signal?.aborted) throw new Error("Export job cancelled.");
              if (typeof opts.onProgress === "function") opts.onProgress({ done, total, pct: Math.round((done / Math.max(1, total)) * 100) });
            },
          });
          resolve(res);
        } else {
          const res = renderMultiPlatformBatchZip(audioBuffer, {
            format: opts.format || "wav",
            bitDepth: opts.bitDepth || 24,
            signal,
            onProgress: (done, total, stage) => {
              if (typeof opts.onProgress === "function") opts.onProgress({ done, total, stage, pct: Math.round((done / Math.max(1, total)) * 100) });
            },
          });
          resolve(res);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  return new Promise((resolve, reject) => {
    const jobId = nextJobId++;
    const worker = new Worker(new URL("./export-worker.js", import.meta.url), { type: "module" });
    const channels = extractChannels(audioBuffer);

    const cleanup = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      try { worker.postMessage({ type: "cancel", jobId }); } catch {}
      cleanup();
      reject(new Error("Export job cancelled."));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });

    worker.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.type === "progress") {
        if (typeof opts.onProgress === "function") opts.onProgress(msg);
      } else if (msg.type === "done") {
        cleanup();
        resolve(msg.result);
      } else if (msg.type === "error") {
        cleanup();
        reject(new Error(msg.message || "Worker export error"));
      }
    };
    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err?.message || "Export worker failed"));
    };

    worker.postMessage(
      {
        jobId,
        op,
        channels,
        sampleRate: audioBuffer.sampleRate || 48000,
        opts: { bitsPerSample: opts.bitsPerSample, blockSize: opts.blockSize, format: opts.format, bitDepth: opts.bitDepth },
      },
      channels.map((c) => c.buffer)
    );
  });
}

export function runFlacExportInWorker(audioBuffer, opts = {}) {
  return runViaWorker("flac-stream", audioBuffer, opts);
}

export function runBatchMasterInWorker(audioBuffer, opts = {}) {
  return runViaWorker("batch-master", audioBuffer, opts);
}
