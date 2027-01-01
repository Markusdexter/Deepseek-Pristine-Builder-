/**
 * AetherMix Pro — Impulse Response Library & Custom IR Handling (v1.3 platform)
 *
 *  - Procedural stereo IRs: Plate, Room, Hall (deterministic, sample-rate aware)
 *  - IR preparation: DC removal, trim of leading silence, length cap, peak normalisation,
 *    sample-rate conversion to the context rate
 *  - Registry mapping live ConvolutionReverb instances to their custom/procedural IR so the
 *    choice survives getState()/setState() (sessions, undo, offline renders) without changing
 *    the serialized format of reverbs that use the built-in algorithmic IR.
 *
 * IR data is stored in state as base64-encoded Float32 PCM so it round-trips through JSON
 * session export as well as IndexedDB structured cloning.
 */

import { resampleChannel } from "./resample.js";

export const MAX_IR_SECONDS = 12;

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

export const PROCEDURAL_IRS = {
  plate: { label: "Plate", seconds: 2.4, predelayMs: 0, buildUpMs: 4, dampingHz: 11000, early: 0.15, modDepth: 0.0, seed: 0x1a2b3c4d },
  room: { label: "Room", seconds: 0.9, predelayMs: 3, buildUpMs: 12, dampingHz: 6000, early: 0.8, modDepth: 0.0, seed: 0x2b3c4d5e },
  hall: { label: "Hall", seconds: 4.2, predelayMs: 18, buildUpMs: 60, dampingHz: 7500, early: 0.45, modDepth: 0.0, seed: 0x3c4d5e6f }
};

/**
 * Generate a procedural stereo IR as plain channel data.
 * @param {"plate"|"room"|"hall"} kind
 * @param {number} sampleRate
 * @returns {{ name: string, kind: string, sampleRate: number, channels: Float32Array[] }}
 */
export function generateProceduralIr(kind, sampleRate = 48000) {
  const cfg = PROCEDURAL_IRS[kind];
  if (!cfg) throw new Error("Unknown procedural IR: " + kind);
  const pre = Math.round((cfg.predelayMs / 1000) * sampleRate);
  const length = pre + Math.round(cfg.seconds * sampleRate);
  const channels = [];
  const decayRate = 6.907755 / cfg.seconds; // -60 dB at cfg.seconds
  for (let ch = 0; ch < 2; ch++) {
    const rand = lcg(cfg.seed + ch * 7919);
    const data = new Float32Array(length);
    // Two cascaded one-pole lowpasses for damping, with progressive darkening.
    let lp1 = 0;
    let lp2 = 0;
    const baseAlpha = 1 - Math.exp((-2 * Math.PI * cfg.dampingHz) / sampleRate);
    for (let i = pre; i < length; i++) {
      const t = (i - pre) / sampleRate;
      const env = Math.exp(-decayRate * t);
      const build = Math.min(1, (i - pre) / Math.max(1, (cfg.buildUpMs / 1000) * sampleRate));
      const n = rand();
      const alpha = Math.max(0.02, baseAlpha * (1 - 0.6 * Math.min(1, t / cfg.seconds)));
      lp1 += alpha * (n - lp1);
      lp2 += alpha * (lp1 - lp2);
      // Plate: dense, bright, fast build-up with slight diffusion modulation; hall: slower build.
      const density = kind === "plate" ? 1 : 0.55 + 0.45 * build;
      data[i] = lp2 * env * build * density;
    }
    // Early reflections: sparse taps with alternating polarity, spaced by room geometry.
    const taps = kind === "room" ? 14 : kind === "hall" ? 10 : 4;
    for (let k = 0; k < taps; k++) {
      const spacingMs = kind === "room" ? 3.1 : kind === "hall" ? 7.3 : 1.7;
      const ms = 1.5 + k * spacingMs * (1 + 0.13 * ((k * 7) % 5)) + (ch ? 0.9 : 0);
      const idx = pre + Math.round((ms / 1000) * sampleRate);
      if (idx < length) data[idx] += cfg.early * Math.pow(0.8, k) * (k % 2 ? -1 : 1) * 0.6;
    }
    channels.push(data);
  }
  const ir = { name: cfg.label, kind, sampleRate, channels };
  normalizeIr(ir, 0.5);
  return ir;
}

