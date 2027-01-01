/**
 * AetherMix Pro v1.7 Milestone 4 (V17-4) —
 *   1. Multi-Track Stem Batch Export (Pure-JS Store-Mode PKZIP + LUFS/TP Manifest)
 *   2. Loudness-Matched A/B Reference Auditioning (ITU-R BS.1770-4 LUFS Gain Match)
 */

import { LUFSMeter } from "./metering.js";
import { encodeWavArrayBuffer, measureBufferTruePeak, normalizeAndVerifyBuffer } from "./exporter.js";
import { appendBwfAndIxmlChunks } from "./dsp/spectral-delivery-v14.js";

// Precomputed IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

/** Compute IEEE 802.3 CRC-32 checksum for a Uint8Array. */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Package an array of { name: string, data: Uint8Array } into a valid
 * uncompressed (store-mode, method 0) PKZIP archive. Zero external dependencies.
 */
export function buildStoreZip(files) {
  const enc = new TextEncoder();
  const entries = files.map((f) => {
    const nameBytes = enc.encode(f.name);
    const data = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
    return { nameBytes, data, crc: crc32(data) };
  });

  let localSize = 0;
  let cdSize = 0;
  for (const e of entries) {
    localSize += 30 + e.nameBytes.length + e.data.length;
    cdSize += 46 + e.nameBytes.length;
  }

  const out = new Uint8Array(localSize + cdSize + 22);
  const dv = new DataView(out.buffer);
  let pos = 0;
  const offsets = [];

  // Local file headers + payloads
  for (const e of entries) {
    offsets.push(pos);
    dv.setUint32(pos, 0x04034b50, true); // Local file header signature
    dv.setUint16(pos + 4, 20, true);     // Version needed (2.0)
    dv.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    dv.setUint16(pos + 8, 0, true);      // Method 0 = STORE
    dv.setUint16(pos + 10, 0, true);     // Mod time
    dv.setUint16(pos + 12, 0, true);     // Mod date
    dv.setUint32(pos + 14, e.crc, true);
    dv.setUint32(pos + 18, e.data.length, true);
    dv.setUint32(pos + 22, e.data.length, true);
    dv.setUint16(pos + 26, e.nameBytes.length, true);
    dv.setUint16(pos + 28, 0, true);     // Extra len
    out.set(e.nameBytes, pos + 30);
    out.set(e.data, pos + 30 + e.nameBytes.length);
    pos += 30 + e.nameBytes.length + e.data.length;
  }

  const cdStart = pos;
  // Central Directory headers
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    dv.setUint32(pos, 0x02014b50, true); // Central directory signature
    dv.setUint16(pos + 4, 20, true);     // Version made by
    dv.setUint16(pos + 6, 20, true);     // Version needed
    dv.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    dv.setUint16(pos + 10, 0, true);     // Method 0 = STORE
    dv.setUint16(pos + 12, 0, true);
    dv.setUint16(pos + 14, 0, true);
    dv.setUint32(pos + 16, e.crc, true);
    dv.setUint32(pos + 20, e.data.length, true);
    dv.setUint32(pos + 24, e.data.length, true);
    dv.setUint16(pos + 28, e.nameBytes.length, true);
    dv.setUint16(pos + 30, 0, true);
    dv.setUint16(pos + 32, 0, true);
    dv.setUint16(pos + 34, 0, true);
    dv.setUint16(pos + 36, 0, true);
    dv.setUint32(pos + 38, 0, true);
    dv.setUint32(pos + 42, offsets[i], true);
    out.set(e.nameBytes, pos + 46);
    pos += 46 + e.nameBytes.length;
  }

  // End of Central Directory record
  dv.setUint32(pos, 0x06054b50, true);
  dv.setUint16(pos + 4, 0, true);
  dv.setUint16(pos + 6, 0, true);
  dv.setUint16(pos + 8, entries.length, true);
  dv.setUint16(pos + 10, entries.length, true);
  dv.setUint32(pos + 12, cdSize, true);
  dv.setUint32(pos + 16, cdStart, true);
  dv.setUint16(pos + 20, 0, true);

  return out;
}

/** Sanitize a track or bus name into a clean numbered WAV filename. */
export function sanitizeStemFilename(index, name, suffix = "") {
  const num = String(index + 1).padStart(2, "0");
  const clean = String(name || "Stem")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || "Stem";
  const suf = suffix ? "_" + String(suffix).replace(/[^a-zA-Z0-9_+-]+/g, "") : "";
  return num + "_" + clean + suf + ".wav";
}

function hasAudioSignal(audioBuffer) {
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const samples = audioBuffer.getChannelData(ch);
    for (let i = 0; i < samples.length; i++) {
      if (samples[i] !== 0) return true;
    }
  }
  return false;
}

/** Measure ITU-R BS.1770-4 integrated LUFS of an AudioBuffer (or buffer-like object). */
export function measureBufferLufs(audioBuffer) {
  if (!audioBuffer || !audioBuffer.length) return -Infinity;
  const sr = audioBuffer.sampleRate || 48000;
  const L = audioBuffer.getChannelData(0);
  const R = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : L;
  const res = new LUFSMeter(sr).analyzeBuffer(audioBuffer);
  return Number.isFinite(res.integratedLUFS) ? res.integratedLUFS : -Infinity;
}

