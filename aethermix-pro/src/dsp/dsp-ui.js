/**
 * AetherMix Pro v1.3 — UI for the mastering DSP processors.
 *
 *  - Master "Mastering DSP" panel with one dark card per processor (glue/upward compressor,
 *    de-esser, transient shaper, tape/tube, harmonic exciter, mid/side utility, clipper),
 *    each with an enable switch, parameter controls and a gain-reduction / activity meter.
 *  - Track insert integration: adds the new processors to every insert "add" menu and renders
 *    their inline parameter editors inside the insert slots.
 *
 * The module is loaded from ui.js and never edits existing DOM handlers; it augments the
 * rendered insert lists with a MutationObserver and delegates its own control events.
 */

import { engine, hooks } from "../ui.js";
import {
  DSP_INSERT_TYPES,
  DSP_LABELS,
  MASTER_DSP_ORDER,
  installMasterDsp,
  isDspInsertType
} from "./dsp-host.js";

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ *
 * Control descriptors
 * ------------------------------------------------------------------ */

function pct(v) { return Math.round(v * 100) + "%"; }
function db(v) { return (v > 0 ? "+" : "") + v.toFixed(1) + " dB"; }
function hz(v) { return v >= 1000 ? (v / 1000).toFixed(2) + " kHz" : Math.round(v) + " Hz"; }
function ms(v) { return v >= 100 ? Math.round(v) + " ms" : v.toFixed(1) + " ms"; }
function signed(v) { return (v > 0 ? "+" : "") + Math.round(v * 100); }

/**
 * kind: "range" | "select" | "check"; fmt: value formatter.
 */
