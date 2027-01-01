/**
 * AetherMix Pro v1.8 Milestone 5 (V18-5) — Portable Single-File `.aethermix` Project Archive
 *   - Pure-JS store-mode PKZIP parser with IEEE 802.3 CRC-32 integrity verification
 *   - Bundles project.json (session state, automation, track metadata) + embedded WAV stems
 */

import { crc32, buildStoreZip } from "./stem-batch-export.js";
import { encodeWavArrayBuffer } from "./exporter.js";
import { encodeFlac, decodeFlac } from "./flac-codec.js";

/**
 * Parse a store-mode PKZIP archive and verify IEEE 802.3 CRC-32 for every entry.
 * @param {Uint8Array} bytes
 * @returns {Map<string, Uint8Array>}
 */
export function parseStoreZip(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const dec = new TextDecoder();
  const files = new Map();
  let pos = 0;

  while (pos + 30 <= data.length) {
    const sig = dv.getUint32(pos, true);
    if (sig !== 0x04034b50) break; // reached Central Directory (0x02014b50)
    const method = dv.getUint16(pos + 8, true);
    if (method !== 0) throw new Error("Unsupported ZIP compression method: " + method);
    const expectedCrc = dv.getUint32(pos + 14, true);
    const compSize = dv.getUint32(pos + 18, true);
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);

    const nameStart = pos + 30;
    const payloadStart = nameStart + nameLen + extraLen;
    const payloadEnd = payloadStart + compSize;
    if (payloadEnd > data.length) throw new Error("Truncated ZIP entry.");

    const name = dec.decode(data.subarray(nameStart, nameStart + nameLen));
    const payload = data.slice(payloadStart, payloadEnd);
    const actualCrc = crc32(payload);
    if (actualCrc !== expectedCrc) {
      throw new Error("CRC-32 mismatch on archive entry: " + name);
    }
    files.set(name, payload);
    pos = payloadEnd;
  }

  if (files.size === 0) throw new Error("Invalid or empty .aethermix archive.");
  return files;
}

/**
 * Pack session JSON + track WAV stems into a single portable `.aethermix` archive.
 */
export function packProjectArchive(meta = {}, session = {}, tracks = [], opts = {}) {
  const audioFormat = opts.audioFormat === "flac" ? "flac" : "wav";
  const bitDepth = audioFormat === "flac" ? (Number(opts.bitDepth ?? 24) === 16 ? 16 : 24) : Number(opts.bitDepth ?? 24);
  if (audioFormat === "wav" && ![16, 24, 32].includes(bitDepth)) throw new Error("Unsupported project archive bit depth: " + opts.bitDepth);
  const ext = audioFormat === "flac" ? ".flac" : ".wav";
  const encodeAudio = (buf) => audioFormat === "flac"
    ? encodeFlac(buf, { bitsPerSample: bitDepth })
    : new Uint8Array(encodeWavArrayBuffer(buf, bitDepth, "none"));
  const zipEntries = [];
  const trackEntries = [];

  for (const tr of tracks) {
    const audioPath = tr.buffer ? ("audio/" + tr.id + ext) : null;
    if (tr.buffer) {
      zipEntries.push({ name: audioPath, data: encodeAudio(tr.buffer) });
    }
    let originalAudioPath = null;
    const original = opts.originalBuffers instanceof Map ? opts.originalBuffers.get(tr.id) : null;
    if (original) {
      originalAudioPath = "original/" + tr.id + ext;
      zipEntries.push({ name: originalAudioPath, data: encodeAudio(original) });
    }
    trackEntries.push({
      id: tr.id,
      name: tr.name,
      volumeDb: tr.volumeDb ?? 0,
      pan: tr.pan ?? 0,
      mute: Boolean(tr.mute),
      solo: Boolean(tr.solo),
      audioPath,
      ...(originalAudioPath ? { originalAudioPath } : {}),
      inserts: typeof tr.getInsertsState === "function" ? tr.getInsertsState() : (tr.inserts || []),
    });
  }

  const manifest = {
    meta: {
      format: "aethermix-archive-v1",
      generator: "AetherMix Pro v1.9",
      createdAt: new Date().toISOString(),
      name: meta.name || "AetherMix Project",
      audioFormat,
      audioEncoding: audioFormat === "flac" ? "flac-v1" : "wav-v2",
      bitDepth,
    },
    session,
    tracks: trackEntries,
  };

  zipEntries.unshift({
    name: "project.json",
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
  });

  return buildStoreZip(zipEntries);
}

