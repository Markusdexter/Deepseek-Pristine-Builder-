/**
 * AetherMix Pro v1.8 Milestone 2 (V18-2) — Album Mastering Sequencer
 *   - Track sequencing with configurable pre-gaps & equal-power cosine/sine crossfades
 *   - ITU-R BS.1770-4 loudness-balanced album compilation
 *   - Red Book CD 75-fps PQ / CUE sheet generator
 */

import { measureBufferLufs } from "./stem-batch-export.js";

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
