/**
 * AetherMix Pro — Offline Opus Export via WebCodecs (v1.3 platform)
 *
 * Encodes a rendered AudioBuffer faster than real time with AudioEncoder ("opus") and muxes the
 * packets into WebM or Ogg with src/opus-mux.js. Falls back to the v1.2 real-time MediaRecorder
 * path when WebCodecs is unavailable, unsupported for the requested configuration, or fails.
 *
 * Opus operates at 48 kHz internally; input at other rates is converted with the windowed-sinc
 * resampler before encoding.
 */

import { muxWebMOpus, muxOggOpus } from "./opus-mux.js";
import { resampleBuffer } from "./resample.js";
import { exportCompressedAudio, detectCompressedFormats } from "./exporter.js";
import { ExportCancelledError } from "./exporter.js";

export const OPUS_SAMPLE_RATE = 48000;

/** Feature detection for WebCodecs audio encoding. */
export function isWebCodecsAudioSupported() {
  return typeof globalThis.AudioEncoder === "function" && typeof globalThis.AudioData === "function";
}

/**
 * Ask the browser whether a specific Opus encoder configuration is supported.
 * @param {{ numberOfChannels?: number, bitrate?: number }} [opts]
 */
export async function isOpusEncodeSupported(opts = {}) {
  if (!isWebCodecsAudioSupported()) return false;
  try {
    const res = await globalThis.AudioEncoder.isConfigSupported({
      codec: "opus",
      sampleRate: OPUS_SAMPLE_RATE,
      numberOfChannels: opts.numberOfChannels || 2,
      bitrate: opts.bitrate || 192000
    });
    return Boolean(res && res.supported);
  } catch {
    return false;
  }
}

function toPlanar(bufferLike, frames, offset, channels) {
  const out = new Float32Array(frames * channels);
  for (let ch = 0; ch < channels; ch++) {
    const src = bufferLike.getChannelData(Math.min(ch, bufferLike.numberOfChannels - 1));
    out.set(src.subarray(offset, offset + frames), ch * frames);
  }
  return out;
}

/**
 * Encode a buffer-like object to Opus packets with WebCodecs.
 * @returns {Promise<{ packets: Array<{ data: Uint8Array, timestampUs: number, durationUs: number }>, description: Uint8Array | null }>}
 */
export async function encodeOpusPackets(bufferLike, opts = {}) {
  if (!isWebCodecsAudioSupported()) throw new Error("WebCodecs AudioEncoder is not available.");
  let src = bufferLike;
  if (src.sampleRate !== OPUS_SAMPLE_RATE) src = resampleBuffer(src, OPUS_SAMPLE_RATE);
  const channels = Math.min(2, Math.max(1, opts.channels || src.numberOfChannels));
  const bitrate = opts.bitrate || 192000;
  const packets = [];
  let description = null;
  let encoderError = null;

  const encoder = new globalThis.AudioEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, timestampUs: chunk.timestamp, durationUs: chunk.duration || 20000 });
      const desc = metadata && metadata.decoderConfig && metadata.decoderConfig.description;
      if (desc && !description) {
        description = desc instanceof ArrayBuffer ? new Uint8Array(desc) : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength);
      }
    },
    error: (e) => { encoderError = e; }
  });
  encoder.configure({ codec: "opus", sampleRate: OPUS_SAMPLE_RATE, numberOfChannels: channels, bitrate });

  const chunkFrames = 48000; // 1 second per AudioData keeps memory bounded and allows progress
  const total = src.length;
  try {
    for (let offset = 0; offset < total; offset += chunkFrames) {
      if (opts.signal && opts.signal.aborted) throw new ExportCancelledError();
      if (encoderError) throw encoderError;
      const frames = Math.min(chunkFrames, total - offset);
      const audioData = new globalThis.AudioData({
        format: "f32-planar",
        sampleRate: OPUS_SAMPLE_RATE,
        numberOfFrames: frames,
        numberOfChannels: channels,
        timestamp: Math.round((offset / OPUS_SAMPLE_RATE) * 1e6),
        data: toPlanar(src, frames, offset, channels)
      });
      encoder.encode(audioData);
      audioData.close();
      // Back-pressure: don't let the encode queue grow without bound.
      while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
      if (opts.onProgress) opts.onProgress(Math.min(1, (offset + frames) / total));
      await new Promise((r) => setTimeout(r, 0));
    }
    await encoder.flush();
  } finally {
    try { if (encoder.state !== "closed") encoder.close(); } catch {}
  }
  if (encoderError) throw encoderError;
  if (opts.signal && opts.signal.aborted) throw new ExportCancelledError();
  packets.sort((a, b) => a.timestampUs - b.timestampUs);
  return { packets, description, frames: total };
}

/**
 * Export compressed Opus audio, preferring offline WebCodecs and falling back to MediaRecorder.
 * @param {AudioContext | null} ctx live context (only needed for the MediaRecorder fallback)
 * @param {object} bufferLike rendered, normalized buffer
 * @param {{ container?: "webm" | "ogg", bitrate?: number, mimeType?: string, onProgress?: Function, signal?: AbortSignal, allowFallback?: boolean }} [opts]
 * @returns {Promise<{ blob: Blob, mimeType: string, ext: string, method: "webcodecs" | "mediarecorder", elapsedMs: number }>}
 */
export async function exportOpusOffline(ctx, bufferLike, opts = {}) {
  const t0 = Date.now();
  let container = opts.container;
  if (!container && opts.mimeType) container = /ogg/.test(opts.mimeType) ? "ogg" : "webm";
  container = container === "ogg" ? "ogg" : "webm";

  if (await isOpusEncodeSupported({ numberOfChannels: Math.min(2, bufferLike.numberOfChannels), bitrate: opts.bitrate })) {
    try {
      const { packets, description, frames } = await encodeOpusPackets(bufferLike, {
        bitrate: opts.bitrate,
        signal: opts.signal,
        onProgress: opts.onProgress
      });
      if (packets.length === 0) throw new Error("Opus encoder produced no packets.");
      const bytes = container === "ogg"
        ? muxOggOpus(packets, { channels: Math.min(2, bufferLike.numberOfChannels), inputSampleRate: bufferLike.sampleRate, description })
        : muxWebMOpus(packets, { channels: Math.min(2, bufferLike.numberOfChannels), description, durationMs: (frames / OPUS_SAMPLE_RATE) * 1000 });
      const mimeType = container === "ogg" ? "audio/ogg;codecs=opus" : "audio/webm;codecs=opus";
      return { blob: new Blob([bytes], { type: mimeType }), mimeType, ext: container, method: "webcodecs", elapsedMs: Date.now() - t0, packets: packets.length };
    } catch (err) {
      if (err && err.cancelled) throw err;
      if (opts.allowFallback === false) throw err;
      console.warn("AetherMix: WebCodecs Opus export failed, falling back to MediaRecorder.", err);
    }
  }

  if (!ctx) throw new Error("Compressed export unavailable: WebCodecs unsupported and no AudioContext for MediaRecorder.");
  const { supported } = detectCompressedFormats();
  if (!supported) throw new Error("Compressed audio export is not supported in this browser.");
  const res = await exportCompressedAudio(ctx, bufferLike, { mimeType: opts.mimeType, audioBitsPerSecond: opts.bitrate || 192000 });
  return { ...res, method: "mediarecorder", elapsedMs: Date.now() - t0 };
}
