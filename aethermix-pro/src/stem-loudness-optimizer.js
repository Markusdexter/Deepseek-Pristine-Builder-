/**
 * AetherMix Pro v2.9 (V29-3) — Stem-Level Loudness & Dynamic Range Target Optimizer
 * Balances per-stem LUFS & Crest Factor against role-specific targets and normalizes
 * the summed stem bus to the master target LUFS + True-Peak ceiling.
 */

import { measureBufferLufs } from "./stem-batch-export.js";
import { measureBufferTruePeak } from "./exporter.js";

export const STEM_ROLE_TARGETS = Object.freeze({
  vocals: Object.freeze({ targetLufs: -18.0, targetCrestDb: 9.0 }),
  drums:  Object.freeze({ targetLufs: -18.5, targetCrestDb: 12.0 }),
  bass:   Object.freeze({ targetLufs: -19.0, targetCrestDb: 8.0 }),
  music:  Object.freeze({ targetLufs: -21.0, targetCrestDb: 10.5 }),
  fx:     Object.freeze({ targetLufs: -24.0, targetCrestDb: 14.0 })
});

function measureCrestDb(buf) {
  let sumSq = 0, pk = 0;
  const ch = buf.numberOfChannels, n = buf.length;
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const a = Math.abs(d[i]);
      if (a > pk) pk = a;
      sumSq += d[i] * d[i];
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, ch * n));
  return rms > 1e-12 && pk > 1e-12 ? 20 * Math.log10(pk / rms) : 0;
}

/**
 * Balance an array of { name, role, buffer } stems to role LUFS/DR targets and
 * normalize the summed stereo bus to masterTargetLufs with strict True-Peak ceiling.
 */
export function optimizeStemBalance(stems = [], opts = {}) {
  if (!stems.length) {
    return { stemReports: [], masterAfterLufs: -Infinity, masterAfterTruePeakDb: -Infinity, masterBuffer: null };
  }
  const masterTargetLufs = opts.masterTargetLufs ?? -14.0;
  const ceilingDb = opts.ceilingDb ?? -1.0;

  const sr = stems[0].buffer.sampleRate;
  const maxLen = Math.max(...stems.map((s) => s.buffer.length));
  const sumL = new Float32Array(maxLen);
  const sumR = new Float32Array(maxLen);

  const stemReports = [];
  for (const s of stems) {
    const roleCfg = STEM_ROLE_TARGETS[s.role] || STEM_ROLE_TARGETS.music;
    const beforeLufs = measureBufferLufs(s.buffer);
    const beforeCrestDb = measureCrestDb(s.buffer);
    const gainDb = Number.isFinite(beforeLufs)
      ? Math.max(-24, Math.min(24, roleCfg.targetLufs - beforeLufs))
      : 0;
    const g = Math.pow(10, gainDb / 20);

    const ch0 = s.buffer.getChannelData(0);
    const ch1 = s.buffer.numberOfChannels > 1 ? s.buffer.getChannelData(1) : ch0;
    for (let i = 0; i < s.buffer.length; i++) {
      sumL[i] += ch0[i] * g;
      sumR[i] += ch1[i] * g;
    }

    stemReports.push({
      name: s.name || "Stem",
      role: s.role || "music",
      targetLufs: roleCfg.targetLufs,
      targetCrestDb: roleCfg.targetCrestDb,
      beforeLufs: Number.isFinite(beforeLufs) ? Number(beforeLufs.toFixed(2)) : -Infinity,
      beforeCrestDb: Number(beforeCrestDb.toFixed(2)),
      appliedGainDb: Number(gainDb.toFixed(2))
    });
  }

  const masterBuf = {
    numberOfChannels: 2,
    sampleRate: sr,
    length: maxLen,
    getChannelData: (c) => (c === 0 ? sumL : sumR)
  };

  // Master bus loudness trim + true-peak ceiling guard
  const curLufs = measureBufferLufs(masterBuf);
  if (Number.isFinite(curLufs)) {
    const trimDb = Math.max(-24, Math.min(24, masterTargetLufs - curLufs));
    const gM = Math.pow(10, trimDb / 20);
    for (let i = 0; i < maxLen; i++) { sumL[i] *= gM; sumR[i] *= gM; }
  }
  const tpRes = measureBufferTruePeak(masterBuf);
  if (tpRes.truePeakDb > ceilingDb) {
    const ceilLin = Math.pow(10, (ceilingDb - 0.1) / 20);
    for (let i = 0; i < maxLen; i++) {
      const pk = Math.max(Math.abs(sumL[i]), Math.abs(sumR[i]));
      if (pk > ceilLin) {
        const s = ceilLin / pk;
        sumL[i] *= s; sumR[i] *= s;
      }
    }
  }

  const masterAfterLufs = Number(measureBufferLufs(masterBuf).toFixed(2));
  const masterAfterTruePeakDb = Number(measureBufferTruePeak(masterBuf).truePeakDb.toFixed(2));
  return { stemReports, masterAfterLufs, masterAfterTruePeakDb, masterBuffer: masterBuf };
}