/** Remove DC offset per channel. */
export function removeDc(channels) {
  for (const d of channels) {
    let mean = 0;
    for (let i = 0; i < d.length; i++) mean += d[i];
    mean /= d.length || 1;
    if (Math.abs(mean) > 1e-7) for (let i = 0; i < d.length; i++) d[i] -= mean;
  }
}

/** Peak-normalise IR so the loudest sample equals targetPeak. */
export function normalizeIr(ir, targetPeak = 0.5) {
  let peak = 0;
  for (const d of ir.channels) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak > 0) {
    const g = targetPeak / peak;
    for (const d of ir.channels) for (let i = 0; i < d.length; i++) d[i] *= g;
  }
  ir.peak = targetPeak;
  return ir;
}

/**
 * Trim leading silence (below -60 dB relative to peak) leaving 1 ms of pre-roll, and cap length.
 */
export function trimIr(ir, maxSeconds = MAX_IR_SECONDS) {
  let peak = 0;
  for (const d of ir.channels) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const thr = peak * 0.001;
  let first = ir.channels[0].length;
  for (const d of ir.channels) {
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) >= thr) { first = Math.min(first, i); break; }
    }
  }
  const preroll = Math.round(0.001 * ir.sampleRate);
  const start = Math.max(0, (Number.isFinite(first) ? first : 0) - preroll);
  const maxLen = Math.round(maxSeconds * ir.sampleRate);
  const end = Math.min(ir.channels[0].length, start + maxLen);
  ir.channels = ir.channels.map((d) => d.slice(start, end));
  // Short fade-out on the last 20 ms to avoid a click if the IR was truncated.
  const fade = Math.min(Math.round(0.02 * ir.sampleRate), Math.floor((end - start) / 4));
  for (const d of ir.channels) {
    for (let i = 0; i < fade; i++) d[d.length - 1 - i] *= i / fade;
  }
  ir.trimmedSamples = start;
  return ir;
}

/**
 * Convert a decoded AudioBuffer (any channel count) into a prepared stereo IR record.
 * Mono is duplicated; >2 channels keep the first two.
 */
export function prepareIrFromBuffer(audioBuffer, name = "Custom IR", targetRate = audioBuffer.sampleRate) {
  const nCh = audioBuffer.numberOfChannels;
  let channels = [];
  if (nCh === 1) {
    const m = new Float32Array(audioBuffer.getChannelData(0));
    channels = [m, new Float32Array(m)];
  } else {
    channels = [new Float32Array(audioBuffer.getChannelData(0)), new Float32Array(audioBuffer.getChannelData(1))];
  }
  const ir = { name, kind: "custom", sampleRate: audioBuffer.sampleRate, channels, sourceChannels: nCh };
  removeDc(ir.channels);
  trimIr(ir);
  if (targetRate && targetRate !== ir.sampleRate) {
    ir.channels = ir.channels.map((d) => resampleChannel(d, ir.sampleRate, targetRate));
    ir.sampleRate = targetRate;
  }
  normalizeIr(ir, 0.5);
  ir.durationSec = ir.channels[0].length / ir.sampleRate;
  return ir;
}

/* ---------------- base64 Float32 serialisation ---------------- */

export function float32ToBase64(f32) {
  const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export function base64ToFloat32(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
}

export function serializeIr(ir) {
  if (!ir) return null;
  return {
    name: ir.name,
    kind: ir.kind,
    sampleRate: ir.sampleRate,
    channels: ir.channels.map((c) => float32ToBase64(c))
  };
}

export function deserializeIr(rec) {
  if (!rec || !Array.isArray(rec.channels) || rec.channels.length === 0) return null;
  const channels = rec.channels.map((c) => (typeof c === "string" ? base64ToFloat32(c) : new Float32Array(c)));
  return { name: rec.name || "IR", kind: rec.kind || "custom", sampleRate: rec.sampleRate || 48000, channels };
}

/** Create an AudioBuffer for a BaseAudioContext from an IR record (resampled to the context rate). */
export function irToAudioBuffer(ctx, ir) {
  let channels = ir.channels;
  let sr = ir.sampleRate;
  if (sr !== ctx.sampleRate) {
    channels = channels.map((d) => resampleChannel(d, sr, ctx.sampleRate));
    sr = ctx.sampleRate;
  }
  const buf = ctx.createBuffer(Math.max(1, channels.length), Math.max(1, channels[0].length), sr);
  channels.forEach((d, i) => buf.getChannelData(i).set(d));
  return buf;
}
