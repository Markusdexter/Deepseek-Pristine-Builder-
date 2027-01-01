/**
 * AetherMix Pro — Minimal Opus Containers (v1.3 platform)
 *
 * Pure-JS muxers that wrap raw Opus packets (as produced by the WebCodecs AudioEncoder) into:
 *   - WebM (Matroska subset): EBML header, Segment, Info, Tracks (A_OPUS, CodecPrivate = OpusHead,
 *     CodecDelay, SeekPreRoll), one or more Clusters of SimpleBlocks.
 *   - Ogg Opus (RFC 7845): OpusHead page, OpusTags page, audio pages with 48 kHz granule positions
 *     and the Ogg CRC-32.
 *
 * DOM-free: usable in Node tests and browsers.
 */

/* ========================================================================== *
 * Opus packet helpers
 * ========================================================================== */

const OPUS_FRAME_MS = [10, 20, 40, 60, 10, 20, 40, 60, 10, 20, 40, 60, 10, 20, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20];

/**
 * Number of 48 kHz samples contained in an Opus packet (RFC 6716 TOC byte).
 * @param {Uint8Array} packet
 * @returns {number}
 */
export function opusPacketSamples(packet) {
  if (!packet || packet.length < 1) return 0;
  const toc = packet[0];
  const frameMs = OPUS_FRAME_MS[toc >> 3];
  const code = toc & 0x03;
  let frames = 1;
  if (code === 1 || code === 2) frames = 2;
  else if (code === 3) frames = packet.length > 1 ? packet[1] & 0x3f : 1;
  return Math.round(frameMs * 48 * frames);
}

/**
 * Build an OpusHead identification header (RFC 7845 section 5.1).
 * @param {{ channels?: number, preSkip?: number, inputSampleRate?: number, outputGain?: number }} [opts]
 * @returns {Uint8Array}
 */
export function buildOpusHead({ channels = 2, preSkip = 312, inputSampleRate = 48000, outputGain = 0 } = {}) {
  const head = new Uint8Array(19);
  const v = new DataView(head.buffer);
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // "OpusHead"
  head[8] = 1;
  head[9] = channels;
  v.setUint16(10, preSkip, true);
  v.setUint32(12, inputSampleRate, true);
  v.setInt16(16, outputGain, true);
  head[18] = 0; // channel mapping family 0
  return head;
}

/**
 * Build an OpusTags comment header (RFC 7845 section 5.2).
 * @param {string} [vendor]
 * @param {Array<[string, string]>} [comments]
 */
export function buildOpusTags(vendor = "AetherMix Pro", comments = []) {
  const enc = new TextEncoder();
  const vendorBytes = enc.encode(vendor);
  const commentBytes = comments.map(([k, val]) => enc.encode(k + "=" + val));
  let size = 8 + 4 + vendorBytes.length + 4;
  for (const c of commentBytes) size += 4 + c.length;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0); // "OpusTags"
  let off = 8;
  v.setUint32(off, vendorBytes.length, true); off += 4;
  out.set(vendorBytes, off); off += vendorBytes.length;
  v.setUint32(off, commentBytes.length, true); off += 4;
  for (const c of commentBytes) {
    v.setUint32(off, c.length, true); off += 4;
    out.set(c, off); off += c.length;
  }
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/* ========================================================================== *
 * WebM
 * ========================================================================== */

function ebmlId(id) {
  const bytes = [];
  let x = id;
  while (x > 0) { bytes.unshift(x & 0xff); x = Math.floor(x / 256); }
  return new Uint8Array(bytes);
}

/** Encode a size as an EBML variable-length integer (minimal length). */
export function ebmlSize(size) {
  for (let len = 1; len <= 8; len++) {
    const max = Math.pow(2, 7 * len) - 1;
    if (size < max) {
      const out = new Uint8Array(len);
      let x = size;
      for (let i = len - 1; i >= 0; i--) { out[i] = x & 0xff; x = Math.floor(x / 256); }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  throw new Error("EBML size too large");
}

function ebmlElement(id, payload) {
  return concatBytes([ebmlId(id), ebmlSize(payload.length), payload]);
}

function ebmlUint(id, value) {
  const bytes = [];
  let x = value;
  do { bytes.unshift(x & 0xff); x = Math.floor(x / 256); } while (x > 0);
  return ebmlElement(id, new Uint8Array(bytes));
}

function ebmlString(id, str) {
  return ebmlElement(id, new TextEncoder().encode(str));
}

function ebmlFloat64(id, value) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, value, false);
  return ebmlElement(id, b);
}

