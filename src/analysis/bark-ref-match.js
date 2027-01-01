/**
 * AetherMix Pro v2.1 (V21-4) — Reference-Track Bark Spectral Matching
 * & Loudness-Normalized Blind A/B Test Controller.
 */

import { computeBarkSpectrum } from "./bark-psychoacoustics.js";
import { measureBufferLufs } from "../stem-batch-export.js";

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function getMonoSamples(bufOrArr) {
  if (bufOrArr instanceof Float32Array) return bufOrArr;
  if (bufOrArr && typeof bufOrArr.getChannelData === "function") return bufOrArr.getChannelData(0);
  return new Float32Array(0);
}

function measureSimpleLufs(bufOrArr, sampleRate = 48000) {
  const buf = bufOrArr && typeof bufOrArr.getChannelData === "function"
    ? bufOrArr
    : { sampleRate, length: bufOrArr?.length || 0, numberOfChannels: 1, getChannelData: () => getMonoSamples(bufOrArr) };
  const val = measureBufferLufs(buf);
  return Number.isFinite(val) ? val : -70;
}

const EQ_BARK_GROUPS = [
  { id: "sub",     label: "Sub",      freqHz: 55,    q: 0.9,  bands: [0] },
  { id: "low",     label: "Low",      freqHz: 140,   q: 1.0,  bands: [1, 2] },
  { id: "lowMid",  label: "Low-Mid",  freqHz: 380,   q: 1.1,  bands: [3, 4, 5] },
  { id: "mid",     label: "Mid",      freqHz: 1100,  q: 1.1,  bands: [6, 7, 8, 9, 10] },
  { id: "highMid", label: "High-Mid", freqHz: 3400,  q: 1.1,  bands: [11, 12, 13, 14, 15, 16] },
  { id: "air",     label: "Air",      freqHz: 10000, q: 0.85, bands: [17, 18, 19, 20, 21, 22, 23] },
];

/**
 * Compute level-invariant 24-band Bark spectral match between a mix and a reference track,
 * returning bounded 24-band deltas, a 6-band mastering EQ prescription, and loudness-match trim dB.
 */
export function computeBarkSpectralMatch(mixBuffer, refBuffer, opts = {}) {
  const sr = opts.sampleRate || mixBuffer?.sampleRate || refBuffer?.sampleRate || 48000;
  const amount = clamp(Number(opts.amount ?? 0.7), 0, 1);
  const maxMoveDb = clamp(Number(opts.maxMoveDb ?? 6.0), 0.5, 12.0);

  const mixSpec = computeBarkSpectrum(getMonoSamples(mixBuffer), sr);
  const refSpec = computeBarkSpectrum(getMonoSamples(refBuffer), sr);

  // Level-invariant contour alignment: subtract mean over active bands (bands 1..20)
  let mixMean = 0, refMean = 0, cnt = 0;
  for (let b = 1; b <= 20; b++) {
    if (mixSpec.bandEnergiesDb[b] > -90 && refSpec.bandEnergiesDb[b] > -90) {
      mixMean += mixSpec.bandEnergiesDb[b];
      refMean += refSpec.bandEnergiesDb[b];
      cnt++;
    }
  }
  mixMean = cnt > 0 ? mixMean / cnt : -24;
  refMean = cnt > 0 ? refMean / cnt : -24;

  const barkDeltaDb = new Array(24);
  for (let b = 0; b < 24; b++) {
    const relMix = mixSpec.bandEnergiesDb[b] - mixMean;
    const relRef = refSpec.bandEnergiesDb[b] - refMean;
    barkDeltaDb[b] = Number(clamp((relRef - relMix) * amount, -maxMoveDb, maxMoveDb).toFixed(2));
  }

  const eqBands = EQ_BARK_GROUPS.map((g) => {
    const avg = g.bands.reduce((s, b) => s + barkDeltaDb[b], 0) / g.bands.length;
    return {
      id: g.id,
      label: g.label,
      freqHz: g.freqHz,
      q: g.q,
      gainDb: Number(clamp(avg, -maxMoveDb, maxMoveDb).toFixed(2)),
    };
  });

  const mixLufs = measureSimpleLufs(mixBuffer, sr);
  const refLufs = measureSimpleLufs(refBuffer, sr);
  const refTrimDb = Number(clamp(mixLufs - refLufs, -24, 24).toFixed(2));

  return {
    mixSpectrum: mixSpec,
    refSpectrum: refSpec,
    barkDeltaDb,
    eqBands,
    mixLufs: Number(mixLufs.toFixed(2)),
    refLufs: Number(refLufs.toFixed(2)),
    refTrimDb,
  };
}

/**
 * Exact upper-tail binomial p-value P(X >= k | n, p=0.5) for blind A/B identification trials.
 */