/**
 * DOM-free controller for Loudness-Matched A/B Reference Auditioning.
 * Matches Reference playback gain to Mix integrated LUFS so A/B comparisons
 * are free from louder-is-better bias.
 */
export class LoudnessMatchedABController {
  constructor() {
    this.mode = "mix"; // "mix" | "ref"
    this.matchEnabled = true;
    this.mixLufs = -Infinity;
    this.refLufs = -Infinity;
    this.matchGainDb = 0;
  }

  analyze(mixBuffer, refBuffer) {
    this.mixLufs = measureBufferLufs(mixBuffer);
    this.refLufs = measureBufferLufs(refBuffer);
    if (Number.isFinite(this.mixLufs) && Number.isFinite(this.refLufs)) {
      this.matchGainDb = Math.max(-24, Math.min(24, this.mixLufs - this.refLufs));
    } else {
      this.matchGainDb = 0;
    }
    return {
      mixLufs: this.mixLufs,
      refLufs: this.refLufs,
      matchGainDb: this.matchGainDb,
    };
  }

  setMode(mode) {
    this.mode = mode === "ref" ? "ref" : "mix";
    return this.mode;
  }

  toggle() {
    return this.setMode(this.mode === "mix" ? "ref" : "mix");
  }

  setMatchEnabled(on) {
    this.matchEnabled = Boolean(on);
    return this.matchEnabled;
  }

  /** Linear gain to apply to Reference playback when auditioning. */
  getRefGainLinear() {
    if (this.mode !== "ref" || !this.matchEnabled) return 1.0;
    return Math.pow(10, this.matchGainDb / 20);
  }
}

/**
 * Render each selected track offline independently and bundle WAV stems + manifest.json
 * into a single store-mode PKZIP archive.
 */
export async function exportStemBatchZip(engine, opts = {}) {
  const bitDepth = opts.bitDepth ?? 24;
  const dither = opts.dither ?? "tpdf";
  const normalizeLufs = opts.normalizeLufs ?? null;
  const embedBwf = opts.embedBwf !== false;
  const tracks = engine.tracks || [];
  if (!tracks.length) throw new Error("No tracks available to export.");

  const savedMute = tracks.map((t) => Boolean(t.muted));
  const savedSolo = tracks.map((t) => Boolean(t.solo));
  const zipFiles = [];
  const manifest = [];

  try {
    for (let i = 0; i < tracks.length; i++) {
      const target = tracks[i];
      if (typeof opts.onProgress === "function") opts.onProgress(i, tracks.length, target.name);

      // Isolate single track cleanly
      for (let j = 0; j < tracks.length; j++) {
        tracks[j].solo = false;
        tracks[j].muted = j !== i;
      }

      const rendered = await engine.renderOffline();
      let output = rendered;
      if (typeof normalizeLufs === "number" && Number.isFinite(normalizeLufs)) {
        output = normalizeAndVerifyBuffer(rendered, {
          normalize: true,
          targetLUFS: normalizeLufs,
          enforceCeiling: true,
        }).buffer;
      }
      const lufs = measureBufferLufs(output);
      const truePeak = measureBufferTruePeak(output).truePeakDb;
      const hasSignal = hasAudioSignal(output);

      let wavAb = encodeWavArrayBuffer(output, Number(bitDepth), {
        dither: dither === false ? "none" : dither === true ? "tpdf" : dither,
      });
      if (embedBwf) {
        wavAb = appendBwfAndIxmlChunks(wavAb, {
          description: "AetherMix Pro v1.7 Stem: " + target.name,
          originator: "AetherMix Pro v1.7",
          integratedLufs: Number.isFinite(lufs) ? lufs : -Infinity,
          maxTruePeakDbTp: hasSignal ? truePeak : -Infinity,
        });
      }

      const filename = sanitizeStemFilename(i, target.name, Number.isFinite(normalizeLufs) ? (normalizeLufs + "LUFS") : "");
      zipFiles.push({ name: filename, data: new Uint8Array(wavAb) });
      manifest.push({
        index: i + 1,
        trackId: target.id,
        name: target.name,
        filename,
        sampleRate: rendered.sampleRate,
        durationSec: Number((rendered.length / rendered.sampleRate).toFixed(3)),
        integratedLufs: Number.isFinite(lufs) ? Number(lufs.toFixed(2)) : null,
        truePeakDbtp: hasSignal ? Number(truePeak.toFixed(2)) : null,
        bitDepth,
      });
    }
  } finally {
    for (let j = 0; j < tracks.length; j++) {
      tracks[j].muted = savedMute[j];
      tracks[j].solo = savedSolo[j];
    }
    if (typeof engine._notify === "function") engine._notify();
  }

  zipFiles.push({
    name: "manifest.json",
    data: new TextEncoder().encode(JSON.stringify({ generator: "AetherMix Pro v1.7", stems: manifest }, null, 2)),
  });

  const zipBytes = buildStoreZip(zipFiles);
  return { zipBytes, manifest, fileCount: zipFiles.length };
}
