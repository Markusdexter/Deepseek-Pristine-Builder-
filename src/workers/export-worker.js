/**
 * AetherMix Pro v2.3 Milestone 6 (V23-6) — ES Module Web Worker for Long-Form
 * Streaming FLAC & Multi-Platform Batch Master Renders with Progress & Cancellation.
 */

import { exportStreamingFlacBytes } from "../delivery-verifier.js";
import { renderMultiPlatformBatchZip } from "../multi-platform-batch.js";

const cancelled = new Set();

function makeBufFromChannels(channels, sampleRate) {
  return {
    sampleRate,
    length: channels[0].length,
    numberOfChannels: channels.length,
    getChannelData: (c) => channels[c] || channels[0],
  };
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "cancel") {
    cancelled.add(msg.jobId);
    return;
  }
  const { jobId, op, channels, sampleRate, opts = {} } = msg;
  const ac = new AbortController();
  const checkCancel = () => {
    if (cancelled.has(jobId)) {
      ac.abort();
      cancelled.delete(jobId);
      throw new Error("Export job cancelled.");
    }
  };

  try {
    const buf = makeBufFromChannels(channels, sampleRate);
    if (op === "flac-stream") {
      const res = exportStreamingFlacBytes(buf, opts.bitsPerSample ?? 24, {
        blockSize: opts.blockSize ?? 4096,
        onProgress: (done, total) => {
          checkCancel();
          self.postMessage({ type: "progress", jobId, done, total, pct: Math.round((done / Math.max(1, total)) * 100) });
        },
      });
      checkCancel();
      self.postMessage({ type: "done", jobId, result: { flacBytes: res.flacBytes, chunkCount: res.chunkCount, bytes: res.bytes } }, [res.flacBytes.buffer]);
    } else if (op === "batch-master") {
      const res = renderMultiPlatformBatchZip(buf, {
        format: opts.format || "wav",
        bitDepth: opts.bitDepth || 24,
        signal: ac.signal,
        onProgress: (done, total, id) => {
          checkCancel();
          self.postMessage({ type: "progress", jobId, done, total, stage: id, pct: Math.round((done / Math.max(1, total)) * 100) });
        },
      });
      checkCancel();
      const slimResults = res.results.map(({ bytes, ...rest }) => ({ ...rest, byteLength: bytes.byteLength }));
      self.postMessage({ type: "done", jobId, result: { zipBytes: res.zipBytes, results: slimResults, manifest: res.manifest } }, [res.zipBytes.buffer]);
    } else {
      throw new Error("Unknown export worker op: " + op);
    }
  } catch (err) {
    self.postMessage({ type: "error", jobId, message: err?.message || String(err) });
  }
};