const CONTROLS = {
  clipper: [
    { key: "mode", label: "Mode", kind: "select", options: [["soft", "Soft"], ["hard", "Hard"]] },
    { key: "driveDb", label: "Drive", kind: "range", min: -12, max: 24, step: 0.1, fmt: db },
    { key: "ceilingDb", label: "Ceiling", kind: "range", min: -24, max: 0, step: 0.1, fmt: db },
    { key: "knee", label: "Knee", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "oversample", label: "Oversampling", kind: "select", options: [["1", "1x"], ["2", "2x"], ["4", "4x"]] },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "outputDb", label: "Output", kind: "range", min: -24, max: 12, step: 0.1, fmt: db }
  ],
  deesser: [
    { key: "frequency", label: "Frequency", kind: "range", min: 2000, max: 16000, step: 50, fmt: hz },
    { key: "bandwidth", label: "Detector BW", kind: "range", min: 0.3, max: 4, step: 0.05, fmt: (v) => v.toFixed(2) },
    { key: "thresholdDb", label: "Threshold", kind: "range", min: -60, max: 0, step: 0.5, fmt: db },
    { key: "ratio", label: "Ratio", kind: "range", min: 1, max: 20, step: 0.5, fmt: (v) => v.toFixed(1) + ":1" },
    { key: "rangeDb", label: "Range", kind: "range", min: 0, max: 24, step: 0.5, fmt: db },
    { key: "attackMs", label: "Attack", kind: "range", min: 0.05, max: 50, step: 0.05, fmt: ms },
    { key: "releaseMs", label: "Release", kind: "range", min: 5, max: 500, step: 1, fmt: ms },
    { key: "mode", label: "Band", kind: "select", options: [["split", "Split-band"], ["wideband", "Wideband"]] },
    { key: "listen", label: "Listen (detector)", kind: "check" },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  transient: [
    { key: "attack", label: "Attack", kind: "range", min: -1, max: 1, step: 0.01, fmt: signed },
    { key: "sustain", label: "Sustain", kind: "range", min: -1, max: 1, step: 0.01, fmt: signed },
    { key: "speed", label: "Speed", kind: "select", options: [["fast", "Fast"], ["slow", "Slow"]] },
    { key: "outputDb", label: "Output", kind: "range", min: -24, max: 12, step: 0.1, fmt: db },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  exciter: [
    { key: "frequency", label: "High Band From", kind: "range", min: 800, max: 12000, step: 50, fmt: hz },
    { key: "splitRatio", label: "Air Split", kind: "range", min: 1.5, max: 6, step: 0.1, fmt: (v) => v.toFixed(1) + "x" },
    { key: "drive", label: "Drive", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "amount", label: "Amount", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "curve", label: "Curve", kind: "select", options: [["tube", "Tube"], ["tape", "Tape"], ["bright", "Bright"]] },
    { key: "tone", label: "Air Tone", kind: "range", min: -12, max: 12, step: 0.5, fmt: db },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  tape: [
    { key: "mode", label: "Character", kind: "select", options: [["tape", "Tape"], ["tube", "Tube"]] },
    { key: "drive", label: "Drive", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "bias", label: "Bias", kind: "range", min: -0.5, max: 0.5, step: 0.01, fmt: (v) => v.toFixed(2) },
    { key: "hysteresis", label: "Hysteresis", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "warmth", label: "Head Bump", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "wow", label: "Wow", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "flutter", label: "Flutter", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "wowRate", label: "Wow Rate", kind: "range", min: 0.1, max: 3, step: 0.05, fmt: (v) => v.toFixed(2) + " Hz" },
    { key: "toneHz", label: "HF Loss", kind: "range", min: 2000, max: 20000, step: 100, fmt: hz },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "outputDb", label: "Output", kind: "range", min: -24, max: 12, step: 0.1, fmt: db }
  ],
  midside: [
    { key: "widthLow", label: "Low Width", kind: "range", min: 0, max: 2, step: 0.01, fmt: pct },
    { key: "widthMid", label: "Mid Width", kind: "range", min: 0, max: 2, step: 0.01, fmt: pct },
    { key: "widthHigh", label: "High Width", kind: "range", min: 0, max: 2, step: 0.01, fmt: pct },
    { key: "lowX", label: "Low X-Over", kind: "range", min: 40, max: 1000, step: 5, fmt: hz },
    { key: "highX", label: "High X-Over", kind: "range", min: 500, max: 12000, step: 50, fmt: hz },
    { key: "midGainDb", label: "Mid Gain", kind: "range", min: -24, max: 12, step: 0.1, fmt: db },
    { key: "sideGainDb", label: "Side Gain", kind: "range", min: -24, max: 12, step: 0.1, fmt: db },
    { key: "monoBelowHz", label: "Mono Below", kind: "range", min: 0, max: 500, step: 5, fmt: (v) => (v <= 0 ? "Off" : hz(v)) },
    { key: "monitor", label: "Monitor", kind: "select", options: [["stereo", "Stereo"], ["mid", "Mid solo"], ["side", "Side solo"]] },
    { key: "swap", label: "Swap L/R", kind: "check" }
  ],
  glue: [
    { key: "mode", label: "Mode", kind: "select", options: [["glue", "Glue (downward)"], ["upward", "Upward"]] },
    { key: "thresholdDb", label: "Threshold", kind: "range", min: -60, max: 0, step: 0.5, fmt: db },
    { key: "ratio", label: "Ratio", kind: "range", min: 1, max: 20, step: 0.5, fmt: (v) => v.toFixed(1) + ":1" },
    { key: "rangeDb", label: "Range", kind: "range", min: 0, max: 24, step: 0.5, fmt: db },
    { key: "attackMs", label: "Attack", kind: "range", min: 0.1, max: 300, step: 0.1, fmt: ms },
    { key: "releaseMs", label: "Release", kind: "range", min: 10, max: 2000, step: 5, fmt: ms },
    { key: "kneeDb", label: "Knee", kind: "range", min: 0, max: 24, step: 0.5, fmt: db },
    { key: "scHpfHz", label: "SC HPF", kind: "range", min: 20, max: 500, step: 5, fmt: (v) => (v <= 20 ? "Off" : hz(v)) },
    { key: "detector", label: "Detector", kind: "select", options: [["rms", "RMS"], ["peak", "Peak"]] },
    { key: "makeupDb", label: "Makeup", kind: "range", min: -12, max: 24, step: 0.1, fmt: db },
    { key: "mix", label: "Parallel Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  fdnreverb: [
    { key: "decaySec", label: "Decay", kind: "range", min: 0.2, max: 6, step: 0.05, fmt: (v) => v.toFixed(2) + " s" },
    { key: "predelayMs", label: "Pre-Delay", kind: "range", min: 0, max: 100, step: 1, fmt: ms },
    { key: "dampingHz", label: "HF Damp", kind: "range", min: 1000, max: 16000, step: 100, fmt: hz },
    { key: "wet", label: "Wet", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  mbsidechain: [
    { key: "sidechainSource", label: "SC Source", kind: "select", options: [["BAND", "Band"], ["WIDE", "Wide"], ["EXT", "External"]] },
    { key: "lowThreshDb", label: "Low Thresh", kind: "range", min: -48, max: 0, step: 0.5, fmt: db },
    { key: "midThreshDb", label: "Mid Thresh", kind: "range", min: -48, max: 0, step: 0.5, fmt: db },
    { key: "highThreshDb", label: "High Thresh", kind: "range", min: -48, max: 0, step: 0.5, fmt: db },
    { key: "ratio", label: "Ratio", kind: "range", min: 1, max: 12, step: 0.5, fmt: (v) => v.toFixed(1) + ":1" },
    { key: "mix", label: "Parallel Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "phaseComp", label: "LR4 Phase Comp", kind: "check" }
  ],
  tptsvf: [
    { key: "mode", label: "Mode", kind: "select", options: [["lp", "TPT LP"], ["hp", "TPT HP"], ["bp", "TPT BP"], ["notch", "TPT Notch"], ["linphase_lp", "LinPhase LP"], ["linphase_hp", "LinPhase HP"]] },
    { key: "cutoffHz", label: "Cutoff", kind: "range", min: 20, max: 18000, step: 10, fmt: hz },
    { key: "q", label: "Resonance Q", kind: "range", min: 0.3, max: 10, step: 0.05, fmt: (v) => v.toFixed(2) }
  ],
  tilteq: [
    { key: "tiltDb", label: "Tilt", kind: "range", min: -6, max: 6, step: 0.1, fmt: db },
    { key: "pivotHz", label: "Pivot", kind: "range", min: 200, max: 4000, step: 10, fmt: hz }
  ],
  expander: [
    { key: "releaseMs", label: "Release", kind: "range", min: 10, max: 1000, step: 1, fmt: ms },
    { key: "thresholdDb", label: "Threshold", kind: "range", min: -60, max: 0, step: 0.5, fmt: db },
    { key: "ratio", label: "Ratio", kind: "range", min: 1, max: 8, step: 0.1, fmt: (v) => v.toFixed(1) + ":1" },
    { key: "rangeDb", label: "Range", kind: "range", min: -60, max: 0, step: 0.5, fmt: db }
  ],
  wavefolder: [
    { key: "shape", label: "Shape", kind: "select", options: [["sine", "Sine ADAA2"], ["triangle", "Triangle"]] },
    { key: "drive", label: "Drive", kind: "range", min: 0.5, max: 8, step: 0.1, fmt: (v) => v.toFixed(1) + "x" },
    { key: "symmetry", label: "Symmetry", kind: "range", min: -0.5, max: 0.5, step: 0.01, fmt: (v) => v.toFixed(2) },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  chorus: [
    { key: "mode", label: "Mode", kind: "select", options: [["chorus", "Chorus"], ["flanger", "Flanger"]] },
    { key: "rateHz", label: "Rate", kind: "range", min: 0.05, max: 8, step: 0.05, fmt: (v) => v.toFixed(2) + " Hz" },
    { key: "depthMs", label: "Depth", kind: "range", min: 0.1, max: 15, step: 0.1, fmt: ms },
    { key: "baseDelayMs", label: "Delay", kind: "range", min: 0.5, max: 25, step: 0.1, fmt: ms },
    { key: "feedback", label: "Feedback", kind: "range", min: -0.85, max: 0.85, step: 0.01, fmt: pct },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  haas: [
    { key: "delayMs", label: "Haas Delay", kind: "range", min: 5, max: 30, step: 0.5, fmt: ms },
    { key: "channel", label: "Delay Side", kind: "select", options: [["R", "Right"], ["L", "Left"]] },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  phaserot: [
    { key: "freqHz", label: "Center Freq", kind: "range", min: 80, max: 4000, step: 10, fmt: hz },
    { key: "q", label: "Q", kind: "range", min: 0.3, max: 5, step: 0.05, fmt: (v) => v.toFixed(2) },
    { key: "stages", label: "Stages", kind: "range", min: 1, max: 4, step: 1, fmt: (v) => String(Math.round(v)) }
  ],
  schroeder: [
    { key: "decay", label: "Decay", kind: "range", min: 0.1, max: 0.95, step: 0.01, fmt: pct },
    { key: "diffusion", label: "Diffusion", kind: "range", min: 0.1, max: 0.85, step: 0.01, fmt: pct },
    { key: "wet", label: "Wet", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  subsynth: [
    { key: "centerHz", label: "Bass Freq", kind: "range", min: 50, max: 150, step: 2, fmt: hz },
    { key: "subAmount", label: "Sub -1 Oct", kind: "range", min: 0, max: 1, step: 0.02, fmt: pct },
    { key: "upperHarmAmount", label: "Upper Harm", kind: "range", min: 0, max: 1, step: 0.02, fmt: pct },
    { key: "monoSub", label: "Mono Sub", kind: "check" },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  consolebus: [
    { key: "model", label: "Console", kind: "select", options: [["neve", "British Neve"], ["ssl", "Modern SSL"], ["api", "American API"], ["tube", "Tube Bus"]] },
    { key: "driveDb", label: "Drive", kind: "range", min: -6, max: 18, step: 0.5, fmt: db },
    { key: "asymmetry", label: "Even Harm", kind: "range", min: 0, max: 1, step: 0.02, fmt: pct },
    { key: "hysteresis", label: "Hysteresis", kind: "range", min: 0, max: 1, step: 0.02, fmt: pct },
    { key: "crosstalkDb", label: "Crosstalk", kind: "range", min: -90, max: -24, step: 1, fmt: db },
    { key: "hfRolloffHz", label: "HF Roll", kind: "range", min: 8000, max: 22000, step: 250, fmt: hz },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  crossfeed: [
    { key: "preset", label: "Model", kind: "select", options: [["bauer", "Bauer (1961)"], ["cmoy", "CMoy"], ["janmeier", "Jan Meier"], ["studio_nearfield", "Studio Nearfield"]] },
    { key: "cutoffHz", label: "Head Shadow", kind: "range", min: 300, max: 2000, step: 10, fmt: hz },
    { key: "feedDb", label: "Crossfeed", kind: "range", min: -18, max: 0, step: 0.5, fmt: db },
    { key: "itdUs", label: "ITD Delay", kind: "range", min: 0, max: 500, step: 10, fmt: (v) => v + " us" },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  specproc: [
    { key: "mode", label: "Mode", kind: "select", options: [["resonance", "Resonance (#93)"], ["duck", "Spectral Duck (#91)"]] },
    { key: "fftSize", label: "FFT Size", kind: "select", options: [["512", "512 (10.7ms)"], ["1024", "1024 (21.3ms)"]] },
    { key: "thresholdDb", label: "Threshold", kind: "range", min: -54, max: 0, step: 0.5, fmt: db },
    { key: "ratio", label: "Ratio", kind: "range", min: 1.2, max: 16, step: 0.2, fmt: (v) => v.toFixed(1) + ":1" },
    { key: "maxCutDb", label: "Max Cut", kind: "range", min: 0, max: 30, step: 0.5, fmt: db },
    { key: "minFreqHz", label: "Min Freq", kind: "range", min: 40, max: 4000, step: 20, fmt: hz },
    { key: "maxFreqHz", label: "Max Freq", kind: "range", min: 1000, max: 18000, step: 100, fmt: hz },
    { key: "smoothing", label: "Smooth", kind: "range", min: 0, max: 0.9, step: 0.05, fmt: pct },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  linphaseeq: [
    { key: "taps", label: "FIR Taps", kind: "select", options: [["63", "63 (31 smp)"], ["127", "127 (63 smp)"], ["255", "255 (127 smp)"]] },
    { key: "lowGainDb", label: "Low Gain", kind: "range", min: -12, max: 12, step: 0.25, fmt: db },
    { key: "lowFreqHz", label: "Low Freq", kind: "range", min: 40, max: 400, step: 5, fmt: hz },
    { key: "midGainDb", label: "Mid Gain", kind: "range", min: -12, max: 12, step: 0.25, fmt: db },
    { key: "midFreqHz", label: "Mid Freq", kind: "range", min: 200, max: 6000, step: 20, fmt: hz },
    { key: "midQ", label: "Mid Q", kind: "range", min: 0.3, max: 8, step: 0.1, fmt: (v) => v.toFixed(1) },
    { key: "highGainDb", label: "High Gain", kind: "range", min: -12, max: 12, step: 0.25, fmt: db },
    { key: "highFreqHz", label: "High Freq", kind: "range", min: 2000, max: 14000, step: 100, fmt: hz },
    { key: "mix", label: "Mix", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  harmnotch: [
    { key: "fundamentalHz", label: "Fundamental", kind: "range", min: 30, max: 6000, step: 1, fmt: hz },
    { key: "harmonics", label: "Harmonics", kind: "range", min: 1, max: 16, step: 1, fmt: (v) => String(Math.round(v)) },
    { key: "q", label: "Notch Q", kind: "range", min: 2, max: 40, step: 0.5, fmt: (v) => v.toFixed(1) },
    { key: "depth", label: "Depth", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ],
  sub80bus: [
    { key: "crossoverHz", label: "Crossover", kind: "range", min: 45, max: 140, step: 1, fmt: hz },
    { key: "subDriveDb", label: "Sub Drive", kind: "range", min: -6, max: 12, step: 0.25, fmt: db },
    { key: "punchMix", label: "Parallel Punch", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "monoSub", label: "Mono Sub", kind: "checkbox" }
  ],
  stembuslim: [
    { key: "ceilingDb", label: "Ceiling", kind: "range", min: -12, max: -0.1, step: 0.1, fmt: db },
    { key: "driveDb", label: "Drive", kind: "range", min: -12, max: 18, step: 0.25, fmt: db },
    { key: "releaseMs", label: "Release", kind: "range", min: 10, max: 500, step: 5, fmt: ms },
    { key: "linkStereo", label: "Stereo Link", kind: "checkbox" }
  ],
  msdynimager: [
    { key: "lowWidth", label: "Low Width", kind: "range", min: 0, max: 2, step: 0.05, fmt: pct },
    { key: "midWidth", label: "Mid Width", kind: "range", min: 0, max: 2, step: 0.05, fmt: pct },
    { key: "highWidth", label: "High Width", kind: "range", min: 0, max: 2, step: 0.05, fmt: pct },
    { key: "sideDynThresholdDb", label: "Side Dyn Thresh", kind: "range", min: -48, max: 0, step: 1, fmt: db },
    { key: "sideDynMaxCutDb", label: "Side Max Cut", kind: "range", min: 0, max: 18, step: 0.5, fmt: db }
  ],
  moorer: [
    { key: "predelayMs", label: "Pre-Delay", kind: "range", min: 0, max: 80, step: 1, fmt: ms },
    { key: "decay", label: "Decay", kind: "range", min: 0.1, max: 0.95, step: 0.01, fmt: pct },
    { key: "damping", label: "HF Damp", kind: "range", min: 0.05, max: 0.9, step: 0.01, fmt: pct },
    { key: "erMix", label: "Early Refl", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct },
    { key: "wet", label: "Wet", kind: "range", min: 0, max: 1, step: 0.01, fmt: pct }
  ]
};

const SUBTITLES = {
  glue: "Bus glue / upward lift, side-chain HPF, parallel mix",
  deesser: "Split-band, band-pass detector, listen",
  transient: "Differential envelope attack & sustain",
  tape: "Hysteresis memory, head bump, wow & flutter",
  exciter: "Presence + air band harmonics",
  midside: "Per-band width, mono maker, M/S solo",
  clipper: "Oversampled soft/hard clip, before the limiter",
  tilteq: "Matched-pivot broad tonal tilt EQ",
  mbsidechain: "3-band LR4 multiband compressor with SC routing"
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/**
 * Render controls for a processor.
 * @param {string} type
 * @param {object} state
 * @param {string} scope "master" or "trackId:insertId"
 */
function controlsHtml(type, state, scope) {
  const defs = CONTROLS[type] || [];
  return defs.map((d) => {
    const v = state[d.key];
    const attr = 'data-dsp-scope="' + escapeHtml(scope) + '" data-dsp-type="' + type + '" data-dsp-key="' + d.key + '"';
    if (d.kind === "select") {
      const opts = d.options.map(([val, lab]) => '<option value="' + val + '"' + (String(v) === val ? " selected" : "") + ">" + lab + "</option>").join("");
      return '<label class="dsp-ctl"><span>' + d.label + "</span><select " + attr + ">" + opts + "</select></label>";
    }
    if (d.kind === "check") {
      return '<label class="dsp-ctl dsp-check"><input type="checkbox" ' + (v ? "checked" : "") + " " + attr + "><span>" + d.label + "</span></label>";
    }
    const val = typeof v === "number" ? v : Number(d.min);
    return '<label class="dsp-ctl"><span>' + d.label + ' <b class="dsp-val" data-dsp-val="' + escapeHtml(scope) + "|" + d.key + '">' + d.fmt(val) + "</b></span>" +
      '<input type="range" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '" value="' + val + '" ' + attr + "></label>";
  }).join("");
}

function readControl(el) {
  const key = el.dataset.dspKey;
  const type = el.dataset.dspType;
  const def = (CONTROLS[type] || []).find((d) => d.key === key);
  if (!def) return null;
  if (def.kind === "check") return { [key]: el.checked };
  if (def.kind === "select") return { [key]: key === "oversample" ? Number(el.value) : el.value };
  return { [key]: Number(el.value) };
}

/* ------------------------------------------------------------------ *
 * Styles (scoped, injected so the shared stylesheet stays untouched)
 * ------------------------------------------------------------------ */

const CSS = [
  ".dsp-master-panel .dsp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }",
  ".dsp-card { background: linear-gradient(180deg, #171c26 0%, #11151d 100%); border: 1px solid #262e3d; border-radius: 8px; padding: 8px 10px 10px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.03); }",
  ".dsp-card.is-on { border-color: #2f6f8f; box-shadow: 0 0 0 1px rgba(0, 210, 255, 0.18), inset 0 1px 0 rgba(255,255,255,0.04); }",
  ".dsp-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 2px; }",
  ".dsp-card-head .dsp-name { font-weight: 600; font-size: 12.5px; letter-spacing: 0.02em; color: #e6edf7; }",
  ".dsp-card .dsp-sub { font-size: 10.5px; color: #7d8aa0; margin-bottom: 6px; }",
  ".dsp-enable { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: #9fb0c7; cursor: pointer; }",
  ".dsp-controls { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 10px; }",
  ".dsp-ctl { display: flex; flex-direction: column; gap: 2px; font-size: 10.5px; color: #9aa8bd; min-width: 0; }",
  ".dsp-ctl span { display: flex; justify-content: space-between; gap: 4px; white-space: nowrap; }",
  ".dsp-ctl .dsp-val { color: #00d2ff; font-weight: 500; font-variant-numeric: tabular-nums; }",
  ".dsp-ctl input[type=range] { width: 100%; height: 14px; accent-color: #00d2ff; margin: 0; }",
  ".dsp-ctl select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; font-size: 11px; padding: 1px 4px; }",
  ".dsp-check { flex-direction: row; align-items: center; gap: 6px; }",
  ".dsp-meter { height: 4px; background: #0a0d12; border-radius: 2px; margin-top: 7px; overflow: hidden; position: relative; }",
  ".dsp-meter > i { position: absolute; top: 0; bottom: 0; right: 0; width: 0%; background: linear-gradient(90deg, #ff9f1c, #ff4d6d); }",
  ".dsp-meter.up > i { background: linear-gradient(90deg, #2ee59d, #00d2ff); right: auto; left: 0; }",
  ".dsp-badge-kind { font-size: 10px; color: #6f7d93; font-weight: 400; }",
  ".insert-params .dsp-controls { grid-template-columns: 1fr; gap: 3px; }",
  ".insert-params .dsp-ctl { font-size: 10px; }"
].join("\n");

function injectStyles() {
  if ($("dspStyles")) return;
  const style = document.createElement("style");
  style.id = "dspStyles";
  style.textContent = CSS;
  document.head.appendChild(style);
}

/* ------------------------------------------------------------------ *
 * Master panel
 * ------------------------------------------------------------------ */

let rack = null;

function buildMasterPanel() {
  if ($("dspMasterPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;
  const section = document.createElement("section");
  section.className = "panel dsp-master-panel";
  section.id = "dspMasterPanel";
  section.innerHTML =
    '<div class="panel-header">' +
    '<h2>Mastering DSP <span class="dsp-badge-kind" id="dspKindBadge"></span></h2>' +
    '<span class="muted-label">Glue &rarr; De-Ess &rarr; Transient &rarr; Tape &rarr; Exciter &rarr; M/S &rarr; Clipper &rarr; Limiter</span>' +
    "</div>" +
    '<div class="dsp-grid" id="dspMasterGrid"></div>';
  mainCol.appendChild(section);
  renderMasterCards();
}

function renderMasterCards() {
  const grid = $("dspMasterGrid");
  if (!grid || !rack) return;
  grid.innerHTML = MASTER_DSP_ORDER.map((type) => {
    const st = rack.stages[type];
    const state = st.getState();
    const on = !state.bypass;
    return '<div class="dsp-card ' + (on ? "is-on" : "") + '" data-dsp-card="' + type + '">' +
      '<div class="dsp-card-head">' +
      '<span class="dsp-name">' + DSP_LABELS[type] + "</span>" +
      '<label class="dsp-enable"><input type="checkbox" ' + (on ? "checked" : "") + ' data-dsp-scope="master" data-dsp-type="' + type + '" data-dsp-key="__enable"> On</label>' +
      "</div>" +
      '<div class="dsp-sub">' + (SUBTITLES[type] || "") + "</div>" +
      '<div class="dsp-controls">' + controlsHtml(type, state, "master") + "</div>" +
      '<div class="dsp-meter ' + (type === "transient" ? "up" : "") + '" title="Gain change"><i data-dsp-meter="' + type + '"></i></div>' +
      "</div>";
  }).join("");
  updateKindBadge();
}

function updateKindBadge() {
  if (!rack) return;
  const kinds = MASTER_DSP_ORDER.map((t) => rack.stages[t].kind);
  const badge = $("dspKindBadge");
  if (!badge) return;
  badge.textContent = kinds.every((k) => k === "worklet")
    ? "· AudioWorklet"
    : kinds.includes("worklet") ? "· AudioWorklet (partial)" : "· native fallback";
}

/** Update master controls in place (after undo/redo/preset/session load) without losing focus. */
function syncMasterPanel() {
  const grid = $("dspMasterGrid");
  if (!grid || !rack) return;
  for (const type of MASTER_DSP_ORDER) {
    const state = rack.stages[type].getState();
    const card = grid.querySelector('[data-dsp-card="' + type + '"]');
    if (!card) continue;
    card.classList.toggle("is-on", !state.bypass);
    card.querySelectorAll("[data-dsp-key]").forEach((el) => {
      const key = el.dataset.dspKey;
      if (el === document.activeElement && el.type === "range") return;
      if (key === "__enable") {
        el.checked = !state.bypass;
        return;
      }
      if (el.type === "checkbox") el.checked = Boolean(state[key]);
      else el.value = String(state[key]);
      const def = (CONTROLS[type] || []).find((d) => d.key === key);
      const lab = card.querySelector('[data-dsp-val="master|' + key + '"]');
      if (lab && def && def.fmt && typeof state[key] === "number") lab.textContent = def.fmt(state[key]);
    });
  }
  updateKindBadge();
}

function onControlEvent(e) {
  const el = e.target;
  if (!el || !el.dataset || !el.dataset.dspKey) return;
  const scope = el.dataset.dspScope;
  const type = el.dataset.dspType;
  const key = el.dataset.dspKey;
  const patch = key === "__enable" ? { bypass: !el.checked } : readControl(el);
  if (!patch) return;

  if (scope === "master") {
    if (!rack) return;
    rack.setStage(type, patch);
    const card = el.closest(".dsp-card");
    if (card) {
      card.classList.toggle("is-on", !rack.stages[type].bypass);
      const def = (CONTROLS[type] || []).find((d) => d.key === key);
      const lab = card.querySelector('[data-dsp-val="master|' + key + '"]');
      if (lab && def && def.fmt && typeof patch[key] === "number") lab.textContent = def.fmt(patch[key]);
    }
  } else {
    const parts = scope.split(":");
    const tr = engine.tracks.find((t) => t.id === parts[0]);
    if (!tr) return;
    tr.updateInsertParams(parts[1], patch);
    const def = (CONTROLS[type] || []).find((d) => d.key === key);
    const host = el.closest(".insert-params");
    const lab = host ? host.querySelector('[data-dsp-val="' + scope + "|" + key + '"]') : null;
    if (lab && def && def.fmt && typeof patch[key] === "number") lab.textContent = def.fmt(patch[key]);
  }
}

/* ------------------------------------------------------------------ *
 * Track insert augmentation
 * ------------------------------------------------------------------ */

function augmentInsertMenus() {
  document.querySelectorAll("select[data-ins-sel]").forEach((sel) => {
    if (sel.dataset.dspAugmented) return;
    const group = document.createElement("optgroup");
    group.label = "Mastering DSP";
    for (const type of DSP_INSERT_TYPES) {
      const opt = document.createElement("option");
      opt.value = type;
      opt.textContent = "+ " + DSP_LABELS[type];
      group.appendChild(opt);
    }
    sel.appendChild(group);
    sel.dataset.dspAugmented = "1";
  });
}

function augmentInsertEditors() {
  for (const tr of engine.tracks) {
    for (const slot of tr.inserts || []) {
      if (!isDspInsertType(slot.type)) continue;
      const title = document.querySelector('[data-ins-toggle="' + slot.id + '"]');
      if (title && title.textContent !== DSP_LABELS[slot.type]) title.textContent = DSP_LABELS[slot.type];
      const slotEl = title ? title.closest(".insert-slot") : null;
      const params = slotEl ? slotEl.querySelector(".insert-params") : null;
      if (!params || params.dataset.dspRendered) continue;
      // Don't clobber an editor while the user drags one of its controls.
      if (params.contains(document.activeElement) && document.activeElement !== document.body) continue;
      const state = typeof slot.processor.getState === "function" ? slot.processor.getState() : {};
      const scope = tr.id + ":" + slot.id;
      params.innerHTML = '<div class="dsp-controls">' + controlsHtml(slot.type, state, scope) + "</div>" +
        '<div class="dsp-meter" title="Gain change"><i data-dsp-ins-meter="' + scope + '"></i></div>';
      params.dataset.dspRendered = "1";
    }
  }
}

function augmentInserts() {
  augmentInsertMenus();
  augmentInsertEditors();
}

/* ------------------------------------------------------------------ *
 * Meters
 * ------------------------------------------------------------------ */

function meterLoop() {
  if (rack) {
    for (const type of MASTER_DSP_ORDER) {
      const bar = document.querySelector('[data-dsp-meter="' + type + '"]');
      if (!bar) continue;
      const st = rack.stages[type];
      const gr = Math.abs(st.getGainReduction ? st.getGainReduction() : 0);
      bar.style.width = Math.min(100, (gr / 18) * 100) + "%";
    }
  }
  document.querySelectorAll("[data-dsp-ins-meter]").forEach((bar) => {
    const parts = bar.dataset.dspInsMeter.split(":");
    const tr = engine.tracks.find((t) => t.id === parts[0]);
    const slot = tr && tr.inserts.find((s) => s.id === parts[1]);
    if (!slot || typeof slot.processor.getGainReduction !== "function") return;
    const gr = Math.abs(slot.processor.getGainReduction());
    bar.style.width = Math.min(100, (gr / 18) * 100) + "%";
  });
  requestAnimationFrame(meterLoop);
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

async function boot() {
  injectStyles();
  engine.init();
  rack = await installMasterDsp(engine);
  buildMasterPanel();
  augmentInserts();

  const host = $("tracksContainer");
  if (host) {
    const obs = new MutationObserver(() => augmentInserts());
    obs.observe(host, { childList: true, subtree: true });
  }

  document.body.addEventListener("input", onControlEvent);
  document.body.addEventListener("change", (e) => {
    // Selects and checkboxes fire "change"; ranges are handled by "input".
    const el = e.target;
    if (el && el.dataset && el.dataset.dspKey && el.type !== "range") onControlEvent(e);
  });

  engine.onChange(() => {
    syncMasterPanel();
    augmentInserts();
  });
  // Undo / redo / preset loads refresh the existing UI; follow them for the DSP controls.
  const resync = () => setTimeout(() => { syncMasterPanel(); augmentInserts(); }, 0);
  document.addEventListener("click", resync, true);
  document.addEventListener("keyup", resync, true);

  // Worklets may finish loading after the panel is built.
  setTimeout(syncMasterPanel, 1000);
  requestAnimationFrame(meterLoop);

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.masterDsp = rack;
    return true;
  };
  if (!expose()) {
    const wait = setInterval(() => { if (expose()) clearInterval(wait); }, 100);
  }
}

// Deferred so the ui.js module (which imports this file) has finished initialising its exports.
setTimeout(() => { boot().catch((err) => console.error("AetherMix DSP UI failed", err)); }, 0);
