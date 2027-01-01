import { appendBwfAndIxmlChunks } from "./dsp/spectral-delivery-v14.js";
import { buildRf64Header, createStreamingRf64Writer } from "./rf64-wav.js";
/**
 * AetherMix Pro — Advanced Export Engine (v1.2)
 *
 *  - Loudness normalization gain math (target LUFS -> dB & linear gain)
 *  - 4x oversampled True Peak verification & ceiling protection
 *  - RIFF WAV encoding: 16-bit PCM, 24-bit PCM, and 32-bit IEEE Float
 *  - Dither modes: TPDF, 2nd-order high-pass Noise-Shaped dither, or None
 *  - Compressed audio export via MediaRecorder (WebM/Opus or OGG/Opus) with graceful detection
 */

import { computeTruePeak4x, LUFSMeter } from "./metering.js";
import { dbToGain, gainToDb } from "./effects.js";

// v1.3 PLATFORM: thrown by encodeWavArrayBuffer when a shouldCancel hook returns true.
export class ExportCancelledError extends Error {
  constructor(message = "Export cancelled") {
    super(message);
    this.name = "ExportCancelledError";
    this.cancelled = true;
  }
}

/**
 * Compute loudness normalization gain to hit a target integrated LUFS.
 * @param {number} measuredLUFS
 * @param {number} [targetLUFS=-14]
 * @param {number} [maxGainDb=24]
 * @returns {{ gainDb: number, linearGain: number, skipped: boolean }}
 */
export function computeNormalizationGainDb(measuredLUFS, targetLUFS = -14, maxGainDb = 24) {
  if (!Number.isFinite(measuredLUFS) || measuredLUFS <= -69 || !Number.isFinite(targetLUFS)) {
    return { gainDb: 0, linearGain: 1, skipped: true };
  }
  const rawDb = targetLUFS - measuredLUFS;
  const gainDb = Math.max(-maxGainDb, Math.min(maxGainDb, rawDb));
  return {
    gainDb,
    linearGain: dbToGain(gainDb),
    skipped: false
  };
}

/**
 * Measure 4x oversampled True Peak and sample peak across all channels of an AudioBuffer-like object.
 * @param {{ numberOfChannels: number, getChannelData(ch: number): Float32Array }} audioBuffer
 * @returns {{ truePeakDb: number, samplePeakDb: number, truePeakLinear: number }}
 */
export function measureBufferTruePeak(audioBuffer) {
  let truePeakDb = -100;
  let samplePeakDb = -100;
  let truePeakLinear = 0;
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const res = computeTruePeak4x(audioBuffer.getChannelData(ch));
    if (res.dbTP > truePeakDb) truePeakDb = res.dbTP;
    if (res.samplePeakDb > samplePeakDb) samplePeakDb = res.samplePeakDb;
    if (res.linear > truePeakLinear) truePeakLinear = res.linear;
  }
  return { truePeakDb, samplePeakDb, truePeakLinear };
}

/**
 * Apply loudness normalization gain and verify/enforce the True Peak ceiling on a buffer.
 * Pure JS / DOM-free: returns a plain AudioBuffer-compatible object with copied Float32Arrays.
 *
 * @param {{ sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch: number): Float32Array }} audioBuffer
 * @param {object} [opts]
 * @param {boolean} [opts.normalize=false]
 * @param {number} [opts.targetLUFS=-14]
 * @param {number} [opts.ceilingDb=-1.0]
 * @param {boolean} [opts.enforceCeiling=true]
 * @returns {{
 *   buffer: { sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch: number): Float32Array },
 *   measuredLUFS: number,
 *   finalLUFS: number,
 *   appliedGainDb: number,
 *   ceilingTrimDb: number,
 *   verifiedTruePeakDb: number,
 *   samplePeakDb: number,
 *   ceilingPassed: boolean
 * }}
 */
