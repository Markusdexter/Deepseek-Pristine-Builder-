/**
 * AetherMix Pro v1.6 — Automatic Plugin Delay Compensation (PDC) & Sub-Sample Phase Alignment
 *
 * Implements:
 *   - Algo #89: Host latency reporting & automatic parallel path compensation across
 *     tracks, group buses, and master DSP / lookahead limiter chains.
 *   - BP-2: Cross-correlation + 4-point Lagrange fractional delay alignment (< 0.1 sample).
 *
 * Pure ES module, zero DOM dependencies.
 */

import {
  computeChainLatencySamples,
  LatencyCompensator,
  estimateSubsampleDelay,
  alignBufferFractionalDelay,
} from "./dsp/reverbs-alignment-v15.js";

/** Return active latency in samples for a single insert or stage processor. */
export function getProcessorLatencySamples(processor, sampleRate = 48000) {
  if (!processor) return 0;
  if (processor.bypass === true || processor.p?.bypass === true || processor.params?.bypass === true) {
    return 0;
  }
  const direct = Number(processor.latencySamples ?? processor.meter?.latencySamples ?? 0);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
  if (typeof processor.lookaheadMs === "number" && processor.lookaheadMs > 0) {
    return Math.round((processor.lookaheadMs / 1000) * sampleRate);
  }
  return 0;
}

/** Sum active insert latencies on a track. */
export function getTrackLatencySamples(track, sampleRate = 48000) {
  if (!track || !Array.isArray(track.inserts)) return 0;
  const active = [];
  for (const slot of track.inserts) {
    if (!slot || slot.enabled === false || !slot.processor) continue;
    const lat = getProcessorLatencySamples(slot.processor, sampleRate);
    if (lat > 0) active.push({ latencySamples: lat, bypass: false });
  }
  return computeChainLatencySamples(active);
}

/** Sum active insert latencies on a group bus. */
export function getGroupLatencySamples(group, sampleRate = 48000) {
  if (!group || !Array.isArray(group.inserts)) return 0;
  const active = [];
  for (const slot of group.inserts) {
    if (!slot || slot.enabled === false || !slot.processor) continue;
    const lat = getProcessorLatencySamples(slot.processor, sampleRate);
    if (lat > 0) active.push({ latencySamples: lat, bypass: false });
  }
  return computeChainLatencySamples(active);
}

/** Total master chain latency in samples (MasterDspRack + worklet lookahead limiter). */
export function getMasterLatencySamples(engine) {
  if (!engine) return 0;
  const sr = engine.ctx?.sampleRate || 48000;
  let total = 0;
  if (engine.masterDsp && typeof engine.masterDsp.getTotalLatencySamples === "function") {
    total += Math.max(0, Math.round(Number(engine.masterDsp.getTotalLatencySamples()) || 0));
  }
  if (
    engine.limiterKind === "worklet-lookahead" &&
    engine.masterLimiter &&
    !engine.masterLimiter.bypass
  ) {
    const lookMs = Number(engine.masterLimiter.lookaheadMs ?? 5);
    if (Number.isFinite(lookMs) && lookMs > 0) {
      total += Math.round((lookMs / 1000) * sr);
    }
  }
  return total;
}

/**
 * Compute automatic PDC plan across every track, group bus, and master chain.
 * All parallel paths into the master bus are compensated to maxBusLatencySamples.
 */
export function computeSessionPdcPlan(engine) {
  const sr = engine?.ctx?.sampleRate || 48000;
  const enabled = engine?.pdcEnabled !== false;
  const tracks = Array.isArray(engine?.tracks) ? engine.tracks : [];
  const groups = Array.isArray(engine?.groups) ? engine.groups : [];
  const groupLatMap = new Map();
  for (const g of groups) {
    groupLatMap.set(g.id, getGroupLatencySamples(g, sr));
  }

  const rawEntries = tracks.map((tr) => {
    const insertLat = getTrackLatencySamples(tr, sr);
    const groupLat = tr.groupId ? (groupLatMap.get(tr.groupId) || 0) : 0;
    return {
      id: tr.id,
      name: tr.name,
      insertLatencySamples: insertLat,
      groupLatencySamples: groupLat,
      totalPathLatencySamples: insertLat + groupLat,
    };
  });

  const comp = new LatencyCompensator(rawEntries.map((e) => e.totalPathLatencySamples));
  const delays = comp.getTrackDelays();
  const maxBusLatencySamples = comp.getMaxLatency();
  const masterLatencySamples = getMasterLatencySamples(engine);
  const totalSessionLatencySamples = maxBusLatencySamples + masterLatencySamples;

  const trackMap = new Map();
  for (let i = 0; i < rawEntries.length; i++) {
    const e = rawEntries[i];
    const compSamples = enabled ? delays[i] : 0;
    trackMap.set(e.id, {
      ...e,
      compensationSamples: compSamples,
      compensationSec: compSamples / sr,
    });
  }

  return {
    enabled,
    sampleRate: sr,
    maxBusLatencySamples,
    masterLatencySamples,
    totalSessionLatencySamples,
    totalSessionLatencyMs: (totalSessionLatencySamples / sr) * 1000,
    tracks: trackMap,
  };
}

