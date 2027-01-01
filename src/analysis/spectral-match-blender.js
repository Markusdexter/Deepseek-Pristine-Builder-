/**
 * AetherMix Pro v2.4 (V24-1) — Dynamic Spectral Match EQ & Multi-Reference Target Curve Blender
 * Blends up to 3 reference 24-band Bark spectral envelopes with normalized weights,
 * adjustable smoothing & match amount, safety boost/cut clamping, and 6-band EQ mapping.
 */

import { computeBarkSpectrum, BARK_BAND_EDGES_HZ } from "./bark-psychoacoustics.js";

export const MAX_REFERENCE_SLOTS = 3;

const EQ_ANCHOR_BARK_INDICES = [1, 4, 8, 12, 16, 20];
const EQ_ANCHOR_TYPES = ["lowshelf", "peaking", "peaking", "peaking", "peaking", "highshelf"];

function toMono(bufOrArr) {
  if (!bufOrArr) return new Float32Array(0);
  if (bufOrArr instanceof Float32Array) return bufOrArr;
  if (typeof bufOrArr.getChannelData === "function") {
    const ch = bufOrArr.numberOfChannels || 1;
    const L = bufOrArr.getChannelData(0);
    if (ch < 2) return L;
    const R = bufOrArr.getChannelData(1);
    const out = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) out[i] = 0.5 * (L[i] + R[i]);
    return out;
  }
  return Float32Array.from(bufOrArr);
}

/**
 * Blend up to 3 Bark spectral curves (24 bands in dB) using positive normalized weights.
 * @param {Array<{ curveDb: number[], weight?: number }>} refs
 * @returns {number[]}
 */
export function blendReferenceCurves(refs) {
  const valid = (refs || []).slice(0, MAX_REFERENCE_SLOTS)
    .filter((r) => r && Array.isArray(r.curveDb) && r.curveDb.length === 24 && (r.weight ?? 1) > 0);
  if (valid.length === 0) return new Array(24).fill(-24);

  const wSum = valid.reduce((s, r) => s + (r.weight ?? 1), 0);
  const out = new Array(24).fill(0);
  for (let b = 0; b < 24; b++) {
    let acc = 0;
    for (const r of valid) acc += r.curveDb[b] * ((r.weight ?? 1) / wSum);
    out[b] = acc;
  }
  return out;
}

/**
 * Apply multi-pass 3-tap binomial smoothing to a 24-band Bark curve.
 * @param {number[]} curveDb
 * @param {number} [smoothing=0.35] 0..1
 * @returns {number[]}
 */
export function smoothBarkCurve(curveDb, smoothing = 0.35) {
  const s = Math.max(0, Math.min(1, Number(smoothing) || 0));
  let cur = Array.from(curveDb);
  if (s <= 0 || cur.length < 3) return cur;
  const passes = Math.max(1, Math.round(s * 8));
  const alpha = 0.25 * (0.4 + 0.6 * s);
  for (let p = 0; p < passes; p++) {
    const next = cur.slice();
    for (let i = 0; i < cur.length; i++) {
      const prev = cur[Math.max(0, i - 1)];
      const self = cur[i];
      const fwd = cur[Math.min(cur.length - 1, i + 1)];
      next[i] = alpha * prev + (1 - 2 * alpha) * self + alpha * fwd;
    }
    cur = next;
  }
  return cur;
}

/**
 * Compute a multi-reference spectral match correction curve and 6-band EQ plan.
 * @param {AudioBuffer|Float32Array} mixBuffer
 * @param {Array<{ label?: string, buffer?: AudioBuffer|Float32Array, curveDb?: number[], weight?: number }>} references
 * @param {{ amount?: number, smoothing?: number, maxBoostDb?: number, maxCutDb?: number, sampleRate?: number }} [opts]
 */
