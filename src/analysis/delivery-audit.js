/**
 * AetherMix Pro v1.6 — Delivery Spec Compliance PASS/FAIL Audit &
 * Signal Priority Hierarchy Audit (BP-4).
 *
 * Citations:
 *   - ITU-R BS.1770-4 / EBU R128 / AES TD1008 streaming & broadcast delivery specs
 *   - Universal AI DAW DeepMind Audio Research Blueprint §3 (Signal Priority Hierarchy)
 */

import { LUFSMeter, computeTruePeak4x } from "../metering.js";
import { stereoCorrelation } from "../analysis.js";
import { normalizeAndVerifyBuffer } from "../exporter.js";

export const DELIVERY_PROFILES = Object.freeze({
  spotify: {
    id: "spotify",
    name: "Spotify Streaming",
    lufsMin: -15.5,
    lufsMax: -13.0,
    lufsTarget: -14.0,
    truePeakMaxDbtp: -1.0,
    lraMin: 4.0,
    lraMax: 14.0,
    minCorrelation: 0.0,
    crestMinDb: 6.0,
  },
  apple_music: {
    id: "apple_music",
    name: "Apple Music (Sound Check)",
    lufsMin: -17.0,
    lufsMax: -15.0,
    lufsTarget: -16.0,
    truePeakMaxDbtp: -1.0,
    lraMin: 5.0,
    lraMax: 16.0,
    minCorrelation: 0.0,
    crestMinDb: 7.0,
  },
  youtube: {
    id: "youtube",
    name: "YouTube Loudness",
    lufsMin: -15.5,
    lufsMax: -13.0,
    lufsTarget: -14.0,
    truePeakMaxDbtp: -1.0,
    lraMin: 4.0,
    lraMax: 15.0,
    minCorrelation: 0.0,
    crestMinDb: 6.0,
  },
  broadcast_r128: {
    id: "broadcast_r128",
    name: "Broadcast EBU R128",
    lufsMin: -24.0,
    lufsMax: -22.0,
    lufsTarget: -23.0,
    truePeakMaxDbtp: -1.0,
    lraMin: 5.0,
    lraMax: 18.0,
    minCorrelation: 0.1,
    crestMinDb: 8.0,
  },
  club: {
    id: "club",
    name: "Club / DJ Master",
    lufsMin: -10.5,
    lufsMax: -7.5,
    lufsTarget: -9.0,
    truePeakMaxDbtp: -0.3,
    lraMin: 3.0,
    lraMax: 10.0,
    minCorrelation: 0.2,
    crestMinDb: 5.0,
  },
  vinyl: {
    id: "vinyl",
    name: "Vinyl Pre-Master",
    lufsMin: -16.5,
    lufsMax: -12.0,
    lufsTarget: -14.0,
    truePeakMaxDbtp: -1.5,
    lraMin: 6.0,
    lraMax: 16.0,
    minCorrelation: 0.25,
    crestMinDb: 8.0,
  },
});

function validateDeliveryBuffer(buffer) {
  if (!buffer || !Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0 ||
      !Number.isInteger(buffer.length) || buffer.length <= 0 ||
      !Number.isInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 ||
      typeof buffer.getChannelData !== "function") {
    throw new Error("No audio is available to audit.");
  }
  let audible = false;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    if (!data || data.length !== buffer.length) throw new Error("The rendered audio is incomplete.");
    for (let i = 0; i < data.length; i++) {
      if (!Number.isFinite(data[i])) throw new Error("The rendered audio contains invalid samples.");
      if (data[i] !== 0) audible = true;
    }
  }
  if (!audible) throw new Error("The rendered audio is silent.");
}

