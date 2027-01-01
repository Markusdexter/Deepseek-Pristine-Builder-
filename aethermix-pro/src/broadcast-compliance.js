/**
 * AetherMix Pro v2.7 (V27-4) — Pure-JS Broadcast Loudness Compliance Auto-Fixer
 *
 * Exact Broadcast Specification Targets & Tolerances:
 * - EBU R128 (EBU R128-2023 / EBU Tech 3341 & 3342, ITU-R BS.1770-4):
 *     Programme Loudness: -23.0 LUFS, Tolerance: ±0.5 LU (normalised programme delivery),
 *     Maximum Permitted True Peak Level: -1.0 dBTP.
 * - ATSC A/85 (ATSC A/85:2013 / US CALM Act, ITU-R BS.1770-3/4):
 *     Anchor / Programme Loudness: -24.0 LKFS, Tolerance: ±2.0 LU (strict delivery ±1.0 LU),
 *     Maximum Permitted True Peak Level: -2.0 dBTP.
 * - ARIB TR-B32 (ARIB TR-B32 Version 2.2, Japan Digital TV Loudness Operational Guidelines):
 *     Programme Loudness: -24.0 LKFS, Tolerance: ±1.0 LU,
 *     Maximum Permitted True Peak Level: -1.0 dBTP.
 * - Free TV OP-59 (Free TV Australia Operational Practice OP-59:2013):
 *     Programme Loudness: -24.0 LKFS, Tolerance: ±1.0 LU,
 *     Maximum Permitted True Peak Level: -2.0 dBTP.
 */

import { measureBufferLufs as measureIntegratedLUFS } from "./stem-batch-export.js";
import { measureBufferTruePeak } from "./exporter.js";
function measureTruePeakDbTP(buf) { const r = measureBufferTruePeak(buf); return typeof r === "number" ? r : (r.maxTruePeakDb ?? r.truePeakDb ?? r.dbTP ?? -Infinity); }

export const BROADCAST_STANDARDS = Object.freeze({
  EBU_R128: Object.freeze({
    id: "EBU_R128",
    name: "EBU R128 (Europe)",
    specCitation: "EBU R128-2023 / Tech 3341 (ITU-R BS.1770-4)",
    targetLufs: -23.0,
    toleranceLu: 0.5,
    maxTruePeakDbTP: -1.0
  }),
  ATSC_A85: Object.freeze({
    id: "ATSC_A85",
    name: "ATSC A/85 (North America / CALM Act)",
    specCitation: "ATSC A/85:2013 Section 5.2 (ITU-R BS.1770)",
    targetLufs: -24.0,
    toleranceLu: 2.0,
    maxTruePeakDbTP: -2.0
  }),
  ARIB_TR_B32: Object.freeze({
    id: "ARIB_TR_B32",
    name: "ARIB TR-B32 (Japan)",
    specCitation: "ARIB TR-B32 v2.2 Operational Guidelines",
    targetLufs: -24.0,
    toleranceLu: 1.0,
    maxTruePeakDbTP: -1.0
  }),
  OP_59: Object.freeze({
    id: "OP_59",
    name: "Free TV OP-59 (Australia)",
    specCitation: "Free TV Australia OP-59:2013",
    targetLufs: -24.0,
    toleranceLu: 1.0,
    maxTruePeakDbTP: -2.0
  })
});

function cloneBuffer(buf) {
  const chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) {
    chs.push(new Float32Array(buf.getChannelData(c)));
  }
  return {
    numberOfChannels: buf.numberOfChannels,
    sampleRate: buf.sampleRate,
    length: buf.length,
    getChannelData: (c) => chs[c]
  };
}