export function binomialPValue(correct, trials) {
  const n = Math.max(0, Math.round(trials));
  const k = Math.max(0, Math.min(n, Math.round(correct)));
  if (n === 0) return 1;
  let sum = 0;
  let comb = 1;
  for (let i = 0; i <= n; i++) {
    if (i > 0) comb = (comb * (n - i + 1)) / i;
    if (i >= k) sum += comb;
  }
  return sum / Math.pow(2, n);
}

/**
 * Loudness-Normalized Blind A/B Test Controller.
 */
export class BlindABSession {
  constructor({ mixLufs = -14, refLufs = -14, seed = 1337 } = {}) {
    this.mixLufs = Number(mixLufs);
    this.refLufs = Number(refLufs);
    this.refTrimDb = clamp(this.mixLufs - this.refLufs, -24, 24);
    this._seed = (seed >>> 0) || 1;
    this.activeSlot = "A";
    this.revealed = false;
    this._mapping = { A: "mix", B: "ref" };
    this.history = [];
  }

  _nextRand() {
    this._seed = (this._seed * 1664525 + 1013904223) >>> 0;
    return this._seed / 0x100000000;
  }

  startRound() {
    const swap = this._nextRand() >= 0.5;
    this._mapping = swap ? { A: "ref", B: "mix" } : { A: "mix", B: "ref" };
    this.activeSlot = "A";
    this.revealed = false;
    return { activeSlot: this.activeSlot, revealed: this.revealed, roundNumber: this.history.length + 1 };
  }

  selectSlot(slot) {
    if (slot !== "A" && slot !== "B") throw new Error("Slot must be 'A' or 'B'.");
    this.activeSlot = slot;
    return { activeSlot: this.activeSlot, gainLinear: this.getSlotGainLinear(slot) };
  }

  getSlotGainLinear(slot) {
    const src = this._mapping[slot];
    if (src === "ref") return Math.pow(10, this.refTrimDb / 20);
    return 1.0;
  }

  getHiddenMapping() {
    return { ...this._mapping };
  }

  submitGuess({ preferredSlot = "A", mixSlotGuess = null } = {}) {
    const preferredSource = this._mapping[preferredSlot] || "mix";
    const identifiedCorrectly = mixSlotGuess ? (this._mapping[mixSlotGuess] === "mix") : null;
    this.revealed = true;
    const record = {
      round: this.history.length + 1,
      mapping: { ...this._mapping },
      preferredSlot,
      preferredSource,
      mixSlotGuess,
      identifiedCorrectly,
    };
    this.history.push(record);
    return record;
  }

  getSummary() {
    const rounds = this.history.length;
    const mixPreferred = this.history.filter((r) => r.preferredSource === "mix").length;
    const idTrials = this.history.filter((r) => r.identifiedCorrectly !== null);
    const correctIdentifications = idTrials.filter((r) => r.identifiedCorrectly).length;
    return {
      rounds,
      mixPreferred,
      refPreferred: rounds - mixPreferred,
      correctIdentifications,
      identificationTrials: idTrials.length,
      pValue: Number(binomialPValue(correctIdentifications, idTrials.length).toFixed(6)),
      refTrimDb: Number(this.refTrimDb.toFixed(2)),
    };
  }
}

/**
 * Real-time dual-buffer transport adapter connecting BlindABSession to the live ReferenceController
 * so switching Blind Slot A / Slot B switches real-time audio transport between Mix and Reference
 * with level matching forced on.
 */
export class BlindABTransportAdapter {
  constructor(referenceController, opts = {}) {
    this.ref = referenceController;
    this.session = new BlindABSession(opts);
    this.active = false;
  }

  _applyMonitor(slot) {
    if (!this.ref) return;
    const map = this.session.getHiddenMapping();
    const targetMon = map[slot] === "ref" ? "B" : "A";
    if (typeof this.ref.setMonitor === "function") {
      this.ref.setMonitor(targetMon);
    } else if (this.ref.monitor !== targetMon && typeof this.ref.toggleAB === "function") {
      this.ref.toggleAB();
    }
  }

  startBlindRound() {
    if (this.ref) this.ref.levelMatch = true;
    this.active = true;
    const round = this.session.startRound();
    this._applyMonitor(round.activeSlot);
    return round;
  }

  auditionSlot(slot) {
    const res = this.session.selectSlot(slot);
    this._applyMonitor(slot);
    return res;
  }

  revealAndVote(preferredSlot, mixSlotGuess = null) {
    const record = this.session.submitGuess({ preferredSlot, mixSlotGuess: mixSlotGuess || preferredSlot });
    const summary = this.session.getSummary();
    this.active = false;
    return { record, summary };
  }
}
