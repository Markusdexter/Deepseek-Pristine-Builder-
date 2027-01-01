/**
 * AetherMix Pro v2.5 (V25-2) — Streaming RF64 (EBU Tech 3306) & Wave64 (Sony W64) > 4 GB WAV Writer
 * plus Multi-Channel 5.1 Surround (WAVE_FORMAT_EXTENSIBLE, dwChannelMask = 0x3F) Export.
 */

export const CHANNEL_MASK_STEREO = 0x03; // L | R
export const CHANNEL_MASK_5_1 = 0x3f;    // L | R | C | LFE | Ls | Rs

// KSDATAFORMAT_SUBTYPE_PCM & IEEE_FLOAT GUIDs (little-endian)
const GUID_PCM = new Uint8Array([0x01,0x00,0x00,0x00, 0x00,0x00, 0x10,0x00, 0x80,0x00, 0x00,0xaa,0x00,0x38,0x9b,0x71]);
const GUID_FLOAT = new Uint8Array([0x03,0x00,0x00,0x00, 0x00,0x00, 0x10,0x00, 0x80,0x00, 0x00,0xaa,0x00,0x38,0x9b,0x71]);

// Sony Wave64 GUIDs
const W64_RIFF = new Uint8Array([0x72,0x69,0x66,0x66, 0x2e,0x91, 0xcf,0x11, 0xa5,0xd6, 0x28,0xdb,0x04,0xc1,0x00,0x00]);
const W64_WAVE = new Uint8Array([0x77,0x61,0x76,0x65, 0xf3,0xac, 0xd3,0x11, 0x8c,0xd1, 0x00,0xc0,0x4f,0x8e,0xdb,0x8a]);
const W64_FMT  = new Uint8Array([0x66,0x6d,0x74,0x20, 0xf3,0xac, 0xd3,0x11, 0x8c,0xd1, 0x00,0xc0,0x4f,0x8e,0xdb,0x8a]);
const W64_DATA = new Uint8Array([0x64,0x61,0x74,0x61, 0xf3,0xac, 0xd3,0x11, 0x8c,0xd1, 0x00,0xc0,0x4f,0x8e,0xdb,0x8a]);

function writeAscii(u8, off, s) {
  for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
}

function writeFmtPayload(u8, dv, off, { numChannels, sampleRate, bitDepth, extensible, channelMask }) {
  const isFloat = bitDepth === 32;
  const bytesPerSample = isFloat ? 4 : bitDepth === 16 ? 2 : 3;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  dv.setUint16(off + 0, extensible ? 0xfffe : (isFloat ? 3 : 1), true);
  dv.setUint16(off + 2, numChannels, true);
  dv.setUint32(off + 4, sampleRate, true);
  dv.setUint32(off + 8, byteRate, true);
  dv.setUint16(off + 12, blockAlign, true);
  dv.setUint16(off + 14, isFloat ? 32 : bitDepth, true);
  if (extensible) {
    dv.setUint16(off + 16, 22, true); // cbSize
    dv.setUint16(off + 18, isFloat ? 32 : bitDepth, true); // wValidBitsPerSample
    dv.setUint32(off + 20, channelMask ?? (numChannels >= 6 ? CHANNEL_MASK_5_1 : CHANNEL_MASK_STEREO), true);
    u8.set(isFloat ? GUID_FLOAT : GUID_PCM, off + 24);
  }
}

/**
 * Build an EBU Tech 3306 RF64 header (with 64-bit ds64 chunk & optional WAVE_FORMAT_EXTENSIBLE).
 */
export function buildRf64Header({ numChannels = 2, sampleRate = 48000, bitDepth = 24, numFrames = 0, channelMask = null } = {}) {
  const isFloat = bitDepth === 32;
  const bytesPerSample = isFloat ? 4 : bitDepth === 16 ? 2 : 3;
  const extensible = numChannels > 2 || channelMask != null;
  const fmtBodySize = extensible ? 40 : 16;
  const headerSize = 12 + 36 + (8 + fmtBodySize) + 8; // RF64(12) + ds64(36) + fmt(8+body) + data(8)
  const dataSize = BigInt(numFrames) * BigInt(numChannels * bytesPerSample);
  const riffSize = BigInt(headerSize - 8) + dataSize;

  const u8 = new Uint8Array(headerSize);
  const dv = new DataView(u8.buffer);
  writeAscii(u8, 0, "RF64");
  dv.setUint32(4, 0xffffffff, true);
  writeAscii(u8, 8, "WAVE");

  // ds64 chunk (28-byte payload)
  writeAscii(u8, 12, "ds64");
  dv.setUint32(16, 28, true);
  dv.setBigUint64(20, riffSize, true);
  dv.setBigUint64(28, dataSize, true);
  dv.setBigUint64(36, BigInt(numFrames), true);
  dv.setUint32(44, 0, true); // tableLength

  // fmt chunk
  writeAscii(u8, 48, "fmt ");
  dv.setUint32(52, fmtBodySize, true);
  writeFmtPayload(u8, dv, 56, { numChannels, sampleRate, bitDepth, extensible, channelMask });

  // data chunk header
  const dataOff = 56 + fmtBodySize;
  writeAscii(u8, dataOff, "data");
  dv.setUint32(dataOff + 4, 0xffffffff, true);
  return u8;
}

/**
 * Build a Sony Wave64 (W64) 64-bit header (8-byte aligned GUID chunks).
 */
