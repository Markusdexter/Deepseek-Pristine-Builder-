/**
 * AetherMix Pro v2.1 (V21-1) — Pure helpers for Bark Masking Analyzer,
 * CMA-ES Mastering Panel & .fmx Snapshot UI.
 */

import { BARK_BAND_EDGES_HZ } from "./bark-psychoacoustics.js";
import { buildFmxSnapshot } from "../fmx-snapshot.js";

export function clampBarkBandIndex(idx) {
  const n = Math.round(Number(idx) || 0);
  return Math.max(0, Math.min(23, n));
}

export function formatBarkBandSummary(spectrum, bandIndex) {
  const i = clampBarkBandIndex(bandIndex);
  const lo = BARK_BAND_EDGES_HZ[i];
  const hi = BARK_BAND_EDGES_HZ[i + 1];
  const energyDb = spectrum?.bandEnergiesDb?.[i] ?? -120;
  const maskingDb = spectrum?.maskingThresholdsDb?.[i] ?? -120;
  const marginDb = energyDb - maskingDb;
  const fmtHz = (f) => (f >= 1000 ? (f / 1000).toFixed(2) + " kHz" : Math.round(f) + " Hz");
  return {
    index: i,
    band: i + 1,
    loHz: lo,
    hiHz: hi,
    rangeLabel: fmtHz(lo) + " – " + fmtHz(hi),
    energyDb: Number(energyDb.toFixed(1)),
    maskingDb: Number(maskingDb.toFixed(1)),
    marginDb: Number(marginDb.toFixed(1)),
    text: `Band ${i + 1}/24 (${fmtHz(lo)}–${fmtHz(hi)}): Energy ${energyDb.toFixed(1)} dB | Masking ${maskingDb.toFixed(1)} dB | Margin ${marginDb >= 0 ? "+" : ""}${marginDb.toFixed(1)} dB`,
  };
}

export function buildFmxFromSessionState({
  name = "AetherMix v2.1 Snapshot",
  targetLufs = -14,
  tracks = [],
  cmaResult = null,
  barkCurveDb = null,
} = {}) {
  const stemDeltas = tracks.slice(0, 32).map((t) => ({
    id: String(t.id || ""),
    name: String(t.name || "Track").slice(0, 32),
    gainDb: Number((20 * Math.log10(Math.max(1e-4, Number(t.volume ?? 1)))).toFixed(2)),
    panOffset: Number(Number(t.pan ?? 0).toFixed(3)),
  }));

  return buildFmxSnapshot({
    name: String(name || "AetherMix v2.1 Snapshot").slice(0, 64),
    immutableDna: {
      profile: targetLufs <= -20 ? "ebu-r128" : targetLufs <= -15 ? "apple" : targetLufs >= -10 ? "club" : "spotify",
      targetLufs: Number(targetLufs),
      ceilingDb: Number(cmaResult?.bestParams?.limiterCeilingDb ?? -1.0),
      barkCurveDb: Array.isArray(barkCurveDb) && barkCurveDb.length === 24 ? barkCurveDb : undefined,
    },
    optimizationMemory: {
      ...(cmaResult?.optimizerState || { mean: [], sigma: 0.5, covDiag: [], generation: 0 }),
      bestParams: cmaResult?.bestParams || null,
      bestLoss: cmaResult?.bestLoss ?? null,
    },
    stemDeltas,
  });
}

export function restoreFmxIntoState(parsed, tracks = []) {
  const byId = new Map((tracks || []).map((t) => [String(t.id), t]));
  let appliedStems = 0;
  for (const d of parsed.stemDeltas || []) {
    const tr = byId.get(String(d.id));
    if (!tr) continue;
    if (Number.isFinite(d.gainDb)) {
      const lin = Math.max(0, Math.min(2, Math.pow(10, d.gainDb / 20)));
      if (typeof tr.setVolume === "function") tr.setVolume(lin);
      else tr.volume = lin;
    }
    if (Number.isFinite(d.panOffset)) {
      if (typeof tr.setPan === "function") tr.setPan(d.panOffset);
      else tr.pan = d.panOffset;
    }
    appliedStems++;
  }
  const targetLufs = parsed.immutableDna?.targetLufs ?? -14;
  return {
    name: parsed.name || "Imported Snapshot",
    targetLufs,
    bestParams: parsed.optimizationMemory?.bestParams || null,
    bestLoss: parsed.optimizationMemory?.bestLoss ?? null,
    appliedStems,
  };
}
