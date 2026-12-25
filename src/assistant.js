/**
 * AetherMix Pro — AI-Assisted Mastering Assistant (rule-based analysis)
 *
 * Renders the current mix offline, measures tonal balance (1/3-octave + band energies),
 * spectral tilt, crest factor, BS.1770-4 loudness, true peak and stereo correlation, then
 * compares them with genre target profiles to produce actionable suggestion cards.
 *
 * Each suggestion carries a declarative list of "actions" that the UI applies through the
 * history manager, so every applied suggestion is a single undo step.
 */

import {
  averagePowerSpectrum,
  thirdOctaveBands,
  bandEnergies,
  spectralTilt,
  crestFactorDb,
  stereoCorrelation,
  sideToMidDb,
  normalizeCurve,
  smoothArray,
  THIRD_OCTAVE_CENTERS
} from "./analysis.js";
import { LUFSMeter } from "./metering.js";
import { GOLDEN_GENRE_TARGETS, goldenCurveToThirdOctave } from "./golden-curves.js"; // v1.3 PRISTINE

/**
 * Genre target profiles.
 *  - lufs / lufsTolerance: integrated loudness target
 *  - truePeak: maximum dBTP
 *  - tilt: target spectral slope (dB/octave of 1/3-octave band levels; includes +3 dB/oct
 *    bandwidth growth, so a pink-noise-like master sits near 0)
 *  - crest: healthy crest-factor window in dB
 *  - correlation: healthy stereo correlation window
 *  - curve: tonal-balance offsets (dB) per 1/3-octave band relative to a neutral tilt line
 */
export const GENRE_TARGETS = {
  pop:      { name: "Pop", lufs: -9, lufsTolerance: 1.0, truePeak: -1.0, tilt: -0.3, crest: [7, 12], correlation: [0.3, 0.9], lowBoost: 0.5, airBoost: 1.0 },
  edm:      { name: "EDM", lufs: -7, lufsTolerance: 1.0, truePeak: -0.5, tilt: -0.2, crest: [6, 10], correlation: [0.2, 0.85], lowBoost: 2.0, airBoost: 1.5 },
  hiphop:   { name: "Hip-Hop", lufs: -8, lufsTolerance: 1.0, truePeak: -1.0, tilt: -0.6, crest: [7, 11], correlation: [0.4, 0.95], lowBoost: 2.5, airBoost: 0.5 },
  rock:     { name: "Rock", lufs: -10, lufsTolerance: 1.0, truePeak: -1.0, tilt: -0.4, crest: [8, 13], correlation: [0.3, 0.9], lowBoost: 0.5, airBoost: 0.5 },
  acoustic: { name: "Acoustic", lufs: -14, lufsTolerance: 1.5, truePeak: -1.0, tilt: -0.8, crest: [11, 18], correlation: [0.3, 0.9], lowBoost: 0, airBoost: 0.8 },
  podcast:  { name: "Podcast", lufs: -16, lufsTolerance: 1.0, truePeak: -1.5, tilt: 0.6, crest: [10, 18], correlation: [0.85, 1.0], lowBoost: -2.0, airBoost: -0.5 },
  lofi:     { name: "Lo-Fi", lufs: -12, lufsTolerance: 1.5, truePeak: -1.0, tilt: -1.4, crest: [8, 14], correlation: [0.3, 0.95], lowBoost: 1.0, airBoost: -3.0 },
  streaming:{ name: "Streaming (-14)", lufs: -14, lufsTolerance: 1.0, truePeak: -1.0, tilt: -0.5, crest: [8, 14], correlation: [0.3, 0.9], lowBoost: 0.3, airBoost: 0.5 },
  ...GOLDEN_GENRE_TARGETS // v1.3 PRISTINE (golden-curves.json targets)
};

/**
 * Build the target 1/3-octave curve for a genre: a straight tilt line plus low/air shelves.
 */
export function genreTargetCurve(genreKey, centers = THIRD_OCTAVE_CENTERS) {
  const g = GENRE_TARGETS[genreKey] || GENRE_TARGETS.streaming;
  // v1.3 PRISTINE: use exact 24-band Bark golden curve when present
  if (Array.isArray(g.barkTarget) && g.barkTarget.length === 24) {
    return normalizeCurve(centers, goldenCurveToThirdOctave(g.barkTarget, centers));
  }
  const db = centers.map((f) => {
    let v = g.tilt * Math.log2(f / 1000);
    // Low shelf centred ~80 Hz, air shelf centred ~10 kHz (smooth logistic transitions)
    const lowW = 1 / (1 + Math.pow(f / 90, 2));
    const airW = 1 / (1 + Math.pow(9000 / f, 2.5));
    v += g.lowBoost * lowW + g.airBoost * airW;
    return v;
  });
  return normalizeCurve(centers, db);
}

