/**
 * AetherMix Pro v1.3 (analysis stream) — Smart mixing & mastering assistant.
 *
 * Combines whole-file analysis (offline-analysis.js), masking analysis (masking.js), the
 * v1.x genre targets and delivery-platform loudness specs into ranked, explained suggestions.
 * Every suggestion carries a priority score (0..100), a severity, an explanation and a list of
 * declarative actions that map onto existing engine parameters, so applying one is undoable.
 *
 * Action types (new ones are prefixed for tracks):
 *   eqBand, eqBandSet, limiter, output, imager, mbBand, saturator   (master, as in v1.x)
 *   trackGain      { trackId, deltaDb }                           track fader
 *   trackEq        { trackId, band, frequency?, gainDelta | gainDb, q? }  track EQ insert
 *   trackComp      { trackId, patch }                             track compressor insert
 *   masterChain    { master }                                     full master-chain state
 */

import { GENRE_TARGETS, genreTargetCurve } from "../assistant.js";
import { normalizeCurve } from "../analysis.js";
import { formatHz } from "./masking.js";

/** Delivery platform loudness specifications. */
export const PLATFORM_TARGETS = {
  spotify: { name: "Spotify", lufs: -14, truePeak: -1.0, note: "Normalises to -14 LUFS; louder masters are turned down." },
  apple: { name: "Apple Music", lufs: -16, truePeak: -1.0, note: "Sound Check normalises to about -16 LUFS." },
  youtube: { name: "YouTube", lufs: -14, truePeak: -1.0, note: "Normalises to about -14 LUFS." },
  ebu: { name: "EBU R128", lufs: -23, truePeak: -1.0, note: "Broadcast target -23 LUFS, max -1 dBTP." },
  atsc: { name: "ATSC A/85", lufs: -24, truePeak: -2.0, note: "US broadcast target -24 LKFS, max -2 dBTP." }
};

export const GAIN_STAGE_TARGET_RMS_DB = -18;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r1 = (v) => Math.round(v * 10) / 10;
const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "-inf");

/** Map a frequency to the master 6-band EQ band that controls it best. */
export function masterBandForFrequency(f) {
  if (f < 140) return { band: 1, name: "Low Shelf" };
  if (f < 600) return { band: 2, name: "Low Mid" };
  if (f < 2500) return { band: 3, name: "High Mid" };
  if (f < 8000) return { band: 4, name: "Presence" };
  return { band: 5, name: "Air Shelf" };
}

/** Map a frequency to a track's 3-band EQ insert (0 Low shelf, 1 Mid peak, 2 High shelf). */
export function trackBandForFrequency(f) {
  if (f < 200) return { band: 0, name: "Low" };
  if (f < 5000) return { band: 1, name: "Mid" };
  return { band: 2, name: "High" };
}

function suggestion(s) {
  return {
    id: s.id,
    category: s.category,
    severity: s.severity || "low",
    score: Math.round(clamp(s.score ?? 10, 0, 100)),
    title: s.title,
    detail: s.detail,
    evidence: s.evidence || [],
    actions: s.actions || [],
    source: s.source || "smart"
  };
}

/* ------------------------------------------------------------------ *
 * Gain staging
 * ------------------------------------------------------------------ */

/**
 * Per-track gain staging towards a target RMS (default -18 dBFS), limited so the track's
 * sample peak stays below -3 dBFS.
 * @param {object[]} trackReports reports from analyzeWholeFile with role "track"
 * @param {{ targetRmsDb?: number, peakCeilingDb?: number, toleranceDb?: number }} [opts]
 */