/** Apply live DelayNode PDC compensation on all tracks in an AudioEngine. */
export function applyLivePdc(engine) {
  const plan = computeSessionPdcPlan(engine);
  const now = engine?.ctx?.currentTime ?? 0;
  for (const tr of engine?.tracks || []) {
    if (!tr._pdcDelay || !tr._pdcDelay.delayTime) continue;
    const entry = plan.tracks.get(tr.id);
    const sec = entry ? Math.min(0.95, Math.max(0, entry.compensationSec)) : 0;
    try {
      tr._pdcDelay.delayTime.setValueAtTime(sec, now);
    } catch {
      tr._pdcDelay.delayTime.value = sec;
    }
  }
  return plan;
}

/**
 * Pure-JS buffer alignment helper for parallel tracks with unequal latencies (#89).
 * Returns new Float32Array copies shifted to align to the highest-latency track.
 */
export function compensateParallelBuffers(buffers, latencies) {
  const copies = buffers.map((b) => new Float32Array(b));
  const comp = new LatencyCompensator(latencies);
  comp.alignTracks(copies);
  return copies;
}

/**
 * BP-2 Sub-Sample Track Phase Alignment:
 * Estimates fractional sample lag between refTrack and targetTrack using normalized
 * cross-correlation + parabolic peak interpolation, then shifts targetTrack using
 * 4-point cubic Lagrange interpolation (< 0.1 sample accuracy).
 */
export function alignTrackBufferSubsample(engine, targetTrackId, refTrackId, maxLagSamples = 512) {
  const target = engine.tracks.find((t) => t.id === targetTrackId);
  const ref = engine.tracks.find((t) => t.id === refTrackId);
  if (!target || !target.buffer || !ref || !ref.buffer) {
    return { ok: false, error: "Select valid reference and target tracks." };
  }
  if (target.id === ref.id) {
    return { ok: false, error: "Reference and target must be different tracks." };
  }

  const refBuf = ref.buffer;
  const tgtBuf = target.buffer;
  const sr = tgtBuf.sampleRate;
  const len = tgtBuf.length;
  const nCh = tgtBuf.numberOfChannels;

  // Analyze up to first 2 seconds for fast, accurate cross-correlation
  const analyzeLen = Math.min(refBuf.length, len, sr * 2);
  const refMono = new Float32Array(analyzeLen);
  const tgtMono = new Float32Array(analyzeLen);
  const rL = refBuf.getChannelData(0), rR = refBuf.numberOfChannels > 1 ? refBuf.getChannelData(1) : rL;
  const tL = tgtBuf.getChannelData(0), tR = nCh > 1 ? tgtBuf.getChannelData(1) : tL;
  for (let i = 0; i < analyzeLen; i++) {
    refMono[i] = 0.5 * (rL[i] + rR[i]);
    tgtMono[i] = 0.5 * (tL[i] + tR[i]);
  }

  const est = estimateSubsampleDelay(refMono, tgtMono, maxLagSamples);
  // est.delaySamples > 0 means target lags behind ref -> shift target earlier (-delaySamples)
  const shiftSamples = -est.delaySamples;

  const nextBuf = engine.ctx.createBuffer(nCh, len, sr);
  for (let c = 0; c < nCh; c++) {
    const shifted = alignBufferFractionalDelay(tgtBuf.getChannelData(c), shiftSamples);
    nextBuf.getChannelData(c).set(shifted);
  }
  target.buffer = nextBuf;
  if (typeof engine._notify === "function") engine._notify();

  return {
    ok: true,
    targetTrackId,
    refTrackId,
    detectedDelaySamples: est.delaySamples,
    appliedShiftSamples: shiftSamples,
    detectedDelayMs: (est.delaySamples / sr) * 1000,
    correlation: est.correlation,
  };
}
