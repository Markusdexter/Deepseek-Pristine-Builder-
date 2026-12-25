/**
 * AetherMix Pro v1.3 (analysis stream) — Masking detection between tracks.
 *
 * Each track is analysed on a critical-band scale (Bark by default, ERB optional):
 *   1. Average power spectrum -> power per critical band.
 *   2. Bands are expressed relative to the track's own total power, then offset by the track's
 *      loudness (BS.1770 integrated LUFS) so louder tracks mask more.
 *   3. A simplified simultaneous-masking spread (Schroeder spreading function, asymmetric:
 *      masking spreads further upward in frequency) turns band power into an excitation pattern.
 *
 * For every pair of tracks and every band, the overlap is the fraction of the quieter
 * excitation relative to the louder one, gated by how much energy both tracks actually have
 * in that band. Adjacent overlapping bands are merged into conflict ranges, and a suggested
 * cut (frequency, gain, Q) is proposed for the track that is being masked.
 */

import { LUFSMeter } from "../metering.js";
import {
  monoSum,
  criticalBands,
  criticalBandSpectrum,
  hzToBark,
  powerToDb
} from "./dsp-core.js";

/**
 * Simpler, well-behaved asymmetric spreading kernel used for excitation:
 *   below the masker: -27 dB/Bark, above the masker: -(24 - 0.2 * level) dB/Bark (clamped 8..24).
 */
export function spreadKernelDb(dz, levelDb = 60) {
  if (dz >= 0) return -27 * dz;
  const slope = Math.max(8, Math.min(24, 24 - 0.2 * (levelDb - 40)));
  return slope * dz;
}

/**
 * Compute a track's critical-band profile.
 * @param {object} buffer
 * @param {{ scale?: "bark"|"erb", bands?: object, loudnessLUFS?: number, gainDb?: number }} [opts]
 */
export function trackBandProfile(buffer, opts = {}) {
  const bands = opts.bands || criticalBands(opts.scale || "bark");
  const mono = monoSum(buffer);
  const spec = criticalBandSpectrum(mono, buffer.sampleRate, bands);
  let total = 0;
  for (let b = 0; b < bands.count; b++) total += spec.bands[b];
  let lufs = opts.loudnessLUFS;
  if (typeof lufs !== "number") lufs = new LUFSMeter(buffer.sampleRate).analyzeBuffer(buffer).integratedLUFS;
  const gainDb = opts.gainDb || 0;
  const levelDb = new Float64Array(bands.count);
  const shareDb = new Float64Array(bands.count);
  for (let b = 0; b < bands.count; b++) {
    shareDb[b] = powerToDb(spec.bands[b] / Math.max(total, 1e-24));
    levelDb[b] = shareDb[b] + (lufs > -69 ? lufs : -69) + gainDb;
  }
  const excitation = spreadExcitation(levelDb, bands);
  return { bands, power: spec.bands, shareDb, levelDb, excitation, lufs: lufs + gainDb, totalPower: total };
}

/**
 * Spread band levels into an excitation pattern (power-domain sum of spread contributions).
 */
export function spreadExcitation(levelDb, bands) {
  const n = bands.count;
  const z = [];
  for (let b = 0; b < n; b++) z.push(hzToBark(bands.centers[b]));
  const out = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (levelDb[i] < -110) continue;
      const dz = z[j] - z[i]; // > 0 when the evaluated band j is above masker i
      // dz > 0: band j lies above the masker (upward spread); dz < 0: below it (steep downward spread).
      const att = spreadKernelDb(-dz, levelDb[i] + 90);
      sum += Math.pow(10, (levelDb[i] + att) / 10);
    }
    out[j] = 10 * Math.log10(Math.max(sum, 1e-20));
  }
  return out;
}

/**
 * Overlap of two excitations in one band, in [0, 1].
 * 1 means both are equally loud; it falls as the level difference grows (0 at >= spanDb apart).
 * The result is scaled by an audibility gate: if the louder of the two is more than floorDb
 * below the louder track's strongest band, the overlap is faded out.
 */
