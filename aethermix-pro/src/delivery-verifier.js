/**
 * AetherMix Pro v2.2 Milestone 4 (V22-4) — Direct Streaming FLAC Export
 * & Automated Delivery Metadata Verifier (WAV/BWF + iXML + FLAC MD5 + DDP 2.00).
 */

import { encodeFlacStream, decodeFlac } from "./flac-codec.js";
import { parseDdpImageSet } from "./album-sequencer.js";

export function exportStreamingFlacBytes(audioBuffer, bitsPerSample = 24, opts = {}) {
  const bps = bitsPerSample === 16 ? 16 : 24;
  const numCh = Math.max(1, Math.min(2, audioBuffer.numberOfChannels || 1));
  const len = audioBuffer.length;
  const scale = bps === 16 ? 32767 : 8388607;
  const intCh = [];
  for (let c = 0; c < numCh; c++) {
    const src = audioBuffer.getChannelData(c);
    const dst = new Int32Array(len);
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, Number.isFinite(src[i]) ? src[i] : 0));
      dst[i] = Math.round(s * scale);
    }
    intCh.push(dst);
  }
  const blockSize = Number(opts.blockSize ?? 4096);
  const totalFrames = Math.ceil(len / blockSize);
  const chunks = [];
  let frameDone = 0;
  for (const chunk of encodeFlacStream(intCh, audioBuffer.sampleRate || 48000, bps, { ...opts, blockSize })) {
    chunks.push(chunk);
    if (chunks.length > 1) {
      frameDone++;
      if (typeof opts.onProgress === "function") opts.onProgress(frameDone, totalFrames);
    }
  }
  const totalBytes = chunks.reduce((s, c) => s + c.length, 0);
  const flacBytes = new Uint8Array(totalBytes);
  let off = 0;
  for (const c of chunks) { flacBytes.set(c, off); off += c.length; }
  return { flacBytes, chunkCount: chunks.length, bytes: totalBytes };
}

export function verifyWavBwfMetadata(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const errors = [];
  if (u8.byteLength < 44) return { ok: false, format: "WAV/BWF", errors: ["File too short for RIFF/WAVE header"] };
  const ascii = (o, n) => String.fromCharCode(...u8.subarray(o, o + n));
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") {
    return { ok: false, format: "WAV/BWF", errors: ["Missing RIFF/WAVE signature"] };
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = 12;
  let sampleRate = 0, channels = 0, bitDepth = 0, audioFormat = 0;
  let hasFmt = false, hasData = false, hasBext = false, hasIxml = false;
  let originationDate = "";
  while (off + 8 <= u8.byteLength) {
    const id = ascii(off, 4);
    const size = dv.getUint32(off + 4, true);
    if (id === "fmt " && off + 24 <= u8.byteLength) {
      hasFmt = true;
      audioFormat = dv.getUint16(off + 8, true);
      channels = dv.getUint16(off + 10, true);
      sampleRate = dv.getUint32(off + 12, true);
      bitDepth = dv.getUint16(off + 22, true);
    } else if (id === "data") {
      hasData = size > 0;
    } else if (id === "bext") {
      hasBext = size >= 340;
      if (off + 8 + 330 <= u8.byteLength) {
        originationDate = ascii(off + 8 + 320, 10).replace(/\0+$/, "");
      }
    } else if (id === "iXML") {
      hasIxml = size > 0;
    }
    off += 8 + size + (size & 1);
  }
  if (!hasFmt) errors.push("Missing fmt chunk");
  if (!hasData) errors.push("Missing or empty data chunk");
  return {
    ok: errors.length === 0,
    format: "WAV/BWF",
    audioFormat,
    sampleRate,
    channels,
    bitDepth,
    hasBext,
    hasIxml,
    originationDate,
    bytes: u8.byteLength,
    errors,
  };
}

export function verifyFlacDelivery(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    const dec = decodeFlac(u8);
    return {
      ok: true,
      format: "FLAC",
      sampleRate: dec.sampleRate,
      bitsPerSample: dec.bitsPerSample,
      channels: dec.channels || dec.intChannels.length,
      samples: dec.intChannels[0]?.length || 0,
      md5Verified: true,
      bytes: u8.byteLength,
      errors: [],
    };
  } catch (err) {
    return { ok: false, format: "FLAC", md5Verified: false, bytes: u8.byteLength, errors: [err.message] };
  }
}

export function verifyDdpDelivery(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    const parsed = parseDdpImageSet(u8);
    const ok = parsed.ddpVersion === "DDP 2.00" && parsed.imageSectors > 0;
    return {
      ok,
      format: "DDP 2.00",
      sectors: parsed.imageSectors,
      trackCount: parsed.tracks?.length || 0,
      bytes: u8.byteLength,
      errors: ok ? [] : ["Invalid DDP 2.00 structure"],
    };
  } catch (err) {
    return { ok: false, format: "DDP 2.00", sectors: 0, trackCount: 0, bytes: u8.byteLength, errors: [err.message] };
  }
}

export function verifyDeliveryArtifact(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.byteLength >= 4) {
    const m = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
    if (m === "fLaC") return verifyFlacDelivery(u8);
    if (m === "RIFF") return verifyWavBwfMetadata(u8);
    if (u8[0] === 0x50 && u8[1] === 0x4b) return verifyDdpDelivery(u8);
  }
  return { ok: false, format: "UNKNOWN", bytes: u8.byteLength, errors: ["Unrecognized delivery file magic"] };
}