/** Audit an AudioBuffer-like object against a broadcast loudness standard. */
export function auditBroadcastCompliance(buffer, standardId = "EBU_R128") {
  const std = BROADCAST_STANDARDS[standardId];
  if (!std) throw new Error(`Unknown broadcast standard: ${standardId}`);

  const lufs = measureIntegratedLUFS(buffer);
  const tp = measureTruePeakDbTP(buffer);
  const deltaLu = Number.isFinite(lufs) ? lufs - std.targetLufs : -Infinity;
  const violations = [];

  if (!Number.isFinite(lufs) || Math.abs(deltaLu) > std.toleranceLu) {
    violations.push(`Integrated loudness ${Number.isFinite(lufs) ? lufs.toFixed(2) : "-Inf"} LUFS outside ${std.targetLufs} ± ${std.toleranceLu} LU`);
  }
  if (tp > std.maxTruePeakDbTP + 0.01) {
    violations.push(`True Peak ${tp.toFixed(2)} dBTP exceeds ${std.maxTruePeakDbTP} dBTP ceiling`);
  }

  return {
    standardId: std.id,
    standardName: std.name,
    specCitation: std.specCitation,
    compliant: violations.length === 0,
    measuredLufs: Number.isFinite(lufs) ? Number(lufs.toFixed(2)) : -Infinity,
    targetLufs: std.targetLufs,
    toleranceLu: std.toleranceLu,
    deltaLu: Number.isFinite(deltaLu) ? Number(deltaLu.toFixed(2)) : -Infinity,
    measuredTruePeakDbTP: Number(tp.toFixed(2)),
    maxTruePeakDbTP: std.maxTruePeakDbTP,
    violations
  };
}

/** Smooth lookahead stereo-linked peak limiter to enforce a strict True Peak ceiling. */
function limitTruePeak(buf, ceilingDbTP) {
  const ceilLin = Math.pow(10, (ceilingDbTP - 0.15) / 20); // 0.15 dB inter-sample safety margin
  const n = buf.length;
  const ch = buf.numberOfChannels;
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  const relCoeff = Math.exp(-1 / (0.045 * buf.sampleRate)); // 45 ms release

  let env = 1.0;
  for (let i = 0; i < n; i++) {
    let pk = 0;
    for (let c = 0; c < ch; c++) {
      const a = Math.abs(data[c][i]);
      if (a > pk) pk = a;
    }
    const desired = pk > ceilLin ? ceilLin / pk : 1.0;
    if (desired < env) env = desired; // instant attack
    else env = relCoeff * env + (1 - relCoeff) * desired;
    for (let c = 0; c < ch; c++) data[c][i] *= env;
  }
}

/**
 * Automatically normalize integrated loudness and limit True Peak to pass
 * the requested broadcast standard (EBU R128 / ATSC A/85 / ARIB TR-B32 / OP-59).
 */
export function autoFixBroadcastCompliance(buffer, standardId = "EBU_R128") {
  const std = BROADCAST_STANDARDS[standardId];
  if (!std) throw new Error(`Unknown broadcast standard: ${standardId}`);

  const before = auditBroadcastCompliance(buffer, standardId);
  const fixed = cloneBuffer(buffer);
  let appliedGainDb = 0;

  if (Number.isFinite(before.measuredLufs)) {
    for (let pass = 0; pass < 4; pass++) {
      const cur = auditBroadcastCompliance(fixed, standardId);
      if (cur.compliant) break;

      const gainDb = std.targetLufs - cur.measuredLufs;
      if (Math.abs(gainDb) > 0.05) {
        const g = Math.pow(10, gainDb / 20);
        for (let c = 0; c < fixed.numberOfChannels; c++) {
          const d = fixed.getChannelData(c);
          for (let i = 0; i < fixed.length; i++) d[i] *= g;
        }
        appliedGainDb += gainDb;
      }

      const tpNow = measureTruePeakDbTP(fixed);
      if (tpNow > std.maxTruePeakDbTP - 0.02) {
        limitTruePeak(fixed, std.maxTruePeakDbTP);
      }
    }
    // Final true-peak safety guard if oversampled inter-sample peak still slightly exceeds ceiling
    const finalTp = measureTruePeakDbTP(fixed);
    if (finalTp > std.maxTruePeakDbTP) {
      const trim = Math.pow(10, (std.maxTruePeakDbTP - finalTp - 0.05) / 20);
      for (let c = 0; c < fixed.numberOfChannels; c++) {
        const d = fixed.getChannelData(c);
        for (let i = 0; i < fixed.length; i++) d[i] *= trim;
      }
    }
  }

  const after = auditBroadcastCompliance(fixed, standardId);
  return { standard: std, before, after, appliedGainDb: Number(appliedGainDb.toFixed(2)), buffer: fixed };
}
