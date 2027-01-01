/**
 * AetherMix Pro v1.8 Milestone 2 (V18-2) — Album Mastering Sequencer
 *   - Track sequencing with configurable pre-gaps & equal-power cosine/sine crossfades
 *   - ITU-R BS.1770-4 loudness-balanced album compilation
 *   - Red Book CD 75-fps PQ / CUE sheet generator
 */

import { measureBufferLufs } from "./stem-batch-export.js";
import { resampleChannel } from "./resample.js";
import { crc32, buildStoreZip } from "./stem-batch-export.js";
import { parseStoreZip } from "./project-archive.js";


/** Format seconds into Red Book CD 75-fps MM:SS:FF timestamp. */
export function formatCueTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const totalFrames = Math.floor(s * 75 + 1e-6);
  const frames = totalFrames % 75;
  const totalSec = Math.floor(totalFrames / 75);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60);
  return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0") + ":" + String(frames).padStart(2, "0");
}

/** Generate a Red Book CUE sheet string from album metadata and track start markers. */
export function generateCueSheet(albumMeta = {}, trackEntries = []) {
  const lines = [];
  if (albumMeta.performer) lines.push('PERFORMER "' + String(albumMeta.performer).replace(/"/g, "'") + '"');
  lines.push('TITLE "' + String(albumMeta.title || "Untitled Album").replace(/"/g, "'") + '"');
  lines.push('FILE "' + String(albumMeta.filename || "album-master.wav").replace(/"/g, "'") + '" WAVE');

  for (let i = 0; i < trackEntries.length; i++) {
    const t = trackEntries[i];
    const num = String(i + 1).padStart(2, "0");
    lines.push("  TRACK " + num + " AUDIO");
    lines.push('    TITLE "' + String(t.title || ("Track " + num)).replace(/"/g, "'") + '"');
    if (t.performer) lines.push('    PERFORMER "' + String(t.performer).replace(/"/g, "'") + '"');
    if (t.isrc) lines.push("    ISRC " + String(t.isrc).trim());
    if (t.pregapSec > 0 && t.startSec >= t.pregapSec) {
      lines.push("    INDEX 00 " + formatCueTime(t.startSec - t.pregapSec));
    }
    lines.push("    INDEX 01 " + formatCueTime(t.startSec));
  }
  return lines.join("\n") + "\n";
}

/**
 * Compile an ordered list of tracks into a continuous loudness-balanced stereo album master
 * with pre-gaps, equal-power crossfades, and a matching Red Book CUE sheet.
 */
export function compileAlbumMaster(tracks = [], opts = {}) {
  if (!tracks.length) throw new Error("No tracks provided to album sequencer.");
  const sr = tracks[0].buffer.sampleRate || 48000;
  const targetLufs = Number(opts.targetLufs ?? -14.0);
  const balanceLoudness = opts.balanceLoudness !== false;

  // Step 1: Compute per-track loudness, balancing gain, and exact sample placement
  const placements = [];
  let cursor = 0;

  for (let i = 0; i < tracks.length; i++) {
    const tr = tracks[i];
    const buf = tr.buffer;
    const len = buf.length;
    const gapSamples = i === 0 ? 0 : Math.max(0, Math.round((Number(tr.gapSec) || 0) * sr));
    const maxXfade = i === 0 ? 0 : Math.min(len, placements[i - 1].len, Math.max(0, Math.round((Number(tr.crossfadeSec) || 0) * sr)));
    const xfadeSamples = gapSamples > 0 ? 0 : maxXfade;

    const startSample = i === 0 ? 0 : (cursor + gapSamples - xfadeSamples);
    const lufs = measureBufferLufs(buf);
    let gainDb = 0;
    if (balanceLoudness && Number.isFinite(lufs)) {
      gainDb = Math.max(-12, Math.min(12, targetLufs - lufs));
    }
    const gainLin = Math.pow(10, gainDb / 20);

    placements.push({
      index: i,
      title: tr.title || ("Track " + (i + 1)),
      performer: tr.performer || opts.performer || "",
      isrc: tr.isrc || "",
      buffer: buf,
      len,
      startSample,
      gapSamples,
      xfadeSamples,
      measuredLufs: lufs,
      appliedGainDb: gainDb,
      gainLin,
    });
    cursor = startSample + len;
  }

  const totalSamples = cursor;
  const outL = new Float32Array(totalSamples);
  const outR = new Float32Array(totalSamples);

  // Step 2: Render with equal-power cosine/sine crossfade curves
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const srcL = p.buffer.getChannelData(0);
    const srcR = p.buffer.numberOfChannels > 1 ? p.buffer.getChannelData(1) : srcL;
    const g = p.gainLin;
    const xfIn = p.xfadeSamples;
    const xfOut = (i + 1 < placements.length) ? placements[i + 1].xfadeSamples : 0;

    for (let n = 0; n < p.len; n++) {
      let w = 1.0;
      if (xfIn > 0 && n < xfIn) {
        w *= Math.sin((0.5 * Math.PI * n) / xfIn); // equal-power fade-in
      }
      if (xfOut > 0 && n >= p.len - xfOut) {
        const u = (n - (p.len - xfOut)) / xfOut;
        w *= Math.cos(0.5 * Math.PI * u); // equal-power fade-out
      }
      const dst = p.startSample + n;
      outL[dst] += srcL[n] * g * w;
      outR[dst] += srcR[n] * g * w;
    }
  }

  const trackStarts = placements.map((p) => ({
    title: p.title,
    performer: p.performer,
    isrc: p.isrc,
    startSec: p.startSample / sr,
    pregapSec: p.gapSamples / sr,
  }));

  const cueSheet = generateCueSheet(
    { title: opts.albumTitle || "AetherMix Album", performer: opts.performer || "", filename: opts.filename || "album-master.wav" },
    trackStarts
  );

  const report = placements.map((p) => ({
    index: p.index + 1,
    title: p.title,
    startSec: Number((p.startSample / sr).toFixed(3)),
    durationSec: Number((p.len / sr).toFixed(3)),
    measuredLufs: Number.isFinite(p.measuredLufs) ? Number(p.measuredLufs.toFixed(2)) : null,
    appliedGainDb: Number(p.appliedGainDb.toFixed(2)),
  }));

  return {
    channels: [outL, outR],
    sampleRate: sr,
    totalSamples,
    totalDurationSec: totalSamples / sr,
    trackStarts,
    cueSheet,
    report,
  };
}

const CDDA_SR = 44100;
const CDDA_SAMPLES_PER_SECTOR = 588;   // 44100 / 75
const CDDA_BYTES_PER_SECTOR = 2352;    // 588 stereo 16-bit samples
const CDDA_LEADIN_FRAMES = 150;        // Standard 00:02:00 Red Book pre-gap

function asciiField(str, len, padChar = " ", alignRight = false) {
  const clean = String(str ?? "").replace(/[^\x20-\x7e]/g, " ");
  if (clean.length >= len) return clean.slice(0, len);
  const pad = padChar.repeat(len - clean.length);
  return alignRight ? (pad + clean) : (clean + pad);
}

function framesToMmSsFf(totalFrames) {
  const f = Math.max(0, Math.round(totalFrames));
  const ff = f % 75;
  const totalSec = Math.floor(f / 75);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60);
  return {
    mm: String(mm).padStart(2, "0"),
    ss: String(ss).padStart(2, "0"),
    ff: String(ff).padStart(2, "0"),
  };
}

/**
 * Resample stereo album master channels to 44.1 kHz Red Book CDDA 16-bit signed LE PCM,
 * padded to an exact multiple of 2352 bytes (588 frames = 1 CDDA sector).
 */
function encodeRedBookImageDat(channels, sampleRate) {
  const srcL = channels[0];
  const srcR = channels[1] || srcL;
  const l44 = sampleRate === CDDA_SR ? srcL : resampleChannel(srcL, sampleRate, CDDA_SR);
  const r44 = sampleRate === CDDA_SR ? srcR : resampleChannel(srcR, sampleRate, CDDA_SR);
  const rawLen = Math.min(l44.length, r44.length);
  const totalSectors = Math.max(1, Math.ceil(rawLen / CDDA_SAMPLES_PER_SECTOR));
  const paddedSamples = totalSectors * CDDA_SAMPLES_PER_SECTOR;
  const imageDatBytes = new Uint8Array(totalSectors * CDDA_BYTES_PER_SECTOR);
  const dv = new DataView(imageDatBytes.buffer);

  // Deterministic LCG for TPDF dither at +/- 1 LSB (1/32768)
  let seed = 0x13579bdf;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < paddedSamples; i++) {
    const sL = i < rawLen ? l44[i] : 0;
    const sR = i < rawLen ? r44[i] : 0;
    const dL = (nextRand() - nextRand()) / 32768;
    const dR = (nextRand() - nextRand()) / 32768;
    const qL = Math.max(-32768, Math.min(32767, Math.round((sL + dL) * 32767)));
    const qR = Math.max(-32768, Math.min(32767, Math.round((sR + dR) * 32767)));
    dv.setInt16(i * 4, qL, true);
    dv.setInt16(i * 4 + 2, qR, true);
  }
  return { imageDatBytes, totalSectors, totalFrames: paddedSamples };
}

function buildDdpPqRecord({ trk, idx, frames, isrc = "", upc = "", txt = "" }) {
  const { mm, ss, ff } = framesToMmSsFf(frames);
  const rec =
    "VVVM" +                                // 0..3   SPV
    asciiField(trk, 2) +                    // 4..5   TRK ("  ", "01".."99", "AA")
    asciiField(idx, 2) +                    // 6..7   IDX ("  ", "00", "01")
    "  " +                                  // 8..9   HRS
    mm + ss + ff +                          // 10..15 MIN, SEC, FRM
    "00" +                                  // 16..17 CB1 (2ch audio, no pre-emphasis)
    "00" +                                  // 18..19 CB2
    asciiField(isrc, 12) +                  // 20..31 ISRC
    asciiField(upc, 13) +                   // 32..44 UPC/EAN
    asciiField(txt, 19);                    // 45..63 TXT
  return rec;
}

function buildDdpMsRecord({ mpv = "VVVM", dst, dsp, dsl, dss = "00000000", dsi, cdmode = "  ", pre1 = "    ", pre2 = "    ", pst = "    ", med = " ", trk = "  ", idx = "  " }) {
  const rec =
    asciiField(mpv, 4) +                    // 0..3   MPV
    asciiField(dst, 2) +                    // 4..5   DST ("D0" main, "S0" subcode)
    asciiField(dsp, 8, "0", true) +         // 6..13  DSP (start pointer)
    asciiField(dsl, 8, "0", true) +         // 14..21 DSL (data stream length)
    asciiField(dss, 8, "0", true) +         // 22..29 DSS (data stream start)
    "        " +                            // 30..37 SUB
    asciiField(cdmode, 2) +                 // 38..39 CDMODE ("DA" audio)
    "  " +                                  // 40..41 SCRM
    asciiField(pre1, 4) +                   // 42..45 PRE1
    asciiField(pre2, 4) +                   // 46..49 PRE2
    asciiField(pst, 4) +                    // 50..53 PST
    asciiField(med, 1) +                    // 54     MED
    asciiField(trk, 2) +                    // 55..56 TRK
    asciiField(idx, 2) +                    // 57..58 IDX
    "            " +                        // 59..70 ISRC
    asciiField(String(dsi.length), 3, "0", true) + // 71..73 SIZE
    asciiField(dsi, 17) +                   // 74..90 DSI (filename)
    "                                     "; // 91..127 NEW/PAD (37 spaces -> total 128)
  return rec;
}

/**
 * Build a Red Book DDP 2.00 image set (DDPID, DDPMS, DDPPQ, IMAGE.DAT, CHECKSUM.TXT)
 * from the output of compileAlbumMaster().
 */
export function buildDdpImageSet(albumResult, meta = {}) {
  if (!albumResult || !albumResult.channels || !albumResult.trackStarts) {
    throw new Error("Invalid album compilation result for DDP export.");
  }
  const enc = new TextEncoder();
  const upc = String(meta.upc || "").replace(/[^0-9]/g, "").slice(0, 13);
  const title = meta.title || "AetherMix Album";

  const { imageDatBytes, totalSectors, totalFrames } = encodeRedBookImageDat(
    albumResult.channels,
    albumResult.sampleRate || 48000
  );

  // 1. DDPID (exact 128 bytes)
  const ddpIdStr =
    "DDP 2.00" +                            // 0..7   DDPID
    asciiField(upc, 13) +                   // 8..20  UPC
    asciiField("", 8) +                     // 21..28 MSS
    asciiField("", 9) +                     // 29..37 MSLOFF
    asciiField("", 8) +                     // 38..45 MED
    " " +                                   // 46     MID
    " " +                                   // 47     BK
    "CD" +                                  // 48..49 TYPE
    asciiField(title + " / AetherMix Pro", 78); // 50..127 TXT
  const ddpIdBytes = enc.encode(ddpIdStr);

  // 2. DDPPQ (N * 64-byte ASCII records)
  const pqRecords = [];
  // Lead-in
  pqRecords.push(buildDdpPqRecord({ trk: "  ", idx: "  ", frames: 0, upc, txt: "LEAD-IN" }));
  const starts = albumResult.trackStarts;
  for (let i = 0; i < starts.length; i++) {
    const t = starts[i];
    const trkNum = String(i + 1).padStart(2, "0");
    const startFrames = Math.round((Number(t.startSec) || 0) * 75) + CDDA_LEADIN_FRAMES;
    if (i === 0) {
      pqRecords.push(buildDdpPqRecord({ trk: trkNum, idx: "00", frames: 0, isrc: t.isrc || "", txt: t.title || "" }));
    } else if ((Number(t.pregapSec) || 0) > 0) {
      const pregapFrames = Math.max(1, Math.round(t.pregapSec * 75));
      const idx00 = Math.max(CDDA_LEADIN_FRAMES, startFrames - pregapFrames);
      pqRecords.push(buildDdpPqRecord({ trk: trkNum, idx: "00", frames: idx00, isrc: t.isrc || "", txt: t.title || "" }));
    }
    pqRecords.push(buildDdpPqRecord({ trk: trkNum, idx: "01", frames: startFrames, isrc: t.isrc || "", txt: t.title || "" }));
  }
  // Lead-out
  const leadOutFrames = totalSectors + CDDA_LEADIN_FRAMES;
  pqRecords.push(buildDdpPqRecord({ trk: "AA", idx: "01", frames: leadOutFrames, txt: "LEAD-OUT" }));
  const ddpPqBytes = enc.encode(pqRecords.join(""));

  // 3. DDPMS (2 * 128-byte ASCII records: IMAGE.DAT + DDPPQ)
  const msRecords = [
    buildDdpMsRecord({
      dst: "D0",
      dsp: "0",
      dsl: String(totalSectors),
      dss: "0",
      dsi: "IMAGE.DAT",
      cdmode: "DA",
      pre1: "0150",
      pre2: "0000",
      pst: "0000",
      med: "0",
    }),
    buildDdpMsRecord({
      dst: "S0",
      dsp: "0",
      dsl: String(ddpPqBytes.length),
      dss: "0",
      dsi: "DDPPQ",
      cdmode: "PQ",
    }),
  ];
  const ddpMsBytes = enc.encode(msRecords.join(""));

  // 4. CHECKSUM.TXT (CRC-32 manifest)
  const hexCrc = (b) => crc32(b).toString(16).toUpperCase().padStart(8, "0");
  const checksumText = [
    "DDPID     " + hexCrc(ddpIdBytes) + " " + ddpIdBytes.length,
    "DDPMS     " + hexCrc(ddpMsBytes) + " " + ddpMsBytes.length,
    "DDPPQ     " + hexCrc(ddpPqBytes) + " " + ddpPqBytes.length,
    "IMAGE.DAT " + hexCrc(imageDatBytes) + " " + imageDatBytes.length,
  ].join("\n") + "\n";
  const checksumBytes = enc.encode(checksumText);

  const files = new Map([
    ["DDPID", ddpIdBytes],
    ["DDPMS", ddpMsBytes],
    ["DDPPQ", ddpPqBytes],
    ["IMAGE.DAT", imageDatBytes],
    ["CHECKSUM.TXT", checksumBytes],
  ]);

  const zipBytes = buildStoreZip([
    { name: "DDPID", data: ddpIdBytes },
    { name: "DDPMS", data: ddpMsBytes },
    { name: "DDPPQ", data: ddpPqBytes },
    { name: "IMAGE.DAT", data: imageDatBytes },
    { name: "CHECKSUM.TXT", data: checksumBytes },
  ]);

  return {
    files,
    zipBytes,
    totalSectors,
    totalFrames,
    sampleRate: CDDA_SR,
    pqRecordCount: pqRecords.length,
    ddpIdBytes,
    ddpMsBytes,
    ddpPqBytes,
    imageDatBytes,
  };
}

/**
 * Parse and validate a DDP 2.00 image set from either a Map<filename, Uint8Array> or a store-mode ZIP.
 */
export function parseDdpImageSet(input) {
  const files = input instanceof Map ? input : parseStoreZip(input);
  const dec = new TextDecoder();
  const ddpId = files.get("DDPID");
  const ddpMs = files.get("DDPMS");
  const ddpPq = files.get("DDPPQ");
  const imageDat = files.get("IMAGE.DAT");

  if (!ddpId || !ddpMs || !ddpPq || !imageDat) {
    throw new Error("Incomplete DDP image set (requires DDPID, DDPMS, DDPPQ, IMAGE.DAT).");
  }
  if (ddpId.length !== 128) throw new Error("Invalid DDPID length: " + ddpId.length);
  const idStr = dec.decode(ddpId);
  const ddpVersion = idStr.slice(0, 8);
  if (ddpVersion !== "DDP 2.00") throw new Error("Unsupported DDP version: " + ddpVersion);
  const upc = idStr.slice(8, 21).trim();

  if (ddpMs.length === 0 || ddpMs.length % 128 !== 0) throw new Error("Invalid DDPMS length.");
  if (imageDat.length === 0 || imageDat.length % CDDA_BYTES_PER_SECTOR !== 0) {
    throw new Error("IMAGE.DAT length must be a multiple of 2352-byte CDDA sectors.");
  }
  const actualSectors = imageDat.length / CDDA_BYTES_PER_SECTOR;

  let msImageSectors = 0;
  let hasPqStream = false;
  for (let off = 0; off < ddpMs.length; off += 128) {
    const rec = dec.decode(ddpMs.subarray(off, off + 128));
    const dsi = rec.slice(74, 91).trim();
    const dsl = Number(rec.slice(14, 22).trim());
    if (dsi === "IMAGE.DAT") msImageSectors = dsl;
    if (dsi === "DDPPQ") hasPqStream = true;
  }
  if (msImageSectors !== actualSectors) {
    throw new Error("DDPMS sector count (" + msImageSectors + ") does not match IMAGE.DAT sectors (" + actualSectors + ").");
  }
  if (!hasPqStream) throw new Error("DDPMS missing DDPPQ stream entry.");

  if (ddpPq.length === 0 || ddpPq.length % 64 !== 0) throw new Error("Invalid DDPPQ record length.");
  const trackMap = new Map();
  let leadOutFrames = 0;
  for (let off = 0; off < ddpPq.length; off += 64) {
    const rec = dec.decode(ddpPq.subarray(off, off + 64));
    const trk = rec.slice(4, 6).trim();
    const idx = rec.slice(6, 8).trim();
    const mm = Number(rec.slice(10, 12));
    const ss = Number(rec.slice(12, 14));
    const ff = Number(rec.slice(14, 16));
    const frames = (mm * 60 + ss) * 75 + ff;
    const isrc = rec.slice(20, 32).trim();
    if (trk === "AA") {
      leadOutFrames = frames;
    } else if (/^\d{2}$/.test(trk)) {
      const num = Number(trk);
      const entry = trackMap.get(num) || { trackNumber: num, index00Frames: null, index01Frames: null, isrc: "" };
      if (idx === "00") entry.index00Frames = frames;
      if (idx === "01") entry.index01Frames = frames;
      if (isrc) entry.isrc = isrc;
      trackMap.set(num, entry);
    }
  }

  return {
    ddpVersion,
    upc,
    imageSectors: actualSectors,
    tracks: [...trackMap.values()].sort((a, b) => a.trackNumber - b.trackNumber),
    leadOutFrames,
  };
}