/**
 * Analyse an AudioBuffer (or AudioBuffer-like object).
 * @returns {object} metrics
 */
export function analyzeMixBuffer(buffer) {
  const ps = averagePowerSpectrum(buffer, 8192);
  const tob = thirdOctaveBands(ps.power, ps.binHz);
  const smoothed = smoothArray(tob.db, 1);
  const loud = new LUFSMeter(buffer.sampleRate).analyzeBuffer(buffer);
  return {
    sampleRate: buffer.sampleRate,
    duration: buffer.length / buffer.sampleRate,
    centers: tob.centers,
    thirdOctaveDb: Array.from(smoothed),
    normalizedCurve: Array.from(normalizeCurve(tob.centers, smoothed)),
    bands: bandEnergies(ps.power, ps.binHz),
    tilt: spectralTilt(tob.centers, smoothed),
    crestDb: crestFactorDb(buffer),
    correlation: stereoCorrelation(buffer),
    sideMidDb: sideToMidDb(buffer),
    integratedLUFS: loud.integratedLUFS,
    shortTermMaxLUFS: loud.shortTermMaxLUFS,
    truePeakDb: loud.truePeakDb
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "-inf");

/** Average deviation of the measured curve vs target over a frequency range. */
function rangeDeviation(centers, measured, target, lo, hi) {
  let s = 0;
  let n = 0;
  for (let i = 0; i < centers.length; i++) {
    if (centers[i] >= lo && centers[i] <= hi) { s += measured[i] - target[i]; n++; }
  }
  return n ? s / n : 0;
}

/**
 * Map a frequency region to the master EQ band that best controls it.
 * Master bands: 0 HPF, 1 Low Shelf, 2 Low Mid, 3 High Mid, 4 Presence, 5 Air Shelf.
 */
const REGION_TO_EQ_BAND = [
  { key: "low", label: "Low end", lo: 30, hi: 120, band: 1, bandName: "Low Shelf" },
  { key: "lowmid", label: "Low-mids", lo: 150, hi: 450, band: 2, bandName: "Low Mid" },
  { key: "mid", label: "Mids", lo: 500, hi: 1800, band: 3, bandName: "High Mid" },
  { key: "presence", label: "Presence", lo: 2500, hi: 6000, band: 4, bandName: "Presence" },
  { key: "air", label: "Air / highs", lo: 8000, hi: 18000, band: 5, bandName: "Air Shelf" }
];

/**
 * Generate suggestion cards from metrics.
 * Action schema (interpreted by the UI):
 *   { type: "eqBand", band, gainDelta }           relative gain change on master EQ band
 *   { type: "eqBandSet", band, patch }            absolute patch
 *   { type: "limiter", patch }                    limiter params
 *   { type: "output", deltaDb }                   master output gain
 *   { type: "imager", width }
 *   { type: "mbBand", band, patch }               multiband compressor band
 *   { type: "saturator", patch }
 *
 * @param {object} m metrics from analyzeMixBuffer
 * @param {string} genreKey
 * @param {object} currentState master state (captureSessionState().master)
 * @returns {Array<object>} suggestions
 */
export function generateSuggestions(m, genreKey, currentState = {}) {
  const g = GENRE_TARGETS[genreKey] || GENRE_TARGETS.streaming;
  const target = genreTargetCurve(genreKey, m.centers);
  const measured = m.normalizedCurve;
  const out = [];

  // --- Tonal balance per region -------------------------------------------------
  for (const region of REGION_TO_EQ_BAND) {
    const dev = rangeDeviation(m.centers, measured, target, region.lo, region.hi);
    if (Math.abs(dev) < 1.5) continue;
    const correction = clamp(-dev * 0.6, -4, 4); // partial correction, conservative
    const tooMuch = dev > 0;
    out.push({
      id: "eq-" + region.key,
      category: "EQ",
      severity: Math.abs(dev) > 4 ? "high" : "medium",
      title: region.label + (tooMuch ? " is heavy" : " is light") + " vs " + g.name,
      detail: region.label + " sits " + fmt(Math.abs(dev)) + " dB " + (tooMuch ? "above" : "below") +
        " the " + g.name + " target curve. Suggest " + (correction > 0 ? "+" : "") + fmt(correction) +
        " dB on the master " + region.bandName + " band.",
      actions: [{ type: "eqBand", band: region.band, gainDelta: Math.round(correction * 10) / 10 }]
    });
  }

  // --- Spectral tilt -------------------------------------------------------------
  const tiltDev = m.tilt - g.tilt;
  if (Math.abs(tiltDev) > 1.0) {
    const dark = tiltDev < 0;
    out.push({
      id: "tilt",
      category: "Tone",
      severity: "low",
      title: dark ? "Overall balance is darker than target" : "Overall balance is brighter than target",
      detail: "Measured spectral slope " + fmt(m.tilt, 2) + " dB/oct vs target " + fmt(g.tilt, 2) +
        " dB/oct. A gentle " + (dark ? "high-shelf lift" : "high-shelf cut") + " of " +
        fmt(clamp(-tiltDev * 0.8, -2.5, 2.5)) + " dB would move the tilt toward " + g.name + ".",
      actions: [{ type: "eqBand", band: 5, gainDelta: Math.round(clamp(-tiltDev * 0.8, -2.5, 2.5) * 10) / 10 }]
    });
  }

  // --- Sub rumble ----------------------------------------------------------------
  const subIdx = m.centers.findIndex((c) => c >= 25);
  if (subIdx >= 0 && m.bands.find((b) => b.name === "Sub") && genreKey === "podcast") {
    out.push({
      id: "rumble",
      category: "EQ",
      severity: "medium",
      title: "Remove low-frequency rumble for speech",
      detail: "Voice content benefits from a high-pass around 80 Hz to remove handling noise and rumble.",
      actions: [{ type: "eqBandSet", band: 0, patch: { frequency: 80, enabled: true } }]
    });
  }

  // --- Loudness ------------------------------------------------------------------
  const lim = currentState.limiter || { driveDb: 0, ceilingDb: -1 };
  if (m.integratedLUFS > -69) {
    const diff = g.lufs - m.integratedLUFS; // positive => needs to be louder
    if (Math.abs(diff) > g.lufsTolerance) {
      if (diff > 0) {
        const driveAdd = clamp(diff, 0, 8);
        out.push({
          id: "loudness-up",
          category: "Loudness",
          severity: diff > 4 ? "high" : "medium",
          title: "Quieter than " + g.name + " target",
          detail: "Integrated loudness is " + fmt(m.integratedLUFS) + " LUFS; target " + fmt(g.lufs) +
            " LUFS (" + fmt(diff) + " LU short). Increase limiter drive by " + fmt(driveAdd) + " dB.",
          actions: [{ type: "limiter", patch: { driveDb: clamp((lim.driveDb || 0) + driveAdd, -12, 18) } }]
        });
      } else {
        out.push({
          id: "loudness-down",
          category: "Loudness",
          severity: "medium",
          title: "Louder than " + g.name + " target",
          detail: "Integrated loudness is " + fmt(m.integratedLUFS) + " LUFS; target " + fmt(g.lufs) +
            " LUFS. Reduce level by " + fmt(-diff) + " dB to recover dynamics and avoid codec clipping.",
          actions: (lim.driveDb || 0) > 0.5
            ? [{ type: "limiter", patch: { driveDb: clamp(lim.driveDb + diff, -12, 18) } }]
            : [{ type: "output", deltaDb: Math.round(diff * 10) / 10 }]
        });
      }
    } else {
      out.push({
        id: "loudness-ok",
        category: "Loudness",
        severity: "ok",
        title: "Loudness is on target",
        detail: "Integrated " + fmt(m.integratedLUFS) + " LUFS is within ±" + g.lufsTolerance + " LU of the " + g.name + " target (" + fmt(g.lufs) + " LUFS).",
        actions: []
      });
    }
  }

  // --- True peak -----------------------------------------------------------------
  if (m.truePeakDb > g.truePeak + 0.1) {
    out.push({
      id: "truepeak",
      category: "Peaks",
      severity: m.truePeakDb > -0.1 ? "high" : "medium",
      title: "True peak exceeds " + fmt(g.truePeak) + " dBTP",
      detail: "Measured true peak " + fmt(m.truePeakDb, 2) + " dBTP. Lower the limiter ceiling to " +
        fmt(g.truePeak) + " dBTP to protect against intersample clipping after lossy encoding.",
      actions: [{ type: "limiter", patch: { ceilingDb: g.truePeak, bypass: false } }]
    });
  }

  // --- Dynamics / crest factor ---------------------------------------------------
  const [cLo, cHi] = g.crest;
  if (m.crestDb < cLo) {
    out.push({
      id: "crest-low",
      category: "Dynamics",
      severity: "medium",
      title: "Mix is heavily compressed (low crest factor)",
      detail: "Crest factor " + fmt(m.crestDb) + " dB is below the " + g.name + " window (" + cLo + "–" + cHi +
        " dB). Ease multiband ratios and reduce limiter drive to restore punch.",
      actions: [
        { type: "mbBand", band: 0, patch: { ratio: 1.8 } },
        { type: "mbBand", band: 1, patch: { ratio: 1.6 } },
        { type: "mbBand", band: 2, patch: { ratio: 1.5 } },
        { type: "limiter", patch: { driveDb: clamp((lim.driveDb || 0) - 1.5, -12, 18) } }
      ]
    });
  } else if (m.crestDb > cHi) {
    out.push({
      id: "crest-high",
      category: "Dynamics",
      severity: "low",
      title: "Very dynamic mix (high crest factor)",
      detail: "Crest factor " + fmt(m.crestDb) + " dB exceeds the " + g.name + " window (" + cLo + "–" + cHi +
        " dB). Moderate multiband compression will even out level jumps.",
      actions: [
        { type: "mbBand", band: 0, patch: { threshold: -20, ratio: 3 } },
        { type: "mbBand", band: 1, patch: { threshold: -18, ratio: 2.5 } }
      ]
    });
  }

  // --- Stereo image --------------------------------------------------------------
  const [kLo, kHi] = g.correlation;
  if (m.correlation < 0) {
    out.push({
      id: "phase",
      category: "Stereo",
      severity: "high",
      title: "Negative stereo correlation (phase issue)",
      detail: "L/R correlation is " + fmt(m.correlation, 2) + ". The mix may lose low end or disappear in mono. Narrow the stereo image and check polarity.",
      actions: [{ type: "imager", width: 0.8 }]
    });
  } else if (m.correlation < kLo) {
    out.push({
      id: "too-wide",
      category: "Stereo",
      severity: "medium",
      title: "Stereo image is very wide",
      detail: "Correlation " + fmt(m.correlation, 2) + " is below the " + g.name + " window (" + kLo + "–" + kHi + "). Reduce width slightly for mono compatibility.",
      actions: [{ type: "imager", width: 0.9 }]
    });
  } else if (m.correlation > kHi && genreKey !== "podcast") {
    out.push({
      id: "too-narrow",
      category: "Stereo",
      severity: "low",
      title: "Stereo image is narrow",
      detail: "Correlation " + fmt(m.correlation, 2) + " (side/mid " + fmt(m.sideMidDb) + " dB). A modest width increase to 115% can add spaciousness.",
      actions: [{ type: "imager", width: 1.15 }]
    });
  }

  const order = { high: 0, medium: 1, low: 2, ok: 3 };
  out.sort((a, b) => order[a.severity] - order[b.severity]);
  return out;
}

/**
 * Apply declarative suggestion actions to the engine. Does NOT touch history; callers wrap
 * this in history.commit() so the whole suggestion becomes one undo step.
 */
export function applySuggestionActions(engine, actions) {
  for (const a of actions || []) {
    switch (a.type) {
      case "eqBand": {
        const cur = engine.masterEQ.bandConfigs[a.band];
        if (cur) engine.masterEQ.setBand(a.band, { gain: clamp(cur.gain + a.gainDelta, -15, 15), enabled: true });
        break;
      }
      case "eqBandSet":
        engine.masterEQ.setBand(a.band, a.patch);
        break;
      case "limiter":
        engine.masterLimiter.setParams(a.patch);
        break;
      case "output":
        engine.setMasterVolume(engine.masterVolumeDb + a.deltaDb);
        break;
      case "imager":
        engine.masterImager.setWidth(a.width);
        break;
      case "mbBand":
        engine.masterMultiband.setBand(a.band, a.patch);
        break;
      case "saturator":
        engine.masterSaturator.setParams(a.patch);
        break;
      default:
        console.warn("Unknown suggestion action", a);
    }
  }
}

/**
 * High-level assistant: offline render -> analysis -> suggestions.
 */
export class MixAssistant {
  constructor(engine) {
    this.engine = engine;
    this.genre = "streaming";
    this.lastMetrics = null;
    this.lastSuggestions = [];
  }

  setGenre(key) {
    if (GENRE_TARGETS[key]) this.genre = key;
  }

  async analyze() {
    if (this.engine.tracks.length === 0) throw new Error("Load tracks or the Demo Session first.");
    const buf = await this.engine.renderOffline();
    this.lastMetrics = analyzeMixBuffer(buf);
    return this.lastMetrics;
  }

  suggest(currentMasterState) {
    if (!this.lastMetrics) return [];
    this.lastSuggestions = generateSuggestions(this.lastMetrics, this.genre, currentMasterState || {});
    return this.lastSuggestions;
  }
}
