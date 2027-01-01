/**
 * AetherMix Pro v2.3 Milestone 3 (V23-3) — Multi-Platform Batch Master Renderer
 * (Spotify -14, Apple Music -16, Club -8.5, EBU R128 -23) with exact BS.1770
 * loudness normalization and 4x true-peak ceiling enforcement per platform.
 */

import { measureBufferLufs, buildStoreZip } from "./stem-batch-export.js";
import { encodeWavArrayBuffer } from "./exporter.js";
import { measureTruePeak4xDb, StemBusLimiterKernel } from "./dsp/stem-bus-limiter-v22.js";
import { exportStreamingFlacBytes } from "./delivery-verifier.js";

export const PLATFORM_TARGETS = Object.freeze({
  spotify: { id: "spotify", name: "Spotify", targetLufs: -14.0, ceilingDbTp: -1.0 },
  apple:   { id: "apple",   name: "Apple Music", targetLufs: -16.0, ceilingDbTp: -1.0 },
  club:    { id: "club",    name: "Club / DJ", targetLufs: -8.5, ceilingDbTp: -0.5 },
  ebu:     { id: "ebu",     name: "Broadcast EBU R128", targetLufs: -23.0, ceilingDbTp: -1.0 },
});

function cloneChannels(buf) {
  const n = buf.length;
  const L = new Float32Array(buf.getChannelData(0));
  const R = new Float32Array(buf.numberOfChannels >= 2 ? buf.getChannelData(1) : L);
  return { L, R, n, sr: buf.sampleRate || 48000 };
}

function makeBufView(L, R, sr) {
  return { sampleRate: sr, length: L.length, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) };
}

/**
 * Render one platform-normalized master buffer + encoded bytes (WAV 24-bit BWF or FLAC 24-bit).
 */
export function renderPlatformMaster(audioBuffer, target, opts = {}) {
  const { L, R, n, sr } = cloneChannels(audioBuffer);
  const view = makeBufView(L, R, sr);

  // Up to 2 closed-loop gain + 4x true-peak limiter passes to lock both LUFS and ceiling
  for (let pass = 0; pass < 2; pass++) {
    const curLufs = measureBufferLufs(view);
    if (!Number.isFinite(curLufs) || curLufs <= -69) break;
    const gainDb = Math.max(-24, Math.min(24, target.targetLufs - curLufs));
    const lin = Math.pow(10, gainDb / 20);
    for (let i = 0; i < n; i++) { L[i] *= lin; R[i] *= lin; }

    // Enforce 4x true-peak ceiling cleanly
    const lim = new StemBusLimiterKernel(sr, { ceilingDb: target.ceilingDbTp, driveDb: 0, releaseMs: 65, bypass: false });
    for (let i = 0; i < n; i += 128) {
      const len = Math.min(128, n - i);
      lim.process([L.subarray(i, i + len), R.subarray(i, i + len)], len);
    }
  }

  // Final 4x inter-sample true-peak guard so sharp transients never exceed ceilingDbTp
  let rawTp = Math.max(measureTruePeak4xDb(L), measureTruePeak4xDb(R));
  if (rawTp > target.ceilingDbTp) {
    const trimLin = Math.pow(10, (target.ceilingDbTp - rawTp - 0.02) / 20);
    for (let i = 0; i < n; i++) { L[i] *= trimLin; R[i] *= trimLin; }
    rawTp = Math.max(measureTruePeak4xDb(L), measureTruePeak4xDb(R));
  }
  const integratedLufs = Number(measureBufferLufs(view).toFixed(2));
  const truePeakDbTp = Number(rawTp.toFixed(2));
  const format = opts.format === "flac" ? "flac" : "wav";
  const bitDepth = opts.bitDepth === 16 ? 16 : 24;

  let bytes;
  let ext;
  if (format === "flac") {
    bytes = exportStreamingFlacBytes(view, bitDepth, { blockSize: 4096 }).flacBytes;
    ext = "flac";
  } else {
    bytes = new Uint8Array(encodeWavArrayBuffer(view, bitDepth, {
      dither: bitDepth === 16 ? "tpdf" : "none",
      includeBwf: true,
      description: `AetherMix Master - ${target.name} (${target.targetLufs} LUFS)`,
    }));
    ext = "wav";
  }

  return {
    id: target.id,
    name: target.name,
    filename: `master_${target.id}_${Math.abs(target.targetLufs)}lufs.${ext}`,
    targetLufs: target.targetLufs,
    ceilingDbTp: target.ceilingDbTp,
    integratedLufs,
    truePeakDbTp,
    ceilingPassed: truePeakDbTp <= target.ceilingDbTp + 0.15,
    format,
    bitDepth,
    bytes,
  };
}

/**
 * Render all selected platform masters into a single PKZIP with JSON manifest.
 */
export function renderMultiPlatformBatchZip(audioBuffer, opts = {}) {
  const signal = opts.signal || null;
  const targets = Array.isArray(opts.platforms) && opts.platforms.length
    ? opts.platforms.map((p) => (typeof p === "string" ? PLATFORM_TARGETS[p] : p)).filter(Boolean)
    : Object.values(PLATFORM_TARGETS);

  const results = [];
  const entries = [];

  for (let i = 0; i < targets.length; i++) {
    if (signal?.aborted) throw new Error("Batch master render cancelled.");
    const t = targets[i];
    const r = renderPlatformMaster(audioBuffer, t, opts);
    results.push(r);
    entries.push({ name: r.filename, data: r.bytes });
    if (typeof opts.onProgress === "function") opts.onProgress(i + 1, targets.length, t.id);
  }

  const manifest = {
    generator: "AetherMix Pro v2.3",
    createdAt: new Date().toISOString(),
    sampleRate: audioBuffer.sampleRate || 48000,
    platforms: results.map((r) => ({
      id: r.id,
      name: r.name,
      filename: r.filename,
      targetLufs: r.targetLufs,
      integratedLufs: r.integratedLufs,
      ceilingDbTp: r.ceilingDbTp,
      truePeakDbTp: r.truePeakDbTp,
      ceilingPassed: r.ceilingPassed,
      bytes: r.bytes.byteLength,
    })),
  };
  entries.push({ name: "manifest.json", data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
  const zipBytes = buildStoreZip(entries);
  return { zipBytes, results, manifest };
}
