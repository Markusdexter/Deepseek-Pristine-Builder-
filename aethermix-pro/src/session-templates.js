/**
 * AetherMix Pro v2.2 Milestone 3 (V22-3) — Session Template Library
 * & One-Click Genre Mastering Chain Presets (exported/imported via .fmx).
 */

import { buildFmxSnapshot, serializeFmxSnapshot, parseFmxSnapshot } from "./fmx-snapshot.js";

function makeBarkTilt(lowDb, midDb, highDb) {
  const out = new Array(24);
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const v = t < 0.5
      ? lowDb + (midDb - lowDb) * (t * 2)
      : midDb + (highDb - midDb) * ((t - 0.5) * 2);
    out[i] = Number(v.toFixed(2));
  }
  return out;
}

export const GENRE_MASTERING_TEMPLATES = Object.freeze({
  "spotify-pop": {
    id: "spotify-pop",
    name: "Spotify Modern Pop (-14 LUFS)",
    targetLufs: -14.0,
    ceilingDb: -1.0,
    crestTargetDb: 9.0,
    monoSubBelowHz: 95,
    barkCurveDb: makeBarkTilt(-15.5, -18.0, -21.0),
    chain: { lowShelfDb: 0.6, lowMidDb: -0.5, presenceDb: 0.8, airShelfDb: 1.0, compThresholdDb: -16, compRatio: 2.0, stereoWidth: 1.08, limiterCeilingDb: -1.0, makeupGainDb: 0.8 },
  },
  "club-edm": {
    id: "club-edm",
    name: "Club / Festival EDM (-8.5 LUFS)",
    targetLufs: -8.5,
    ceilingDb: -0.5,
    crestTargetDb: 6.5,
    monoSubBelowHz: 115,
    barkCurveDb: makeBarkTilt(-12.5, -17.5, -19.0),
    chain: { lowShelfDb: 1.4, lowMidDb: -1.0, presenceDb: 0.9, airShelfDb: 1.4, compThresholdDb: -12, compRatio: 3.0, stereoWidth: 1.15, limiterCeilingDb: -0.5, makeupGainDb: 2.5 },
  },
  "hiphop-808": {
    id: "hiphop-808",
    name: "Hip-Hop / 808 Heavy (-10 LUFS)",
    targetLufs: -10.0,
    ceilingDb: -0.8,
    crestTargetDb: 7.5,
    monoSubBelowHz: 110,
    barkCurveDb: makeBarkTilt(-12.0, -18.5, -20.5),
    chain: { lowShelfDb: 1.8, lowMidDb: -0.8, presenceDb: 0.6, airShelfDb: 0.9, compThresholdDb: -13, compRatio: 2.6, stereoWidth: 1.05, limiterCeilingDb: -0.8, makeupGainDb: 1.8 },
  },
  "acoustic-audiophile": {
    id: "acoustic-audiophile",
    name: "Acoustic / Audiophile (-16 LUFS)",
    targetLufs: -16.0,
    ceilingDb: -1.0,
    crestTargetDb: 12.5,
    monoSubBelowHz: 75,
    barkCurveDb: makeBarkTilt(-17.0, -17.5, -22.5),
    chain: { lowShelfDb: 0.2, lowMidDb: -0.2, presenceDb: 0.3, airShelfDb: 0.5, compThresholdDb: -20, compRatio: 1.5, stereoWidth: 1.02, limiterCeilingDb: -1.0, makeupGainDb: 0.2 },
  },
  "rock-metal": {
    id: "rock-metal",
    name: "Modern Rock / Metal (-9.5 LUFS)",
    targetLufs: -9.5,
    ceilingDb: -0.8,
    crestTargetDb: 7.0,
    monoSubBelowHz: 100,
    barkCurveDb: makeBarkTilt(-14.5, -16.5, -19.5),
    chain: { lowShelfDb: 0.8, lowMidDb: -1.1, presenceDb: 1.2, airShelfDb: 0.8, compThresholdDb: -13, compRatio: 2.8, stereoWidth: 1.1, limiterCeilingDb: -0.8, makeupGainDb: 2.0 },
  },
  "broadcast-ebu": {
    id: "broadcast-ebu",
    name: "Broadcast EBU R128 (-23 LUFS)",
    targetLufs: -23.0,
    ceilingDb: -1.0,
    crestTargetDb: 14.0,
    monoSubBelowHz: 85,
    barkCurveDb: makeBarkTilt(-18.0, -18.0, -23.0),
    chain: { lowShelfDb: 0.0, lowMidDb: 0.0, presenceDb: 0.2, airShelfDb: 0.2, compThresholdDb: -24, compRatio: 1.4, stereoWidth: 1.0, limiterCeilingDb: -1.0, makeupGainDb: 0.0 },
  },
});

export function listGenreTemplates() {
  return Object.values(GENRE_MASTERING_TEMPLATES);
}

export function exportTemplateAsFmx(templateId) {
  const tpl = typeof templateId === "string" ? GENRE_MASTERING_TEMPLATES[templateId] : templateId;
  if (!tpl) throw new Error("Unknown mastering template: " + templateId);
  const snap = buildFmxSnapshot({
    name: tpl.name,
    immutableDna: {
      profile: tpl.id,
      targetLufs: tpl.targetLufs,
      ceilingDb: tpl.ceilingDb,
      crestTargetDb: tpl.crestTargetDb,
      barkCurveDb: tpl.barkCurveDb,
    },
    optimizationMemory: {
      mean: [],
      sigma: 0.1,
      covDiag: [],
      generation: 1,
      bestParams: { ...tpl.chain },
    },
    runtimeHeuristics: {
      monoSubBelowHz: tpl.monoSubBelowHz,
      ceilingGuardDb: tpl.ceilingDb,
    },
  });
  return serializeFmxSnapshot(snap);
}

export function importTemplateFromFmx(fmxText) {
  const parsed = parseFmxSnapshot(fmxText);
  return {
    id: parsed.immutableDna?.profile || "custom-fmx",
    name: parsed.name || "Imported .fmx Template",
    targetLufs: parsed.immutableDna?.targetLufs ?? -14.0,
    ceilingDb: parsed.immutableDna?.ceilingDb ?? -1.0,
    crestTargetDb: parsed.immutableDna?.crestTargetDb ?? 9.0,
    monoSubBelowHz: parsed.runtimeHeuristics?.monoSubBelowHz ?? 100,
    barkCurveDb: parsed.immutableDna?.barkCurveDb || new Array(24).fill(-18),
    chain: parsed.optimizationMemory?.bestParams || {},
  };
}

export function applyTemplateToEngine(templateOrId, engine, liveClosedLoop) {
  const tpl = typeof templateOrId === "string" ? GENRE_MASTERING_TEMPLATES[templateOrId] : templateOrId;
  if (!tpl) throw new Error("Unknown template: " + templateOrId);
  if (liveClosedLoop && typeof liveClosedLoop.applyChain === "function" && tpl.chain) {
    liveClosedLoop.applyChain(tpl.chain);
  }
  return {
    ok: true,
    id: tpl.id,
    name: tpl.name,
    targetLufs: tpl.targetLufs,
    ceilingDb: tpl.ceilingDb,
  };
}
