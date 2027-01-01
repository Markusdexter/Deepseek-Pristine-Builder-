/**
 * AetherMix Pro v2.0 Milestone 3 (V20-3) — Portable 4-Layer .fmx Optimization Snapshot
 *   Per godmode-master-compendium.md §2.4 (< 15 KB JSON bundle):
 *     1. Immutable DNA (24-band Bark target curves, LUFS & true-peak bounds)
 *     2. Optimization Memory (serialized CMA-ES mean, sigma, covariance & paths)
 *     3. Stem Deltas (learned per-stem offset vectors)
 *     4. Runtime Heuristics (dynamic rules for worklet/mastering loop)
 */

import { crc32 } from "./stem-batch-export.js";

export const FMX_FORMAT = "aethermix-fmx-v1";
export const FMX_MAX_BYTES = 15360; // 15 KB strict portability cap

function computePayloadCrcHex(payload) {
  const canonical = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(canonical);
  return crc32(bytes).toString(16).toLowerCase().padStart(8, "0");
}

export function buildFmxSnapshot(opts = {}) {
  const dna = opts.immutableDna || {};
  const barkCurveDb = Array.isArray(dna.barkCurveDb) && dna.barkCurveDb.length === 24
    ? dna.barkCurveDb.map((v) => Number(Number(v).toFixed(3)))
    : new Array(24).fill(-18);

  return {
    format: FMX_FORMAT,
    version: 1,
    name: String(opts.name || "AetherMix Snapshot"),
    createdAt: opts.createdAt || new Date().toISOString(),
    immutableDna: {
      profile: String(dna.profile || "spotify"),
      targetLufs: Number(dna.targetLufs ?? -14.0),
      ceilingDb: Number(dna.ceilingDb ?? -1.0),
      crestTargetDb: Number(dna.crestTargetDb ?? 9.0),
      barkCurveDb,
    },
    optimizationMemory: opts.optimizationMemory ? JSON.parse(JSON.stringify(opts.optimizationMemory)) : {
      mean: [], sigma: 0.5, covDiag: [], generation: 0,
    },
    stemDeltas: Array.isArray(opts.stemDeltas) ? opts.stemDeltas.map((s) => ({
      id: String(s.id || ""),
      name: String(s.name || ""),
      gainDb: Number(s.gainDb ?? 0),
      panOffset: Number(s.panOffset ?? 0),
      eqOffsetsDb: Array.isArray(s.eqOffsetsDb) ? s.eqOffsetsDb.map(Number) : [],
    })) : [],
    runtimeHeuristics: {
      maxEqStepDb: Number(opts.runtimeHeuristics?.maxEqStepDb ?? 1.5),
      monoSubBelowHz: Number(opts.runtimeHeuristics?.monoSubBelowHz ?? 100),
      ceilingGuardDb: Number(opts.runtimeHeuristics?.ceilingGuardDb ?? -1.0),
      autoDitherMinSr: Number(opts.runtimeHeuristics?.autoDitherMinSr ?? 44100),
    },
  };
}

export function serializeFmxSnapshot(snapshot) {
  const payload = {
    format: snapshot.format || FMX_FORMAT,
    version: snapshot.version || 1,
    name: snapshot.name || "AetherMix Snapshot",
    createdAt: snapshot.createdAt || new Date().toISOString(),
    immutableDna: snapshot.immutableDna,
    optimizationMemory: snapshot.optimizationMemory,
    stemDeltas: snapshot.stemDeltas,
    runtimeHeuristics: snapshot.runtimeHeuristics,
  };
  const crc32Hex = computePayloadCrcHex(payload);
  const full = JSON.stringify({ ...payload, crc32Hex });
  const byteLen = new TextEncoder().encode(full).length;
  if (byteLen > FMX_MAX_BYTES) {
    throw new Error("FMX snapshot exceeds 15 KB portability limit (" + byteLen + " bytes).");
  }
  return full;
}

export function parseFmxSnapshot(input) {
  const text = input instanceof Uint8Array ? new TextDecoder().decode(input) : String(input || "");
  const byteLen = new TextEncoder().encode(text).length;
  if (byteLen > FMX_MAX_BYTES) {
    throw new Error("FMX snapshot exceeds 15 KB portability limit.");
  }
  const obj = JSON.parse(text);
  if (!obj || obj.format !== FMX_FORMAT) {
    throw new Error("Unrecognized .fmx snapshot format.");
  }
  if (!obj.immutableDna || !obj.optimizationMemory || !Array.isArray(obj.stemDeltas) || !obj.runtimeHeuristics) {
    throw new Error("Incomplete 4-layer .fmx snapshot.");
  }
  const { crc32Hex, ...payload } = obj;
  const expected = computePayloadCrcHex(payload);
  if (!crc32Hex || crc32Hex !== expected) {
    throw new Error("FMX snapshot CRC-32 integrity check failed.");
  }
  return obj;
}