const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  CodecDelay: 0x56aa,
  SeekPreRoll: 0x56bb,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3
};

/**
 * Mux raw Opus packets into a WebM (audio-only) file.
 * @param {Array<{ data: Uint8Array, timestampUs: number, durationUs?: number }>} packets timestamps relative to stream start
 * @param {{ channels?: number, sampleRate?: number, preSkip?: number, description?: Uint8Array | null, durationMs?: number }} [opts]
 * @returns {Uint8Array}
 */
export function muxWebMOpus(packets, opts = {}) {
  const channels = opts.channels || 2;
  const sampleRate = opts.sampleRate || 48000;
  const codecPrivate = opts.description && opts.description.length >= 19 ? new Uint8Array(opts.description) : buildOpusHead({ channels, preSkip: opts.preSkip ?? 312, inputSampleRate: sampleRate });
  const preSkip = new DataView(codecPrivate.buffer, codecPrivate.byteOffset, codecPrivate.byteLength).getUint16(10, true);

  const header = ebmlElement(ID.EBML, concatBytes([
    ebmlUint(ID.EBMLVersion, 1),
    ebmlUint(ID.EBMLReadVersion, 1),
    ebmlUint(ID.EBMLMaxIDLength, 4),
    ebmlUint(ID.EBMLMaxSizeLength, 8),
    ebmlString(ID.DocType, "webm"),
    ebmlUint(ID.DocTypeVersion, 4),
    ebmlUint(ID.DocTypeReadVersion, 2)
  ]));

  let durationMs = opts.durationMs;
  if (!Number.isFinite(durationMs)) {
    const last = packets[packets.length - 1];
    durationMs = last ? last.timestampUs / 1000 + (last.durationUs ? last.durationUs / 1000 : (opusPacketSamples(last.data) / 48)) : 0;
  }

  const info = ebmlElement(ID.Info, concatBytes([
    ebmlUint(ID.TimecodeScale, 1000000), // 1 ms ticks
    ebmlString(ID.MuxingApp, "AetherMix Pro"),
    ebmlString(ID.WritingApp, "AetherMix Pro v1.3"),
    ebmlFloat64(ID.Duration, durationMs)
  ]));

  const trackEntry = ebmlElement(ID.TrackEntry, concatBytes([
    ebmlUint(ID.TrackNumber, 1),
    ebmlUint(ID.TrackUID, 1),
    ebmlUint(ID.TrackType, 2),
    ebmlUint(ID.FlagLacing, 0),
    ebmlString(ID.CodecID, "A_OPUS"),
    ebmlElement(ID.CodecPrivate, codecPrivate),
    ebmlUint(ID.CodecDelay, Math.round((preSkip / 48000) * 1e9)),
    ebmlUint(ID.SeekPreRoll, 80000000),
    ebmlElement(ID.Audio, concatBytes([
      ebmlFloat64(ID.SamplingFrequency, 48000),
      ebmlUint(ID.Channels, channels)
    ]))
  ]));
  const tracks = ebmlElement(ID.Tracks, trackEntry);

  // Clusters: start a new cluster when the relative timecode would exceed int16 range (~30 s).
  const clusters = [];
  let clusterStartMs = 0;
  let blocks = [];
  const flush = () => {
    if (!blocks.length) return;
    clusters.push(ebmlElement(ID.Cluster, concatBytes([ebmlUint(ID.Timecode, clusterStartMs), ...blocks])));
    blocks = [];
  };
  packets.forEach((p, idx) => {
    const tMs = Math.round(p.timestampUs / 1000);
    if (blocks.length === 0) clusterStartMs = tMs;
    if (tMs - clusterStartMs > 30000) {
      flush();
      clusterStartMs = tMs;
    }
    const rel = tMs - clusterStartMs;
    const block = new Uint8Array(4 + p.data.length);
    block[0] = 0x81; // track 1, VINT
    block[1] = (rel >> 8) & 0xff;
    block[2] = rel & 0xff;
    block[3] = idx === 0 ? 0x80 : 0x80; // keyframe
    block.set(p.data, 4);
    blocks.push(ebmlElement(ID.SimpleBlock, block));
  });
  flush();

  const segmentBody = concatBytes([info, tracks, ...clusters]);
  const segment = concatBytes([ebmlId(ID.Segment), ebmlSize(segmentBody.length), segmentBody]);
  return concatBytes([header, segment]);
}