export function normalizeAndVerifyBuffer(audioBuffer, opts = {}) {
  const normalize = Boolean(opts.normalize);
  const targetLUFS = typeof opts.targetLUFS === "number" ? opts.targetLUFS : -14;
  const ceilingDb = typeof opts.ceilingDb === "number" ? opts.ceilingDb : -1.0;
  const enforceCeiling = opts.enforceCeiling !== false;

  const meter = new LUFSMeter(audioBuffer.sampleRate);
  const initialAnalysis = meter.analyzeBuffer(audioBuffer);
  const measuredLUFS = initialAnalysis.integratedLUFS;

  let normGainDb = 0;
  if (normalize) {
    normGainDb = computeNormalizationGainDb(measuredLUFS, targetLUFS).gainDb;
  }

  const numChannels = audioBuffer.numberOfChannels;
  const length = audioBuffer.length;
  const outChannels = [];
  const normLinear = dbToGain(normGainDb);

  for (let ch = 0; ch < numChannels; ch++) {
    const src = audioBuffer.getChannelData(ch);
    const dst = new Float32Array(length);
    for (let i = 0; i < length; i++) dst[i] = src[i] * normLinear;
    outChannels.push(dst);
  }

  const outBuf = {
    sampleRate: audioBuffer.sampleRate,
    numberOfChannels: numChannels,
    length,
    getChannelData(ch) { return outChannels[ch]; }
  };

  let peaks = measureBufferTruePeak(outBuf);
  let ceilingTrimDb = 0;

  // Enforce ceiling with exact linear trim if 4x true peak exceeds ceiling
  if (enforceCeiling && peaks.truePeakDb > ceilingDb) {
    ceilingTrimDb = ceilingDb - peaks.truePeakDb - 0.02;
    const trimLinear = dbToGain(ceilingTrimDb);
    for (let ch = 0; ch < numChannels; ch++) {
      const dst = outChannels[ch];
      for (let i = 0; i < length; i++) dst[i] *= trimLinear;
    }
    peaks = measureBufferTruePeak(outBuf);
  }

  const appliedGainDb = normGainDb + ceilingTrimDb;
  const finalLUFS = measuredLUFS <= -69 ? -70 : measuredLUFS + appliedGainDb;

  return {
    buffer: outBuf,
    measuredLUFS,
    finalLUFS,
    appliedGainDb,
    ceilingTrimDb,
    verifiedTruePeakDb: peaks.truePeakDb,
    samplePeakDb: peaks.samplePeakDb,
    ceilingPassed: peaks.truePeakDb <= ceilingDb + 0.05
  };
}

/**
 * Encode an AudioBuffer (or buffer-like object) into a RIFF WAVE ArrayBuffer.
 * Supports 16-bit PCM, 24-bit PCM, and 32-bit IEEE Float (format tag 3).
 * Supports TPDF dither, 2nd-order high-pass noise-shaped dither, or no dither.
 *
 * @param {{ numberOfChannels: number, sampleRate: number, length: number, getChannelData(ch: number): Float32Array }} audioBuffer
 * @param {16 | 24 | 32} [bitDepth=24]
 * @param {boolean | { dither?: "tpdf" | "noise-shaped" | "none" }} [ditherOrOpts="tpdf"]
 * @returns {ArrayBuffer}
 */