/** Measure the rendered master after applying the same processing as audio export. */
export async function renderDeliveryMetrics(engine, exportOptions = {}) {
  if (!engine || !Array.isArray(engine.tracks) || !engine.tracks.some((t) => t && t.buffer)) {
    throw new Error("Add a track or load the demo before running the audit.");
  }
  const rendered = await engine.renderOffline();
  validateDeliveryBuffer(rendered);
  const { buffer } = normalizeAndVerifyBuffer(rendered, {
    normalize: Boolean(exportOptions.normalize),
    targetLUFS: Number.isFinite(exportOptions.targetLUFS) ? exportOptions.targetLUFS : -14,
    ceilingDb: typeof engine.masterLimiter?.ceilingDb === "number" ? engine.masterLimiter.ceilingDb : -1.0,
    enforceCeiling: true,
  });
  validateDeliveryBuffer(buffer);

  const loudness = new LUFSMeter(buffer.sampleRate).analyzeBuffer(buffer);
  let peak = 0;
  let sum = 0;
  let truePeakDbtp = -Infinity;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    truePeakDbtp = Math.max(truePeakDbtp, computeTruePeak4x(data).dbTP);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
  }
  const rms = Math.sqrt(sum / (buffer.length * buffer.numberOfChannels));
  return {
    integratedLufs: loudness.integratedLUFS,
    truePeakDbtp,
    lraLu: loudness.lraLU,
    minCorrelation: stereoCorrelation(buffer),
    crestDb: 20 * Math.log10(peak / rms),
  };
}

/**
 * Audit measured loudness, true-peak, LRA, phase correlation, and crest factor
 * against a target delivery profile, returning explicit per-rule PASS/FAIL verdicts.
 */
export function auditDeliveryCompliance(metrics = {}, profileId = "spotify") {
  metrics = metrics || {};
  const profile = DELIVERY_PROFILES[profileId] || DELIVERY_PROFILES.spotify;
  const rules = [];

  if (Number.isFinite(metrics.integratedLufs)) {
    const v = metrics.integratedLufs;
    const pass = v >= profile.lufsMin && v <= profile.lufsMax;
    const delta = v - profile.lufsTarget;
    rules.push({
      id: "lufs",
      label: "Integrated Loudness",
      actual: v.toFixed(1) + " LUFS",
      target: profile.lufsMin.toFixed(1) + " to " + profile.lufsMax.toFixed(1) + " LUFS",
      pass,
      delta,
      recommendation: pass
        ? "Within target loudness window."
        : (delta > 0
          ? "Reduce master drive/gain by ~" + Math.abs(delta).toFixed(1) + " dB."
          : "Raise master makeup/limiter input by ~" + Math.abs(delta).toFixed(1) + " dB."),
    });
  }

  if (Number.isFinite(metrics.truePeakDbtp)) {
    const v = metrics.truePeakDbtp;
    const pass = v <= profile.truePeakMaxDbtp + 0.05;
    const delta = v - profile.truePeakMaxDbtp;
    rules.push({
      id: "truePeak",
      label: "True Peak (4x ITU-R BS.1770)",
      actual: v.toFixed(2) + " dBTP",
      target: "<= " + profile.truePeakMaxDbtp.toFixed(1) + " dBTP",
      pass,
      delta,
      recommendation: pass
        ? "Safe inter-sample headroom for lossy codecs."
        : "Lower True-Peak Limiter ceiling to " + profile.truePeakMaxDbtp.toFixed(1) + " dBTP.",
    });
  }

  if (Number.isFinite(metrics.lraLu)) {
    const v = metrics.lraLu;
    const pass = v >= profile.lraMin && v <= profile.lraMax;
    rules.push({
      id: "lra",
      label: "Loudness Range (LRA)",
      actual: v.toFixed(1) + " LU",
      target: profile.lraMin.toFixed(1) + " to " + profile.lraMax.toFixed(1) + " LU",
      pass,
      delta: v < profile.lraMin ? v - profile.lraMin : (v > profile.lraMax ? v - profile.lraMax : 0),
      recommendation: pass
        ? "Macro-dynamics fit target playback environment."
        : (v < profile.lraMin ? "Ease bus/master compression to restore dynamics." : "Add gentle bus glue or upward compression to tighten LRA."),
    });
  }

  if (Number.isFinite(metrics.minCorrelation)) {
    const v = metrics.minCorrelation;
    const pass = v >= profile.minCorrelation;
    rules.push({
      id: "correlation",
      label: "Stereo Phase Correlation",
      actual: v.toFixed(2),
      target: ">= " + profile.minCorrelation.toFixed(2),
      pass,
      delta: v - profile.minCorrelation,
      recommendation: pass
        ? "Mono-compatible stereo image."
        : "Check M/S width, mono-maker below 120 Hz, or run BP-2 phase alignment.",
    });
  }

  if (Number.isFinite(metrics.crestDb)) {
    const v = metrics.crestDb;
    const pass = v >= profile.crestMinDb;
    rules.push({
      id: "crest",
      label: "Crest Factor (Peak-to-RMS)",
      actual: v.toFixed(1) + " dB",
      target: ">= " + profile.crestMinDb.toFixed(1) + " dB",
      pass,
      delta: v - profile.crestMinDb,
      recommendation: pass
        ? "Healthy transient punch."
        : "Master is over-limited; back off clipper/limiter drive.",
    });
  }

  const required = [
    ["lufs", "Integrated Loudness", profile.lufsMin.toFixed(1) + " to " + profile.lufsMax.toFixed(1) + " LUFS"],
    ["truePeak", "True Peak (4x ITU-R BS.1770)", "<= " + profile.truePeakMaxDbtp.toFixed(1) + " dBTP"],
    ["lra", "Loudness Range (LRA)", profile.lraMin.toFixed(1) + " to " + profile.lraMax.toFixed(1) + " LU"],
    ["correlation", "Stereo Phase Correlation", ">= " + profile.minCorrelation.toFixed(2)],
    ["crest", "Crest Factor (Peak-to-RMS)", ">= " + profile.crestMinDb.toFixed(1) + " dB"],
  ];
  for (const [id, label, target] of required) {
    if (!rules.some((r) => r.id === id)) {
      rules.push({
        id, label, actual: "Unavailable", target, pass: false, delta: null,
        recommendation: "A valid measurement is required. Render the mix and run the audit again.",
      });
    }
  }

  const passCount = rules.filter((r) => r.pass).length;
  const failCount = rules.length - passCount;
  return {
    profile,
    passed: failCount === 0 && rules.length > 0,
    passCount,
    failCount,
    rules,
  };
}

