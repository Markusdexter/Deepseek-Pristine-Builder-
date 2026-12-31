/**
 * AetherMix Pro v1.8 Milestone 5 (V18-5) — Portable Single-File `.aethermix` Project Archive
 *   - Pure-JS store-mode PKZIP parser with IEEE 802.3 CRC-32 integrity verification
 *   - Bundles project.json (session state, automation, track metadata) + embedded WAV stems
 */

import { crc32, buildStoreZip } from "./stem-batch-export.js";
import { encodeWavArrayBuffer } from "./exporter.js";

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
  const bitDepth = opts.bitDepth ?? 24;
  const zipEntries = [];
  const trackEntries = [];

  for (const tr of tracks) {
    const audioPath = tr.buffer ? ("audio/" + tr.id + ".wav") : null;
    if (tr.buffer) {
      const wavAb = encodeWavArrayBuffer(tr.buffer, { bitDepth, dither: "tpdf" });
      zipEntries.push({ name: audioPath, data: new Uint8Array(wavAb) });
    }
    trackEntries.push({
      id: tr.id,
      name: tr.name,
      volumeDb: tr.volumeDb ?? 0,
      pan: tr.pan ?? 0,
      mute: Boolean(tr.mute),
      solo: Boolean(tr.solo),
      audioPath,
      inserts: typeof tr.getInsertsState === "function" ? tr.getInsertsState() : (tr.inserts || []),
    });
  }

  const manifest = {
    meta: {
      format: "aethermix-archive-v1",
      generator: "AetherMix Pro v1.8",
      createdAt: new Date().toISOString(),
      name: meta.name || "AetherMix Project",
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
  for (const [k, v] of files.entries()) {
    if (k.startsWith("audio/")) audioFiles.set(k, v);
  }
  return {
    meta: manifest.meta,
    session: manifest.session || {},
    tracks: manifest.tracks || [],
    audioFiles,
  };
}