export function encodeWavArrayBuffer(audioBuffer, bitDepth = 24, ditherOrOpts = "tpdf") {
  let ditherMode = "tpdf";
  if (typeof ditherOrOpts === "boolean") {
    ditherMode = ditherOrOpts ? "tpdf" : "none";
  } else if (typeof ditherOrOpts === "string") {
    ditherMode = ditherOrOpts;
  } else if (ditherOrOpts && typeof ditherOrOpts.dither === "string") {
    ditherMode = ditherOrOpts.dither;
  }
  // v1.3 PLATFORM: optional deterministic RNG + cooperative progress/cancel hooks (defaults unchanged)
  const platOpts = ditherOrOpts && typeof ditherOrOpts === "object" ? ditherOrOpts : null;
  const platRandom = platOpts && typeof platOpts.random === "function" ? platOpts.random : Math.random;
  const platProgress = platOpts && typeof platOpts.onProgress === "function" ? platOpts.onProgress : null;
  const platCancel = platOpts && typeof platOpts.shouldCancel === "function" ? platOpts.shouldCancel : null;

  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  // v1.3 PRISTINE (Rule 7.1): noise shaping is only legal at sampleRate >= 44.1 kHz
  if (ditherMode === "noise-shaped" && sampleRate < 44100) ditherMode = "tpdf";
  const numFrames = audioBuffer.length;
  const isFloat32 = bitDepth === 32;
  const bytesPerSample = isFloat32 ? 4 : bitDepth === 16 ? 2 : 3;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  if (36 + dataSize > 0xffffffff) {
    // v2.5 (V25-2): Automatic EBU Tech 3306 RF64 streaming fallback above 4 GB instead of throwing
    const header = buildRf64Header({ numChannels, sampleRate, bitDepth, numFrames });
    return {
      format: "rf64",
      streamingFallback: true,
      header,
      dataSize: BigInt(numFrames) * BigInt(blockAlign),
      createWriter: () => createStreamingRf64Writer({ numChannels, sampleRate, bitDepth })
    };
  }
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat32 ? 3 : 1, true); // 3 = IEEE_FLOAT, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, isFloat32 ? 32 : bitDepth, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(audioBuffer.getChannelData(ch));

  let offset = 44;

  if (isFloat32) {
    for (let i = 0; i < numFrames; i++) {
      if ((platProgress || platCancel) && (i & 16383) === 0) {
        if (platCancel && platCancel()) throw new ExportCancelledError();
        if (platProgress) platProgress(i / Math.max(1, numFrames));
      }
      for (let ch = 0; ch < numChannels; ch++) {
        view.setFloat32(offset, channels[ch][i], true);
        offset += 4;
      }
    }
    if (platOpts && platOpts.includeBwf) {
      return appendBwfAndIxmlChunks(arrayBuffer, platOpts.bwfMetadata || {});
    }
    return arrayBuffer;
  }

  const maxInt = bitDepth === 16 ? 32767 : 8388607;
  const invMax = 1 / maxInt;

  // Per-channel error feedback states for 2nd-order high-pass noise shaping (c1 = 1.5, c2 = -0.5)
  const err1 = new Float64Array(numChannels);
  const err2 = new Float64Array(numChannels);

  for (let i = 0; i < numFrames; i++) {
    if ((platProgress || platCancel) && (i & 16383) === 0) { // v1.3 PLATFORM
      if (platCancel && platCancel()) throw new ExportCancelledError();
      if (platProgress) platProgress(i / numFrames);
    }
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = channels[ch][i];
      let shaped = sample;

      if (ditherMode === "noise-shaped") {
        // Subtract shaped quantization error from previous 2 samples to push noise to HF
        shaped = sample - 1.5 * err1[ch] + 0.5 * err2[ch];
        const tpdf = (platRandom() - platRandom()) * invMax;
        const clamped = Math.max(-1, Math.min(1, shaped + tpdf));
        const intVal = Math.round(clamped * maxInt);
        const quantized = intVal * invMax;
        const qErr = quantized - shaped;
        err2[ch] = err1[ch];
        err1[ch] = qErr;

        if (bitDepth === 16) {
          view.setInt16(offset, intVal, true);
          offset += 2;
        } else {
          view.setUint8(offset, intVal & 0xff);
          view.setUint8(offset + 1, (intVal >> 8) & 0xff);
          view.setUint8(offset + 2, (intVal >> 16) & 0xff);
          offset += 3;
        }
      } else {
        const dither = ditherMode === "tpdf" ? (platRandom() - platRandom()) * invMax : 0;
        const clamped = Math.max(-1, Math.min(1, sample + dither));
        const intVal = Math.round(clamped * maxInt);

        if (bitDepth === 16) {
          view.setInt16(offset, intVal, true);
          offset += 2;
        } else {
          view.setUint8(offset, intVal & 0xff);
          view.setUint8(offset + 1, (intVal >> 8) & 0xff);
          view.setUint8(offset + 2, (intVal >> 16) & 0xff);
          offset += 3;
        }
      }
    }
  }

  if (platOpts && platOpts.includeBwf) {
    return appendBwfAndIxmlChunks(arrayBuffer, platOpts.bwfMetadata || {});
  }
  return arrayBuffer;
}