/**
 * Unpack and verify a `.aethermix` project archive.
 */
export function unpackProjectArchive(archiveBytes) {
  const files = parseStoreZip(archiveBytes);
  const projBytes = files.get("project.json");
  if (!projBytes) throw new Error("Archive missing project.json manifest.");
  const manifest = JSON.parse(new TextDecoder().decode(projBytes));
  if (!manifest.meta || manifest.meta.format !== "aethermix-archive-v1") {
    throw new Error("Unrecognized .aethermix archive format.");
  }
  const audioFiles = new Map();
  const originalAudioFiles = new Map();
  for (const [k, v] of files.entries()) {
    if (k.startsWith("audio/")) audioFiles.set(k, v);
    if (k.startsWith("original/")) originalAudioFiles.set(k, v);
  }
  return {
    meta: manifest.meta,
    session: manifest.session || {},
    tracks: manifest.tracks || [],
    audioFiles,
    originalAudioFiles,
  };
}

/** Decode an embedded WAV into a lossless in-memory channel record. */
export function decodeProjectWav(bytes, { allowLegacy = false } = {}) {
  if (!bytes) throw new Error("Project archive is missing track audio.");
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (p) => String.fromCharCode(...data.subarray(p, p + 4));
  if (data.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Invalid WAV audio in project archive.");
  }
  const end = dv.getUint32(4, true) + 8;
  if (end > data.length || end < 12) throw new Error("Truncated WAV audio in project archive.");
  let fmt = null, audio = null;
  for (let p = 12; p + 8 <= end;) {
    const id = tag(p);
    const size = dv.getUint32(p + 4, true);
    const start = p + 8;
    if (start + size > end) throw new Error("Truncated WAV audio in project archive.");
    if (id === "fmt ") {
      if (size < 16) throw new Error("Invalid WAV format in project archive.");
      fmt = {
        format: dv.getUint16(start, true),
        channels: dv.getUint16(start + 2, true),
        sampleRate: dv.getUint32(start + 4, true),
        blockAlign: dv.getUint16(start + 12, true),
        bits: dv.getUint16(start + 14, true),
      };
    } else if (id === "data") {
      audio = { start, size };
    }
    p = start + size + (size % 2);
  }
  if (!fmt || !audio) throw new Error("Incomplete WAV audio in project archive.");
  // The initial v1.8 writer stored 24-bit samples but recorded zero bits per sample.
  if (allowLegacy && fmt.format === 1 && fmt.bits === 0) fmt.bits = 24;
  const { format, channels, sampleRate, bits } = fmt;
  if (!((format === 1 && (bits === 16 || bits === 24)) || (format === 3 && bits === 32))) {
    throw new Error("Unsupported WAV format in project archive.");
  }
  const size = bits / 8;
  const align = channels * size;
  if (!channels || channels > 32 || sampleRate < 3000 || sampleRate > 768000 ||
      fmt.blockAlign !== align || audio.size === 0 || audio.size % align !== 0) {
    throw new Error("Invalid WAV audio dimensions in project archive.");
  }
  const length = audio.size / align;
  const out = Array.from({ length: channels }, () => new Float32Array(length));
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const p = audio.start + i * align + c * size;
      let v;
      if (format === 3) v = dv.getFloat32(p, true);
      else if (bits === 16) v = dv.getInt16(p, true) / 32767;
      else {
        let n = data[p] | (data[p + 1] << 8) | (data[p + 2] << 16);
        if (n & 0x800000) n -= 0x1000000;
        v = n / 8388607;
      }
      if (!Number.isFinite(v)) throw new Error("Invalid audio samples in project archive.");
      out[c][i] = v;
    }
  }
  return { sampleRate, numberOfChannels: channels, length, channels: out };
}

/** Decode an embedded archive stem (either FLAC or WAV) into a channel record. */
export function decodeProjectAudio(bytes, { allowLegacy = false } = {}) {
  if (!bytes) throw new Error("Project archive is missing track audio.");
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length >= 4 && data[0] === 0x66 && data[1] === 0x4c && data[2] === 0x61 && data[3] === 0x43) {
    const dec = decodeFlac(data);
    return {
      sampleRate: dec.sampleRate,
      numberOfChannels: dec.numberOfChannels,
      length: dec.length,
      channels: dec.channels,
    };
  }
  return decodeProjectWav(data, { allowLegacy });
}