export function computeMultiRefMatchCurve(mixBuffer, references, opts = {}) {
  const sr = opts.sampleRate || mixBuffer?.sampleRate || 48000;
  const amount = Math.max(0, Math.min(1, typeof opts.amount === "number" ? opts.amount : 0.75));
  const smoothing = Math.max(0, Math.min(1, typeof opts.smoothing === "number" ? opts.smoothing : 0.35));
  const maxBoostDb = Math.max(0.5, Math.min(12, Number(opts.maxBoostDb) || 6));
  const maxCutDb = Math.max(0.5, Math.min(12, Number(opts.maxCutDb) || 6));

  const mixCurveDb = computeBarkSpectrum(toMono(mixBuffer), sr).bandEnergiesDb;
  const refItems = (references || []).slice(0, MAX_REFERENCE_SLOTS).map((r, idx) => {
    const curveDb = Array.isArray(r.curveDb) && r.curveDb.length === 24
      ? r.curveDb
      : computeBarkSpectrum(toMono(r.buffer), r.buffer?.sampleRate || sr).bandEnergiesDb;
    return { label: r.label || `Ref ${idx + 1}`, curveDb, weight: r.weight ?? 1 };
  }).filter((r) => r.weight > 0);

  const targetCurveDb = blendReferenceCurves(refItems);

  // Level-match mean midband (bands 4..18) so match EQ shapes timbre without gross loudness shift
  let mixMean = 0, tgtMean = 0;
  for (let b = 4; b <= 18; b++) { mixMean += mixCurveDb[b]; tgtMean += targetCurveDb[b]; }
  const offset = (tgtMean - mixMean) / 15;

  const rawDeltaDb = new Array(24);
  for (let b = 0; b < 24; b++) {
    rawDeltaDb[b] = (targetCurveDb[b] - offset) - mixCurveDb[b];
  }
  const smoothed = smoothBarkCurve(rawDeltaDb, smoothing);
  const correctionDb = smoothed.map((d) => Math.max(-maxCutDb, Math.min(maxBoostDb, d * amount)));

  const eqBands = EQ_ANCHOR_BARK_INDICES.map((bIdx, i) => ({
    index: i,
    type: EQ_ANCHOR_TYPES[i],
    frequency: Math.round(Math.sqrt(BARK_BAND_EDGES_HZ[bIdx] * BARK_BAND_EDGES_HZ[bIdx + 1])),
    gainDb: Number(correctionDb[bIdx].toFixed(2)),
    q: i === 0 || i === 5 ? 0.707 : 1.15
  }));

  const rmsDeltaDb = Math.sqrt(correctionDb.reduce((s, d) => s + d * d, 0) / 24);
  return {
    activeReferences: refItems.length,
    mixCurveDb,
    targetCurveDb,
    rawDeltaDb,
    correctionDb,
    eqBands,
    rmsDeltaDb: Number(rmsDeltaDb.toFixed(2))
  };
}

/**
 * Stateful 3-slot Multi-Reference Spectral Match EQ Blender controller.
 */
export class SpectralMatchBlender {
  constructor() {
    /** @type {Array<{ label: string, curveDb: number[], weight: number } | null>} */
    this.slots = [null, null, null];
  }

  setReference(slot, label, bufferOrCurve, weight = 1.0, sampleRate = 48000) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_REFERENCE_SLOTS) {
      throw new RangeError(`Reference slot must be 0..${MAX_REFERENCE_SLOTS - 1}, got ${slot}`);
    }
    const curveDb = Array.isArray(bufferOrCurve) && bufferOrCurve.length === 24
      ? bufferOrCurve.slice()
      : computeBarkSpectrum(toMono(bufferOrCurve), bufferOrCurve?.sampleRate || sampleRate).bandEnergiesDb;
    this.slots[slot] = {
      label: String(label || `Ref ${slot + 1}`).slice(0, 40),
      curveDb,
      weight: Math.max(0, Math.min(1, Number(weight) || 0))
    };
    return this.slots[slot];
  }

  setWeight(slot, weight) {
    if (this.slots[slot]) this.slots[slot].weight = Math.max(0, Math.min(1, Number(weight) || 0));
  }

  removeReference(slot) {
    if (slot >= 0 && slot < MAX_REFERENCE_SLOTS) this.slots[slot] = null;
  }

  getActiveReferences() {
    return this.slots.filter((s) => s && s.weight > 0);
  }

  compute(mixBuffer, opts = {}) {
    return computeMultiRefMatchCurve(mixBuffer, this.getActiveReferences(), opts);
  }
}