/**
 * Encode an AudioBuffer into a RIFF WAVE Blob.
 * @param {AudioBuffer} audioBuffer
 * @param {16 | 24 | 32} [bitDepth=24]
 * @param {boolean | { dither?: "tpdf" | "noise-shaped" | "none" }} [ditherOrOpts="tpdf"]
 * @returns {Blob}
 */
export function encodeWavBlob(audioBuffer, bitDepth = 24, ditherOrOpts = "tpdf") {
  return new Blob([encodeWavArrayBuffer(audioBuffer, bitDepth, ditherOrOpts)], { type: "audio/wav" });
}

/**
 * Detect compressed audio formats supported by MediaRecorder in the current browser.
 * @returns {{ supported: boolean, formats: Array<{ mimeType: string, label: string, ext: string }> }}
 */
export function detectCompressedFormats() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return { supported: false, formats: [] };
  }
  const candidates = [
    { mimeType: "audio/webm;codecs=opus", label: "WebM / Opus", ext: "webm" },
    { mimeType: "audio/ogg;codecs=opus", label: "OGG / Opus", ext: "ogg" },
    { mimeType: "audio/webm", label: "WebM Audio", ext: "webm" }
  ];
  const formats = candidates.filter((c) => {
    try { return MediaRecorder.isTypeSupported(c.mimeType); } catch { return false; }
  });
  return { supported: formats.length > 0, formats };
}

/**
 * Export an AudioBuffer (or buffer-like object) to compressed audio via MediaRecorder.
 * Plays the rendered buffer in real time into a MediaStreamAudioDestinationNode.
 * @param {AudioContext} ctx
 * @param {{ sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch: number): Float32Array }} bufferLike
 * @param {{ mimeType?: string, audioBitsPerSecond?: number }} [opts]
 * @returns {Promise<{ blob: Blob, mimeType: string, ext: string }>}
 */
export async function exportCompressedAudio(ctx, bufferLike, opts = {}) {
  const { supported, formats } = detectCompressedFormats();
  if (!supported) {
    throw new Error("Compressed audio export (MediaRecorder) is not supported in this browser.");
  }
  const chosen = (opts.mimeType && formats.find((f) => f.mimeType === opts.mimeType)) || formats[0];

  // Copy into a real AudioBuffer for the live AudioContext
  const ab = ctx.createBuffer(bufferLike.numberOfChannels, bufferLike.length, bufferLike.sampleRate);
  for (let ch = 0; ch < bufferLike.numberOfChannels; ch++) {
    ab.getChannelData(ch).set(bufferLike.getChannelData(ch));
  }

  const dest = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = ab;
  src.connect(dest);

  const chunks = [];
  const recorder = new MediaRecorder(dest.stream, {
    mimeType: chosen.mimeType,
    audioBitsPerSecond: opts.audioBitsPerSecond || 192000
  });

  return new Promise((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = (ev) => reject(ev.error || new Error("MediaRecorder error"));
    recorder.onstop = () => {
      resolve({
        blob: new Blob(chunks, { type: chosen.mimeType }),
        mimeType: chosen.mimeType,
        ext: chosen.ext
      });
    };
    src.onended = () => {
      if (recorder.state === "recording") recorder.stop();
    };
    recorder.start(100);
    src.start(0);
  });
}

export { gainToDb, dbToGain };