export function bandOverlap(levelA, levelB, opts = {}) {
  const spanDb = opts.spanDb ?? 18;
  const diff = Math.abs(levelA - levelB);
  const closeness = Math.max(0, 1 - diff / spanDb);
  return closeness;
}

/** Audibility gate in [0, 1] for a band relative to a reference level. */
export function audibilityGate(level, refLevel, floorDb = 40) {
  return Math.max(0, Math.min(1, (level - (refLevel - floorDb)) / 10));
}

/**
 * Compare two track profiles band by band.
 * @returns {{ overlap: Float64Array, masked: Int8Array, score: number, ranges: object[] }}
 *   masked[b] = 0 if neither, 1 if A is masked by B (A quieter), 2 if B is masked by A.
 */
export function compareProfiles(pa, pb, opts = {}) {
  const n = pa.bands.count;
  const overlap = new Float64Array(n);
  const masked = new Int8Array(n);
  const threshold = opts.overlapThreshold ?? 0.35;
  let refA = -Infinity, refB = -Infinity;
  for (let b = 0; b < n; b++) { refA = Math.max(refA, pa.excitation[b]); refB = Math.max(refB, pb.excitation[b]); }
  let weighted = 0;
  let weightSum = 0;
  for (let b = 0; b < n; b++) {
    const ea = pa.excitation[b];
    const eb = pb.excitation[b];
    const gate = Math.min(audibilityGate(ea, refA, opts.floorDb ?? 40), audibilityGate(eb, refB, opts.floorDb ?? 40));
    const ov = bandOverlap(ea, eb, opts) * gate;
    overlap[b] = ov;
    if (ov >= threshold) masked[b] = ea < eb ? 1 : 2;
    const w = Math.pow(10, Math.max(ea, eb) / 20);
    weighted += ov * w;
    weightSum += w;
  }
  const score = weightSum > 0 ? weighted / weightSum : 0;
  const ranges = mergeConflictRanges(overlap, masked, pa, pb, threshold);
  return { overlap, masked, score, ranges };
}

/** Merge consecutive bands whose overlap exceeds the threshold into frequency ranges. */
export function mergeConflictRanges(overlap, masked, pa, pb, threshold = 0.35) {
  const ranges = [];
  const n = overlap.length;
  let start = -1;
  const flush = (end) => {
    if (start < 0) return;
    let sum = 0;
    let peak = 0;
    let peakBand = start;
    let votesA = 0;
    for (let b = start; b <= end; b++) {
      sum += overlap[b];
      if (overlap[b] > peak) { peak = overlap[b]; peakBand = b; }
      if (masked[b] === 1) votesA++;
      else if (masked[b] === 2) votesA--;
    }
    const count = end - start + 1;
    const lo = pa.bands.edges[start];
    const hi = pa.bands.edges[end + 1];
    ranges.push({
      startBand: start,
      endBand: end,
      loHz: Math.round(lo),
      hiHz: Math.round(hi),
      centerHz: Math.round(Math.sqrt(lo * hi)),
      peakHz: Math.round(pa.bands.centers[peakBand]),
      meanOverlap: sum / count,
      peakOverlap: peak,
      maskedTrack: votesA > 0 ? "A" : votesA < 0 ? "B" : "both",
      bands: count
    });
    start = -1;
  };
  for (let b = 0; b < n; b++) {
    if (overlap[b] >= threshold) {
      if (start < 0) start = b;
    } else flush(b - 1);
  }
  flush(n - 1);
  return ranges;
}

/**
 * Suggest an EQ cut that reduces a conflict. The masked track is cut at the conflict centre;
 * the cut depth grows with overlap (max 4.5 dB). Q is derived from the range width in octaves.
 */