export function buildW64Header({ numChannels = 2, sampleRate = 48000, bitDepth = 24, numFrames = 0, channelMask = null } = {}) {
  const isFloat = bitDepth === 32;
  const bytesPerSample = isFloat ? 4 : bitDepth === 16 ? 2 : 3;
  const extensible = numChannels > 2 || channelMask != null;
  const fmtBodySize = extensible ? 40 : 16; // both multiples of 8
  const fmtChunkSize = 24 + fmtBodySize;
  const headerSize = 40 + fmtChunkSize + 24; // RIFF(24)+WAVE(16) + fmt(24+body) + data(24)
  const dataSize = BigInt(numFrames) * BigInt(numChannels * bytesPerSample);
  const totalFileSize = BigInt(headerSize) + dataSize;

  const u8 = new Uint8Array(headerSize);
  const dv = new DataView(u8.buffer);
  u8.set(W64_RIFF, 0);
  dv.setBigUint64(16, totalFileSize, true);
  u8.set(W64_WAVE, 24);

  u8.set(W64_FMT, 40);
  dv.setBigUint64(56, BigInt(fmtChunkSize), true);
  writeFmtPayload(u8, dv, 64, { numChannels, sampleRate, bitDepth, extensible, channelMask });

  const dataOff = 40 + fmtChunkSize;
  u8.set(W64_DATA, dataOff);
  dv.setBigUint64(dataOff + 16, 24n + dataSize, true);
  return u8;
}

function encodeInterleavedPcmChunk(channelArrays, bitDepth) {
  const numChannels = channelArrays.length;
  const n = channelArrays[0] ? channelArrays[0].length : 0;
  const isFloat = bitDepth === 32;
  const bps = isFloat ? 4 : bitDepth === 16 ? 2 : 3;
  const out = new Uint8Array(n * numChannels * bps);
  const dv = new DataView(out.buffer);
  let off = 0;
  const maxInt = bitDepth === 16 ? 32767 : 8388607;
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = channelArrays[ch][i] || 0;
      if (isFloat) {
        dv.setFloat32(off, s, true);
        off += 4;
      } else {
        const clamped = Math.max(-1, Math.min(1, s));
        const iv = Math.round(clamped * maxInt);
        if (bitDepth === 16) {
          dv.setInt16(off, iv, true);
          off += 2;
        } else {
          out[off] = iv & 0xff;
          out[off + 1] = (iv >> 8) & 0xff;
          out[off + 2] = (iv >> 16) & 0xff;
          off += 3;
        }
      }
    }
  }
  return out;
}

/** O(chunkSize)-memory streaming RF64 WAV writer. */
export function createStreamingRf64Writer({ numChannels = 2, sampleRate = 48000, bitDepth = 24, channelMask = null } = {}) {
  let framesWritten = 0;
  return {
    format: "rf64",
    get framesWritten() { return framesWritten; },
    header() { return buildRf64Header({ numChannels, sampleRate, bitDepth, numFrames: framesWritten, channelMask }); },
    writeChunk(channelArrays) {
      const n = channelArrays[0] ? channelArrays[0].length : 0;
      framesWritten += n;
      return encodeInterleavedPcmChunk(channelArrays, bitDepth);
    },
    finalizeHeader() { return buildRf64Header({ numChannels, sampleRate, bitDepth, numFrames: framesWritten, channelMask }); }
  };
}

/** O(chunkSize)-memory streaming Sony Wave64 (W64) writer. */
export function createStreamingW64Writer({ numChannels = 2, sampleRate = 48000, bitDepth = 24, channelMask = null } = {}) {
  let framesWritten = 0;
  return {
    format: "w64",
    get framesWritten() { return framesWritten; },
    header() { return buildW64Header({ numChannels, sampleRate, bitDepth, numFrames: framesWritten, channelMask }); },
    writeChunk(channelArrays) {
      const n = channelArrays[0] ? channelArrays[0].length : 0;
      framesWritten += n;
      return encodeInterleavedPcmChunk(channelArrays, bitDepth);
    },
    finalizeHeader() { return buildW64Header({ numChannels, sampleRate, bitDepth, numFrames: framesWritten, channelMask }); }
  };
}

/**
 * Encode a 5.1 surround buffer (6 channels: L, R, C, LFE, Ls, Rs) with WAVE_FORMAT_EXTENSIBLE (0x3F).
 * Supports RF64 (default) or W64 container.
 */
export function encodeSurround51Wav(audioBuffer, bitDepth = 24, opts = {}) {
  const numChannels = audioBuffer.numberOfChannels;
  if (numChannels !== 6) throw new RangeError(`5.1 surround export requires 6 channels, got ${numChannels}.`);
  const format = opts.format === "w64" ? "w64" : "rf64";
  const writer = format === "w64"
    ? createStreamingW64Writer({ numChannels: 6, sampleRate: audioBuffer.sampleRate, bitDepth, channelMask: CHANNEL_MASK_5_1 })
    : createStreamingRf64Writer({ numChannels: 6, sampleRate: audioBuffer.sampleRate, bitDepth, channelMask: CHANNEL_MASK_5_1 });
  const chs = Array.from({ length: 6 }, (_, c) => audioBuffer.getChannelData(c));
  const payload = writer.writeChunk(chs);
  const hdr = writer.finalizeHeader();
  const out = new Uint8Array(hdr.byteLength + payload.byteLength);
  out.set(hdr, 0);
  out.set(payload, hdr.byteLength);
  return out.buffer;
}