/* ========================================================================== *
 * Ogg
 * ========================================================================== */

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    table[i] = r >>> 0;
  }
  return table;
})();

/** Ogg CRC-32 (direct, polynomial 0x04c11db7, zero init, no reflection). */
export function oggCrc32(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) & 0xff) ^ bytes[i]]) >>> 0;
  }
  return crc >>> 0;
}

/**
 * Build one Ogg page carrying whole packets (no packet spans pages).
 * @param {{ headerType: number, granule: number, serial: number, sequence: number, packets: Uint8Array[] }} args
 */
function oggPage({ headerType, granule, serial, sequence, packets }) {
  const segments = [];
  for (const pkt of packets) {
    let remaining = pkt.length;
    while (remaining >= 255) { segments.push(255); remaining -= 255; }
    segments.push(remaining); // final lacing value < 255 terminates the packet
  }
  if (segments.length > 255) throw new Error("Too many Ogg segments for one page.");
  const data = concatBytes(packets);
  const page = new Uint8Array(27 + segments.length + data.length);
  const v = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  page[4] = 0;
  page[5] = headerType;
  const g = BigInt(granule < 0 ? -1 : granule);
  v.setUint32(6, Number(g & 0xffffffffn), true);
  v.setUint32(10, Number((g >> 32n) & 0xffffffffn), true);
  v.setUint32(14, serial >>> 0, true);
  v.setUint32(18, sequence >>> 0, true);
  v.setUint32(22, 0, true);
  page[26] = segments.length;
  page.set(segments, 27);
  page.set(data, 27 + segments.length);
  v.setUint32(22, oggCrc32(page), true);
  return page;
}

/**
 * Mux raw Opus packets into an Ogg Opus stream.
 * Packets larger than 255*255 bytes are not supported (Opus packets are far smaller).
 * @param {Array<{ data: Uint8Array }>} packets
 * @param {{ channels?: number, inputSampleRate?: number, preSkip?: number, serial?: number, description?: Uint8Array | null, endTrimSamples?: number }} [opts]
 */
export function muxOggOpus(packets, opts = {}) {
  const channels = opts.channels || 2;
  const serial = Number.isFinite(opts.serial) ? opts.serial : 0x41455448; // "AETH"
  const head = opts.description && opts.description.length >= 19
    ? new Uint8Array(opts.description)
    : buildOpusHead({ channels, preSkip: opts.preSkip ?? 312, inputSampleRate: opts.inputSampleRate || 48000 });
  const preSkip = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(10, true);
  const tags = buildOpusTags(opts.vendor || "AetherMix Pro", [["ENCODER", "AetherMix Pro WebCodecs"]]);

  const pages = [];
  let seq = 0;
  pages.push(oggPage({ headerType: 0x02, granule: 0, serial, sequence: seq++, packets: [head] }));
  pages.push(oggPage({ headerType: 0x00, granule: 0, serial, sequence: seq++, packets: [tags] }));

  // Group packets into pages (max 255 segments per page, packets never span pages here).
  let granule = preSkip;
  let pending = [];
  let pendingSegments = 0;
  const flushPage = (last) => {
    if (!pending.length && !last) return;
    pages.push(oggPage({ headerType: last ? 0x04 : 0x00, granule, serial, sequence: seq++, packets: pending }));
    pending = [];
    pendingSegments = 0;
  };
  for (const p of packets) {
    const segs = Math.floor(p.data.length / 255) + 1;
    if (pendingSegments + segs > 255) flushPage(false);
    pending.push(p.data);
    pendingSegments += segs;
    granule += opusPacketSamples(p.data);
  }
  const endGranule = granule - (opts.endTrimSamples || 0);
  granule = Math.max(preSkip, endGranule);
  if (pending.length || packets.length === 0) flushPage(true);
  else {
    // Mark the final page as EOS.
    const lastPage = pages[pages.length - 1];
    lastPage[5] |= 0x04;
    const v = new DataView(lastPage.buffer, lastPage.byteOffset, lastPage.byteLength);
    v.setUint32(22, 0, true);
    v.setUint32(22, oggCrc32(lastPage), true);
  }
  return concatBytes(pages);
}