export function gainStagingSuggestions(trackReports, opts = {}) {
  const target = opts.targetRmsDb ?? GAIN_STAGE_TARGET_RMS_DB;
  const peakCeiling = opts.peakCeilingDb ?? -3;
  const tol = opts.toleranceDb ?? 2;
  const out = [];
  for (const t of trackReports) {
    const rms = t.levels.rmsDb;
    if (!(rms > -70)) continue;
    let delta = target - rms;
    const maxDelta = peakCeiling - t.levels.samplePeakDb;
    let limited = false;
    if (delta > maxDelta) { delta = maxDelta; limited = true; }
    delta = clamp(delta, -24, 24);
    if (Math.abs(delta) < tol) continue;
    const severity = Math.abs(rms - target) > 8 ? "high" : Math.abs(rms - target) > 4 ? "medium" : "low";
    out.push(suggestion({
      id: "gain-" + t.id,
      category: "Gain Staging",
      severity,
      score: 35 + Math.min(40, Math.abs(rms - target) * 4),
      title: t.name + ": " + (delta < 0 ? "reduce" : "raise") + " level by " + fmt(Math.abs(delta)) + " dB",
      detail: t.name + " has an RMS level of " + fmt(rms) + " dBFS (peak " + fmt(t.levels.samplePeakDb) +
        " dBFS). Moving the fader by " + (delta >= 0 ? "+" : "") + fmt(delta) + " dB brings it " +
        (limited ? "as close as possible to " : "to ") + target + " dBFS RMS" +
        (limited ? " while keeping peaks below " + peakCeiling + " dBFS" : "") +
        ", leaving headroom for the mix bus and keeping compressor thresholds predictable.",
      evidence: ["RMS " + fmt(rms) + " dBFS", "Peak " + fmt(t.levels.samplePeakDb) + " dBFS", "Crest " + fmt(t.levels.crestDb) + " dB"],
      actions: [{ type: "trackGain", trackId: t.id, deltaDb: r1(delta) }]
    }));
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Track faults & stereo
 * ------------------------------------------------------------------ */

export function trackFaultSuggestions(trackReports) {
  const out = [];
  for (const t of trackReports) {
    const f = t.faults;
    if (f.clipping.clippedSamples > 0) {
      out.push(suggestion({
        id: "clip-" + t.id,
        category: "Clipping",
        severity: "high",
        score: 80 + Math.min(15, f.clipping.runs / 10),
        title: t.name + ": " + f.clipping.clippedSamples + " clipped samples",
        detail: t.name + " contains " + f.clipping.clippedSamples + " samples at or above full scale in " +
          f.clipping.runs + " run(s) (longest " + fmt(f.clipping.longestRunMs, 2) + " ms). Lower the track by " +
          fmt(Math.max(1, t.levels.samplePeakDb + 1)) + " dB or repair the source before mixing.",
        evidence: ["Clipped runs " + f.clipping.runs, "Longest run " + f.clipping.longestRun + " samples"],
        actions: [{ type: "trackGain", trackId: t.id, deltaDb: -r1(Math.max(1, t.levels.samplePeakDb + 1)) }]
      }));
    }
    if (f.dcOffset.maxAbs > 0.005) {
      out.push(suggestion({
        id: "dc-" + t.id,
        category: "DC Offset",
        severity: f.dcOffset.maxAbs > 0.02 ? "medium" : "low",
        score: 30 + Math.min(30, f.dcOffset.maxAbs * 500),
        title: t.name + ": DC offset of " + fmt(f.dcOffset.maxAbsDb) + " dBFS",
        detail: t.name + " has a DC offset (mean sample value " + f.dcOffset.perChannel.map((v) => v.toFixed(4)).join(", ") +
          "). DC wastes headroom and causes clicks at edits. Enable the track EQ high-pass or remove DC in the source.",
        evidence: ["Max |DC| " + f.dcOffset.maxAbs.toFixed(4)],
        actions: []
      }));
    }
    const low = t.stereo.lowEnd;
    if (low && !low.mono && (low.verdict !== "mono-compatible") && t.spectrum.thirdOctaveDb) {
      const severe = low.verdict.startsWith("low end out");
      out.push(suggestion({
        id: "lowmono-" + t.id,
        category: "Stereo",
        severity: severe ? "high" : "medium",
        score: severe ? 70 : 45,
        title: t.name + ": " + low.verdict,
        detail: "Below " + low.cutoffHz + " Hz, " + t.name + " has a side/mid ratio of " + fmt(low.lowSideMidDb) +
          " dB and L/R correlation " + fmt(low.lowCorrelation, 2) + ". Wide or out-of-phase bass loses level on mono systems and on vinyl. " +
          "Pan it to centre, narrow it, or high-pass its side channel.",
        evidence: ["Low side/mid " + fmt(low.lowSideMidDb) + " dB", "Low correlation " + fmt(low.lowCorrelation, 2)],
        actions: []
      }));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Masking
 * ------------------------------------------------------------------ */

/** Turn masking conflicts into EQ-cut suggestions on the masked track. */
export function maskingSuggestions(masking, opts = {}) {
  const out = [];
  if (!masking || !masking.pairs) return out;
  const minOverlap = opts.minOverlap ?? 0.45;
  for (const pair of masking.pairs) {
    for (const s of pair.suggestions) {
      if (s.overlap < minOverlap) continue;
      const tb = trackBandForFrequency(s.frequency);
      const useTrackBand = tb.band !== 1 || (s.frequency >= 300 && s.frequency <= 3000);
      const action = useTrackBand
        ? { type: "trackEq", trackId: s.trackId, band: tb.band, frequency: tb.band === 1 ? s.frequency : undefined, gainDelta: s.gainDb, q: s.q }
        : { type: "trackEq", trackId: s.trackId, band: tb.band, gainDelta: s.gainDb };
      out.push(suggestion({
        id: "mask-" + pair.a + "-" + pair.b + "-" + s.frequency,
        category: "Masking",
        severity: s.overlap > 0.75 ? "high" : "medium",
        score: 40 + 45 * s.overlap,
        title: pair.aName + " vs " + pair.bName + ": fight at " + formatHz(s.loHz) + " – " + formatHz(s.hiHz),
        detail: s.reason + " Pair masking score " + Math.round(pair.score * 100) + "%.",
        evidence: ["Overlap " + Math.round(s.overlap * 100) + "%", "Range " + formatHz(s.loHz) + "–" + formatHz(s.hiHz)],
        actions: [action]
      }));
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Master: loudness, peaks, dynamics, tone, stereo
 * ------------------------------------------------------------------ */

export function masterSuggestions(master, opts = {}) {
  const out = [];
  if (!master) return out;
  const platform = PLATFORM_TARGETS[opts.platform] || PLATFORM_TARGETS.spotify;
  const genre = GENRE_TARGETS[opts.genre] || GENRE_TARGETS.streaming;
  const lim = (opts.masterState && opts.masterState.limiter) || { driveDb: 0, ceilingDb: -1 };
  const L = master.loudness.integratedLUFS;
  const tp = master.levels.truePeakDb;

  // Loudness vs platform
  if (L > -69) {
    const diff = platform.lufs - L;
    if (Math.abs(diff) > 1) {
      const louder = diff > 0;
      const actions = louder
        ? [{ type: "limiter", patch: { driveDb: clamp((lim.driveDb || 0) + diff, -12, 18), ceilingDb: platform.truePeak, bypass: false } }]
        : ((lim.driveDb || 0) > 0.5
          ? [{ type: "limiter", patch: { driveDb: clamp(lim.driveDb + diff, -12, 18) } }]
          : [{ type: "output", deltaDb: r1(diff) }]);
      out.push(suggestion({
        id: "platform-loudness",
        category: "Loudness",
        severity: Math.abs(diff) > 4 ? "high" : "medium",
        score: 45 + Math.min(35, Math.abs(diff) * 5),
        title: (louder ? "Quieter" : "Louder") + " than " + platform.name + " (" + fmt(platform.lufs) + " LUFS)",
        detail: "Integrated loudness is " + fmt(L) + " LUFS, " + fmt(Math.abs(diff)) + " LU " + (louder ? "below" : "above") +
          " the " + platform.name + " target. " + platform.note + " " +
          (louder ? "Add " + fmt(diff) + " dB of limiter drive and set the ceiling to " + fmt(platform.truePeak) + " dBTP."
            : "Reduce the level by " + fmt(-diff) + " dB; the platform will otherwise turn it down and you lose dynamics for nothing."),
        evidence: ["Integrated " + fmt(L) + " LUFS", "Target " + fmt(platform.lufs) + " LUFS"],
        actions
      }));
    } else {
      out.push(suggestion({
        id: "platform-loudness-ok",
        category: "Loudness",
        severity: "ok",
        score: 5,
        title: "Loudness matches " + platform.name,
        detail: "Integrated " + fmt(L) + " LUFS is within 1 LU of " + fmt(platform.lufs) + " LUFS.",
        actions: []
      }));
    }
  }

  // True peak / inter-sample overs
  if (tp > platform.truePeak + 0.1) {
    const isp = master.faults.interSampleOvers;
    out.push(suggestion({
      id: "platform-truepeak",
      category: "Peaks",
      severity: tp > -0.1 ? "high" : "medium",
      score: 60 + Math.min(30, (tp - platform.truePeak) * 8) + (isp > 0 ? 5 : 0),
      title: "True peak " + fmt(tp, 2) + " dBTP exceeds " + platform.name + " ceiling",
      detail: "The 4x oversampled true peak is " + fmt(tp, 2) + " dBTP (sample peak " + fmt(master.levels.samplePeakDb, 2) +
        " dBFS)" + (isp > 0 ? " with " + isp + " inter-sample overs above 0 dBTP" : "") +
        ". Lossy encoding can raise peaks further; set the limiter ceiling to " + fmt(platform.truePeak) + " dBTP.",
      evidence: ["True peak " + fmt(tp, 2) + " dBTP", "Inter-sample overs " + isp],
      actions: [{ type: "limiter", patch: { ceilingDb: platform.truePeak, bypass: false } }]
    }));
  }

  // Dynamics: PLR / PSR
  const plr = master.levels.plrDb;
  const [cLo, cHi] = genre.crest;
  if (L > -69 && plr < Math.max(5, cLo - 1)) {
    out.push(suggestion({
      id: "plr-low",
      category: "Dynamics",
      severity: plr < 5 ? "high" : "medium",
      score: 50 + Math.max(0, (6 - plr) * 5),
      title: "Low peak-to-loudness ratio (PLR " + fmt(plr) + " dB)",
      detail: "PLR (true peak minus integrated loudness) is " + fmt(plr) + " dB and the minimum PSR is " +
        fmt(master.levels.minPsrDb) + " dB. Values under ~6 dB indicate heavy limiting. Reduce limiter drive by 1–2 dB or relax the multiband ratios.",
      evidence: ["PLR " + fmt(plr) + " dB", "Crest " + fmt(master.levels.crestDb) + " dB", "Min PSR " + fmt(master.levels.minPsrDb) + " dB"],
      actions: [{ type: "limiter", patch: { driveDb: clamp((lim.driveDb || 0) - 1.5, -12, 18) } }]
    }));
  } else if (master.levels.crestDb > cHi + 3) {
    out.push(suggestion({
      id: "crest-high",
      category: "Dynamics",
      severity: "low",
      score: 30,
      title: "Very dynamic master (crest " + fmt(master.levels.crestDb) + " dB)",
      detail: "Crest factor is above the " + genre.name + " window (" + cLo + "–" + cHi + " dB). Gentle multiband compression can even out level jumps without squashing peaks.",
      evidence: ["Crest " + fmt(master.levels.crestDb) + " dB"],
      actions: [
        { type: "mbBand", band: 0, patch: { threshold: -22, ratio: 2.5 } },
        { type: "mbBand", band: 1, patch: { threshold: -20, ratio: 2 } }
      ]
    }));
  }

  // Tonal balance vs genre curve
  const centers = master.spectrum.thirdOctaveCenters;
  const measured = Array.from(normalizeCurve(centers, master.spectrum.thirdOctaveDb));
  const target = genreTargetCurve(opts.genre || "streaming", centers);
  const regions = [
    { key: "low", label: "Low end", lo: 30, hi: 120 },
    { key: "lowmid", label: "Low-mids", lo: 150, hi: 450 },
    { key: "mid", label: "Mids", lo: 500, hi: 1800 },
    { key: "presence", label: "Presence", lo: 2500, hi: 6000 },
    { key: "air", label: "Air", lo: 8000, hi: 18000 }
  ];
  for (const reg of regions) {
    let s = 0, n = 0;
    for (let i = 0; i < centers.length; i++) {
      if (centers[i] >= reg.lo && centers[i] <= reg.hi) { s += measured[i] - target[i]; n++; }
    }
    const dev = n ? s / n : 0;
    if (Math.abs(dev) < 1.5) continue;
    const corr = clamp(-dev * 0.6, -4, 4);
    const mb = masterBandForFrequency(Math.sqrt(reg.lo * reg.hi));
    out.push(suggestion({
      id: "tone-" + reg.key,
      category: "Tone",
      severity: Math.abs(dev) > 4 ? "high" : "medium",
      score: 30 + Math.min(40, Math.abs(dev) * 6),
      title: reg.label + (dev > 0 ? " heavy" : " light") + " vs " + genre.name + " target",
      detail: reg.label + " (" + formatHz(reg.lo) + "–" + formatHz(reg.hi) + ") is " + fmt(Math.abs(dev)) + " dB " +
        (dev > 0 ? "above" : "below") + " the " + genre.name + " curve. Suggest " + (corr > 0 ? "+" : "") + fmt(corr) +
        " dB on the master " + mb.name + " band. Spectral centroid " + Math.round(master.spectrum.centroidHz) + " Hz, tilt " +
        fmt(master.spectrum.tiltDbPerOct, 2) + " dB/oct.",
      evidence: ["Deviation " + fmt(dev) + " dB", "Centroid " + Math.round(master.spectrum.centroidHz) + " Hz"],
      actions: [{ type: "eqBand", band: mb.band, gainDelta: r1(corr) }]
    }));
  }

  // Stereo
  if (master.stereo.correlation < 0) {
    out.push(suggestion({
      id: "master-phase",
      category: "Stereo",
      severity: "high",
      score: 85,
      title: "Master has negative stereo correlation",
      detail: "L/R correlation is " + fmt(master.stereo.correlation, 2) + ". Parts of the mix cancel in mono. Narrow the image and check polarity.",
      actions: [{ type: "imager", width: 0.8 }]
    }));
  }
  const low = master.stereo.lowEnd;
  if (low && !low.mono && low.verdict !== "mono-compatible") {
    out.push(suggestion({
      id: "master-lowmono",
      category: "Stereo",
      severity: low.verdict.startsWith("low end out") ? "high" : "medium",
      score: low.verdict.startsWith("low end out") ? 72 : 42,
      title: "Master: " + low.verdict,
      detail: "Below " + low.cutoffHz + " Hz the side/mid ratio is " + fmt(low.lowSideMidDb) + " dB (correlation " +
        fmt(low.lowCorrelation, 2) + "). Keep bass and kick centred for club systems and mono playback.",
      actions: []
    }));
  }
  if (master.faults.dcOffset.maxAbs > 0.005) {
    out.push(suggestion({
      id: "master-dc",
      category: "DC Offset",
      severity: "medium",
      score: 48,
      title: "Master has DC offset",
      detail: "DC offset " + fmt(master.faults.dcOffset.maxAbsDb) + " dBFS shifts the waveform and reduces headroom. Enable the master high-pass at 20–30 Hz.",
      actions: [{ type: "eqBandSet", band: 0, patch: { frequency: 25, enabled: true } }]
    }));
  }
  if (master.faults.clipping.clippedSamples > 0) {
    out.push(suggestion({
      id: "master-clip",
      category: "Clipping",
      severity: "high",
      score: 90,
      title: "Master output clips",
      detail: master.faults.clipping.clippedSamples + " samples reach full scale. Enable the true-peak limiter with a ceiling of " + fmt(platform.truePeak) + " dBTP.",
      actions: [{ type: "limiter", patch: { ceilingDb: platform.truePeak, bypass: false } }]
    }));
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Ranking & combination
 * ------------------------------------------------------------------ */

const SEVERITY_WEIGHT = { high: 12, medium: 5, low: 0, ok: -20 };

/**
 * Rank suggestions by score + severity weight, remove duplicate ids, and keep at most
 * maxPerCategory items per category so one issue type cannot flood the list.
 */
export function rankSuggestions(list, opts = {}) {
  const maxPerCategory = opts.maxPerCategory ?? 4;
  const seen = new Set();
  const sorted = [...list]
    .filter((s) => { if (seen.has(s.id)) return false; seen.add(s.id); return true; })
    .map((s) => ({ ...s, rankScore: (s.score ?? 0) + (SEVERITY_WEIGHT[s.severity] ?? 0) }))
    .sort((a, b) => b.rankScore - a.rankScore || a.title.localeCompare(b.title));
  const counts = {};
  const out = [];
  for (const s of sorted) {
    counts[s.category] = (counts[s.category] || 0) + 1;
    if (counts[s.category] > maxPerCategory && s.severity !== "high") continue;
    out.push(s);
  }
  return out.map((s, i) => ({ ...s, rank: i + 1 }));
}

/**
 * Build the full ranked suggestion list.
 * @param {{ tracks: object[], master: object|null }} analysis result of analyzeSession
 * @param {object|null} masking result of analyzeMasking
 * @param {{ genre?: string, platform?: string, masterState?: object }} [opts]
 */
export function buildSmartSuggestions(analysis, masking, opts = {}) {
  const all = [
    ...masterSuggestions(analysis.master, opts),
    ...trackFaultSuggestions(analysis.tracks || []),
    ...gainStagingSuggestions(analysis.tracks || [], opts),
    ...maskingSuggestions(masking, opts)
  ];
  return rankSuggestions(all, opts);
}

/* ------------------------------------------------------------------ *
 * Mastering assistant mode
 * ------------------------------------------------------------------ */

/**
 * Propose a complete master chain from the genre target, the master analysis and optionally a
 * reference comparison (normalized 1/3-octave curves).
 *
 * @param {object} master master report from analyzeWholeFile
 * @param {{ genre?: string, platform?: string, reference?: { centers: number[], normalized: number[], integratedLUFS?: number, crestDb?: number, correlation?: number } | null, mixCurve?: number[] }} [opts]
 * @returns {{ master: object, explanation: string[], actions: object[], summary: string }}
 */
export function proposeMasterChain(master, opts = {}) {
  const genreKey = opts.genre || "streaming";
  const genre = GENRE_TARGETS[genreKey] || GENRE_TARGETS.streaming;
  const platform = PLATFORM_TARGETS[opts.platform] || null;
  const targetLufs = platform ? platform.lufs : genre.lufs;
  const ceiling = platform ? platform.truePeak : genre.truePeak;
  const centers = master.spectrum.thirdOctaveCenters;
  const measured = Array.from(normalizeCurve(centers, master.spectrum.thirdOctaveDb));
  const explanation = [];

  // Target curve: genre curve blended with the reference (if given).
  let target = Array.from(genreTargetCurve(genreKey, centers));
  const ref = opts.reference;
  if (ref && ref.normalized && ref.normalized.length === centers.length) {
    target = target.map((v, i) => 0.4 * v + 0.6 * ref.normalized[i]);
    explanation.push("Tonal target blends 40% " + genre.name + " curve with 60% of the reference.");
  } else {
    explanation.push("Tonal target uses the " + genre.name + " curve.");
  }

  const regionGain = (lo, hi) => {
    let s = 0, n = 0;
    for (let i = 0; i < centers.length; i++) if (centers[i] >= lo && centers[i] <= hi) { s += target[i] - measured[i]; n++; }
    return n ? clamp((s / n) * 0.7, -5, 5) : 0;
  };
  const eqMoves = [
    { band: 1, g: regionGain(30, 120), name: "Low Shelf" },
    { band: 2, g: regionGain(150, 450), name: "Low Mid" },
    { band: 3, g: regionGain(500, 1800), name: "High Mid" },
    { band: 4, g: regionGain(2500, 6000), name: "Presence" },
    { band: 5, g: regionGain(8000, 18000), name: "Air Shelf" }
  ];
  const eqBands = [
    { name: "HPF", type: "highpass", frequency: genreKey === "podcast" ? 80 : 25, gain: 0, Q: 0.707, enabled: true },
    { name: "Low Shelf", type: "lowshelf", frequency: 90, gain: r1(eqMoves[0].g), Q: 0.707, enabled: true },
    { name: "Low Mid", type: "peaking", frequency: 320, gain: r1(eqMoves[1].g), Q: 1.2, enabled: true },
    { name: "High Mid", type: "peaking", frequency: 1400, gain: r1(eqMoves[2].g), Q: 1.2, enabled: true },
    { name: "Presence", type: "peaking", frequency: 4800, gain: r1(eqMoves[3].g), Q: 1.0, enabled: true },
    { name: "Air Shelf", type: "highshelf", frequency: 10500, gain: r1(eqMoves[4].g), Q: 0.707, enabled: true }
  ];
  explanation.push("EQ: " + eqMoves.map((m) => m.name + " " + (m.g >= 0 ? "+" : "") + fmt(m.g) + " dB").join(", ") + ".");

  // Dynamics: compare crest to the genre window (or the reference crest).
  const crestTarget = ref && Number.isFinite(ref.crestDb) ? ref.crestDb : (genre.crest[0] + genre.crest[1]) / 2;
  const crest = master.levels.crestDb;
  const excess = crest - crestTarget; // positive => more dynamic than target
  const ratioFor = (base) => clamp(base + excess * 0.25, 1.2, 6);
  const mbBands = [
    { name: "Low", threshold: r1(clamp(-18 - excess * 0.5, -36, -6)), ratio: r1(ratioFor(2.6)), attack: 0.02, release: 0.18, makeupDb: 0, solo: false, bypass: false },
    { name: "Mid", threshold: r1(clamp(-16 - excess * 0.5, -36, -6)), ratio: r1(ratioFor(2.2)), attack: 0.012, release: 0.14, makeupDb: 0, solo: false, bypass: false },
    { name: "High", threshold: r1(clamp(-14 - excess * 0.5, -36, -6)), ratio: r1(ratioFor(2.0)), attack: 0.006, release: 0.1, makeupDb: 0, solo: false, bypass: false }
  ];
  explanation.push("Multiband: crest " + fmt(crest) + " dB vs target " + fmt(crestTarget) + " dB, ratios " +
    mbBands.map((b) => b.ratio.toFixed(1)).join(" / ") + ".");

  // Saturation: a touch when the mix is clean and dynamic, none for podcasts.
  const satDrive = genreKey === "podcast" ? 0 : clamp(1 + Math.max(0, excess) * 0.2, 0, 3);
  explanation.push("Saturator drive " + fmt(satDrive) + " (subtle harmonic density).");

  // Stereo: move correlation toward the middle of the genre window / reference.
  const corrTarget = ref && Number.isFinite(ref.correlation) ? ref.correlation : (genre.correlation[0] + genre.correlation[1]) / 2;
  let width = 1;
  if (master.stereo.correlation < corrTarget - 0.15) width = 0.85;
  else if (master.stereo.correlation > corrTarget + 0.15) width = 1.15;
  explanation.push("Imager width " + Math.round(width * 100) + "% (correlation " + fmt(master.stereo.correlation, 2) + " vs " + fmt(corrTarget, 2) + ").");

  // Loudness: drive approximates the LUFS gap (limiter reduces some of the gain, hence 1.1x).
  const L = master.loudness.integratedLUFS;
  const drive = L > -69 ? clamp((targetLufs - L) * 1.1, -12, 18) : 0;
  explanation.push("Limiter: drive " + (drive >= 0 ? "+" : "") + fmt(drive) + " dB to move " + fmt(L) + " LUFS toward " +
    fmt(targetLufs) + " LUFS, ceiling " + fmt(ceiling) + " dBTP" + (platform ? " (" + platform.name + ")" : "") + ".");

  const masterState = {
    eq: { bypass: false, bands: eqBands },
    saturator: { drive: r1(satDrive), mix: satDrive > 0 ? 0.35 : 0, bypass: satDrive <= 0 },
    multiband: { bypass: false, bands: mbBands },
    imager: { bypass: false, width },
    limiter: { driveDb: r1(drive), ceilingDb: ceiling, release: 0.1, bypass: false }
  };
  const summary = "Mastering assistant: " + genre.name + (platform ? " for " + platform.name : "") + " → " +
    fmt(targetLufs) + " LUFS, " + fmt(ceiling) + " dBTP.";
  return {
    master: masterState,
    explanation,
    summary,
    actions: [{ type: "masterChain", master: masterState }],
    targetLufs,
    ceiling
  };
}