/**
 * BP-4 — 8-Stage Causal Signal Priority Hierarchy (universal_ai_daw_blueprint.md §3).
 */
export const SIGNAL_PRIORITY_STAGES = Object.freeze([
  { stage: 1, name: "Cleanup & Repair", types: ["hpf", "repair", "declick", "declip", "denoise", "gate"] },
  { stage: 2, name: "Subtractive EQ", types: ["eq", "dyneq", "linphase"] },
  { stage: 3, name: "Dynamic Control", types: ["comp", "fetcomp", "optocomp", "varimu", "deesser", "transient", "mbsidechain"] },
  { stage: 4, name: "Harmonic Color", types: ["saturation", "tape", "console", "wavefolder", "exciter"] },
  { stage: 5, name: "Additive EQ / Tilt", types: ["tilt", "pultec", "air"] },
  { stage: 6, name: "Spatial & Time FX", types: ["reverb", "delay", "chorus", "widener", "stereo", "binaural"] },
  { stage: 7, name: "Bus Glue", types: ["buscomp", "glue", "multiband"] },
  { stage: 8, name: "Master Limiting / Clipping", types: ["clipper", "limiter", "tplimiter", "dither"] },
]);

function stageForType(type) {
  const key = String(type || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const s of SIGNAL_PRIORITY_STAGES) {
    if (s.types.includes(key)) return s;
  }
  return { stage: 4, name: "General DSP", types: [key] };
}

/**
 * Audit an ordered insert or master processor chain against the 8-stage
 * Signal Priority Hierarchy, reporting inversions and a suggested causal ordering.
 *
 * @param {string[]} chainTypes
 */
export function auditSignalHierarchy(chainTypes = []) {
  const mapped = chainTypes.map((type, index) => ({
    type,
    index,
    ...stageForType(type),
  }));

  const violations = [];
  for (let i = 0; i < mapped.length - 1; i++) {
    for (let j = i + 1; j < mapped.length; j++) {
      if (mapped[i].stage > mapped[j].stage) {
        violations.push({
          before: mapped[i].type,
          beforeStage: mapped[i].stage,
          after: mapped[j].type,
          afterStage: mapped[j].stage,
          message: mapped[i].type + " (Stage " + mapped[i].stage + ": " + mapped[i].name +
            ") precedes " + mapped[j].type + " (Stage " + mapped[j].stage + ": " + mapped[j].name + ").",
        });
      }
    }
  }

  const suggestedOrder = [...mapped]
    .sort((a, b) => a.stage - b.stage || a.index - b.index)
    .map((m) => m.type);

  return {
    passed: violations.length === 0,
    violations,
    suggestedOrder,
  };
}