export function suggestCut(range, names = { A: "A", B: "B" }) {
  const target = range.maskedTrack === "B" ? "B" : "A";
  const other = target === "A" ? "B" : "A";
  const widthOct = Math.max(0.2, Math.log2(range.hiHz / Math.max(1, range.loHz)));
  const q = Math.max(0.5, Math.min(6, Math.sqrt(Math.pow(2, widthOct)) / (Math.pow(2, widthOct) - 1)));
  const gainDb = -Math.round(Math.min(4.5, 1 + 3.5 * range.meanOverlap) * 10) / 10;
  return {
    track: target,
    trackName: names[target],
    competingTrack: other,
    competingName: names[other],
    frequency: range.peakHz,
    gainDb,
    q: Math.round(q * 100) / 100,
    loHz: range.loHz,
    hiHz: range.hiHz,
    reason: names[target] + " is masked by " + names[other] + " around " + formatHz(range.peakHz) +
      " (overlap " + Math.round(range.meanOverlap * 100) + "%). Cut " + names[target] + " by " +
      Math.abs(gainDb).toFixed(1) + " dB at " + formatHz(range.peakHz) + ", or cut " + names[other] + " instead if " +
      names[target] + " should lead."
  };
}

export function formatHz(f) {
  return f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + " kHz" : Math.round(f) + " Hz";
}

/**
 * Full masking analysis for a set of tracks.
 * @param {{ id: string, name: string, buffer: object, gainDb?: number, active?: boolean }[]} tracks
 * @param {{ scale?: "bark"|"erb", overlapThreshold?: number }} [opts]
 */
export function analyzeMasking(tracks, opts = {}) {
  const bands = criticalBands(opts.scale || "bark");
  const active = tracks.filter((t) => t.active !== false && t.buffer);
  const profiles = active.map((t) => ({
    id: t.id,
    name: t.name,
    profile: trackBandProfile(t.buffer, { bands, gainDb: t.gainDb || 0 })
  }));
  const n = profiles.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  const pairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const cmp = compareProfiles(profiles[i].profile, profiles[j].profile, opts);
      matrix[i][j] = cmp.score;
      matrix[j][i] = cmp.score;
      const names = { A: profiles[i].name, B: profiles[j].name };
      const ids = { A: profiles[i].id, B: profiles[j].id };
      const suggestions = cmp.ranges
        .filter((r) => r.bands >= 1)
        .map((r) => {
          const s = suggestCut(r, names);
          return { ...s, trackId: ids[s.track], competingId: ids[s.competingTrack], overlap: r.meanOverlap };
        })
        .sort((a, b) => b.overlap - a.overlap);
      pairs.push({
        a: profiles[i].id,
        b: profiles[j].id,
        aName: profiles[i].name,
        bName: profiles[j].name,
        score: cmp.score,
        overlap: Array.from(cmp.overlap),
        ranges: cmp.ranges,
        suggestions
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  return {
    scale: bands.scale,
    bandCenters: Array.from(bands.centers).map((v) => Math.round(v)),
    bandEdges: Array.from(bands.edges).map((v) => Math.round(v)),
    tracks: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      lufs: p.profile.lufs,
      levelDb: Array.from(p.profile.levelDb),
      excitation: Array.from(p.profile.excitation)
    })),
    matrix,
    pairs
  };
}

/**
 * Masking of each track against the sum of all other tracks ("unmasking" view).
 * Returns, per track, the bands where the rest of the mix dominates it.
 */
export function maskingAgainstRest(tracks, opts = {}) {
  const bands = criticalBands(opts.scale || "bark");
  const active = tracks.filter((t) => t.active !== false && t.buffer);
  const profiles = active.map((t) => trackBandProfile(t.buffer, { bands, gainDb: t.gainDb || 0 }));
  const out = [];
  for (let i = 0; i < active.length; i++) {
    const restLevel = new Float64Array(bands.count);
    for (let b = 0; b < bands.count; b++) {
      let sum = 0;
      for (let j = 0; j < active.length; j++) {
        if (j === i) continue;
        sum += Math.pow(10, profiles[j].excitation[b] / 10);
      }
      restLevel[b] = 10 * Math.log10(Math.max(sum, 1e-20));
    }
    const rest = { bands, excitation: restLevel };
    const cmp = compareProfiles(profiles[i], rest, opts);
    const hidden = [];
    for (let b = 0; b < bands.count; b++) {
      if (cmp.masked[b] === 1) hidden.push(Math.round(bands.centers[b]));
    }
    out.push({ id: active[i].id, name: active[i].name, score: cmp.score, hiddenBandsHz: hidden, overlap: Array.from(cmp.overlap) });
  }
  return out;
}
