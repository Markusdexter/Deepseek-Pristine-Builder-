/**
 * AetherMix Pro v1.3 (analysis stream) — Reference matching upgrades & reference persistence.
 *
 *  - MultiReferenceSet: several reference tracks, each loudness-matched (BS.1770 integrated)
 *    before averaging, so a quiet reference does not count less than a loud one. Spectra are
 *    averaged in the power domain after loudness normalisation.
 *  - differenceReport(): spectral (per region), dynamics (crest, PLR, LRA) and stereo
 *    (correlation, width, per-band width) differences between the mix and the reference(s).
 *  - Reference persistence: references are stored in their own IndexedDB database keyed by
 *    session id (plus an autosave key), so saving/opening sessions keeps the reference audio.
 *    A separate database avoids changing the v1.2 session store schema.
 */

import { averagePowerSpectrum, thirdOctaveBands, smoothArray, normalizeCurve } from "../analysis.js";
import { encodeAudioBufferToRecord, decodeRecordToAudioBuffer } from "../storage.js";
import { analyzeWholeFile } from "./offline-analysis.js";
import { powerToDb } from "./dsp-core.js";

export const REFERENCE_DB = "aethermix-pro-references-v13";
export const REFERENCE_STORE = "references";
export const AUTOSAVE_REF_KEY = "__autosave__";

/* ------------------------------------------------------------------ *
 * Loudness-matched spectra
 * ------------------------------------------------------------------ */

/**
 * 1/3-octave spectrum shifted so the buffer sits at targetLufs integrated loudness,
 * making references comparable regardless of their original level.
 */
export function loudnessMatchedSpectrum(buffer, targetLufs = -18) {
  const ps = averagePowerSpectrum(buffer, 8192);
  const tob = thirdOctaveBands(ps.power, ps.binHz);
  const rep = analyzeWholeFile(buffer, { rhythm: false });
  const lufs = rep.loudness.integratedLUFS;
  const shift = lufs > -69 ? targetLufs - lufs : 0;
  const db = Array.from(smoothArray(tob.db, 1), (v) => v + shift);
  return { centers: tob.centers, db, shiftDb: shift, report: rep };
}

/**
 * Average several loudness-matched spectra in the power domain.
 * @param {{ centers: number[], db: number[] }[]} spectra
 * @param {number[]} [weights]
 */
export function averageSpectra(spectra, weights) {
  if (!spectra.length) return null;
  const n = spectra[0].db.length;
  const acc = new Float64Array(n);
  let wSum = 0;
  spectra.forEach((s, i) => {
    const w = weights && Number.isFinite(weights[i]) ? Math.max(0, weights[i]) : 1;
    wSum += w;
    for (let k = 0; k < n; k++) acc[k] += w * Math.pow(10, s.db[k] / 10);
  });
  const db = Array.from(acc, (p) => powerToDb(p / Math.max(wSum, 1e-12)));
  return { centers: [...spectra[0].centers], db, normalized: Array.from(normalizeCurve(spectra[0].centers, db)) };
}

/** Weighted average of scalar report values. */
function weightedMean(values, weights) {
  let s = 0, w = 0;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    const wi = weights && Number.isFinite(weights[i]) ? weights[i] : 1;
    s += v * wi; w += wi;
  });
  return w > 0 ? s / w : NaN;
}

export class MultiReferenceSet {
  constructor() {
    /** @type {{ id: string, name: string, buffer: object, spectrum: object, report: object, weight: number }[]} */
    this.refs = [];
    this._seq = 1;
  }

  get length() { return this.refs.length; }

  add(buffer, name = "Reference", weight = 1) {
    const spectrum = loudnessMatchedSpectrum(buffer);
    const id = "ref" + this._seq++;
    this.refs.push({ id, name, buffer, spectrum, report: spectrum.report, weight });
    return id;
  }

  remove(id) {
    const i = this.refs.findIndex((r) => r.id === id);
    if (i < 0) return false;
    this.refs.splice(i, 1);
    return true;
  }

  setWeight(id, weight) {
    const r = this.refs.find((x) => x.id === id);
    if (r) r.weight = Math.max(0, Math.min(4, Number(weight) || 0));
  }

  clear() { this.refs = []; }

  /** Averaged, loudness-matched reference curve. */
  averaged() {
    if (!this.refs.length) return null;
    return averageSpectra(this.refs.map((r) => r.spectrum), this.refs.map((r) => r.weight));
  }

  /** Averaged scalar descriptors of the references. */
  averagedMetrics() {
    if (!this.refs.length) return null;
    const w = this.refs.map((r) => r.weight);
    const pick = (fn) => weightedMean(this.refs.map((r) => fn(r.report)), w);
    const width = this.refs[0].report.stereo.widthPerBand.map((_, b) =>
      weightedMean(this.refs.map((r) => r.report.stereo.widthPerBand[b].sideMidDb), w));
    return {
      integratedLUFS: pick((r) => r.loudness.integratedLUFS),
      lraLU: pick((r) => r.loudness.lraLU),
      crestDb: pick((r) => r.levels.crestDb),
      plrDb: pick((r) => r.levels.plrDb),
      truePeakDb: pick((r) => r.levels.truePeakDb),
      correlation: pick((r) => r.stereo.correlation),
      sideMidDb: pick((r) => r.stereo.sideMidDb),
      centroidHz: pick((r) => r.spectrum.centroidHz),
      tiltDbPerOct: pick((r) => r.spectrum.tiltDbPerOct),
      widthPerBandDb: width
    };
  }
}

/* ------------------------------------------------------------------ *
 * Difference report
 * ------------------------------------------------------------------ */

export const REPORT_REGIONS = [
  { name: "Sub", lo: 20, hi: 60 },
  { name: "Bass", lo: 60, hi: 150 },
  { name: "Low-Mid", lo: 150, hi: 500 },
  { name: "Mid", lo: 500, hi: 2000 },
  { name: "High-Mid", lo: 2000, hi: 6000 },
  { name: "Presence", lo: 6000, hi: 10000 },
  { name: "Air", lo: 10000, hi: 20000 }
];

function regionMean(centers, curve, lo, hi) {
  let s = 0, n = 0;
  for (let i = 0; i < centers.length; i++) if (centers[i] >= lo && centers[i] <= hi) { s += curve[i]; n++; }
  return n ? s / n : 0;
}

function describeDelta(delta, unit, more, less, tolerance) {
  if (Math.abs(delta) <= tolerance) return "similar";
  return (delta > 0 ? more : less) + " by " + Math.abs(delta).toFixed(1) + (unit ? " " + unit : "");
}

/**
 * Spectral / dynamics / stereo difference report: mix minus reference.
 * @param {object} mixReport analyzeWholeFile result of the mix
 * @param {{ centers: number[], normalized: number[] }} refCurve averaged reference curve (normalised)
 * @param {object} refMetrics averaged reference metrics
 */
export function differenceReport(mixReport, refCurve, refMetrics) {
  const centers = mixReport.spectrum.thirdOctaveCenters;
  const mixCurve = Array.from(normalizeCurve(centers, mixReport.spectrum.thirdOctaveDb));
  const spectral = REPORT_REGIONS.map((reg) => {
    const m = regionMean(centers, mixCurve, reg.lo, reg.hi);
    const r = regionMean(refCurve.centers, refCurve.normalized, reg.lo, reg.hi);
    // Regions where both signals are far below their own spectral peak carry no meaningful
    // tonal information; report them as "negligible" instead of huge dB differences.
    const negligible = m < -30 && r < -30;
    const delta = negligible ? 0 : Math.max(-24, Math.min(24, m - r));
    return {
      negligible,
      region: reg.name,
      lo: reg.lo,
      hi: reg.hi,
      mixDb: m,
      refDb: r,
      deltaDb: delta,
      verdict: negligible ? "negligible energy in both" : describeDelta(delta, "dB", "louder", "quieter", 1.0)
    };
  });
  let sq = 0;
  let cnt = 0;
  for (let i = 0; i < centers.length; i++) {
    const j = refCurve.centers.indexOf(centers[i]);
    if (j >= 0 && centers[i] >= 40 && centers[i] <= 16000) { sq += (mixCurve[i] - refCurve.normalized[j]) ** 2; cnt++; }
  }
  const spectralRmsDb = Math.sqrt(sq / Math.max(1, cnt));

  const dyn = (label, mix, ref, unit, tol) => ({
    label,
    mix,
    ref,
    delta: mix - ref,
    verdict: describeDelta(mix - ref, unit, "higher", "lower", tol)
  });
  const dynamics = [
    dyn("Integrated loudness", mixReport.loudness.integratedLUFS, refMetrics.integratedLUFS, "LU", 1),
    dyn("Crest factor", mixReport.levels.crestDb, refMetrics.crestDb, "dB", 1),
    dyn("PLR", mixReport.levels.plrDb, refMetrics.plrDb, "dB", 1),
    dyn("Loudness range (LRA)", mixReport.loudness.lraLU, refMetrics.lraLU, "LU", 1.5),
    dyn("True peak", mixReport.levels.truePeakDb, refMetrics.truePeakDb, "dB", 0.5)
  ];
  const stereo = [
    dyn("Correlation", mixReport.stereo.correlation, refMetrics.correlation, "", 0.08),
    dyn("Side/Mid", mixReport.stereo.sideMidDb, refMetrics.sideMidDb, "dB", 1.5)
  ];
  const widthBands = mixReport.stereo.widthPerBand.map((b, i) => ({
    center: b.center,
    mixDb: b.sideMidDb,
    refDb: refMetrics.widthPerBandDb ? refMetrics.widthPerBandDb[i] : NaN,
    deltaDb: refMetrics.widthPerBandDb ? b.sideMidDb - refMetrics.widthPerBandDb[i] : NaN
  }));
  const tone = [
    dyn("Spectral centroid", mixReport.spectrum.centroidHz, refMetrics.centroidHz, "Hz", 150),
    dyn("Spectral tilt", mixReport.spectrum.tiltDbPerOct, refMetrics.tiltDbPerOct, "dB/oct", 0.4)
  ];

  const notes = [];
  for (const s of spectral) {
    if (Math.abs(s.deltaDb) > 2) notes.push(s.region + " is " + s.verdict + " than the reference.");
  }
  for (const d of dynamics.slice(1, 4)) {
    if (d.verdict !== "similar") notes.push(d.label + " is " + d.verdict + " than the reference.");
  }
  if (stereo[0].verdict !== "similar") {
    notes.push("Stereo correlation is " + stereo[0].verdict + " than the reference (" +
      (stereo[0].delta > 0 ? "mix is narrower" : "mix is wider") + ").");
  }
  if (!notes.length) notes.push("The mix closely matches the reference in tone, dynamics and stereo.");

  return { spectral, spectralRmsDb, dynamics, stereo, widthBands, tone, notes, mixCurve, refCurve: refCurve.normalized, centers };
}

/* ------------------------------------------------------------------ *
 * Persistence (IndexedDB, separate database)
 * ------------------------------------------------------------------ */

/** Serialise references (primary reference + multi-reference set) into a storable record. */
export function encodeReferenceRecord(key, primary, multiRefs = []) {
  const enc = (buffer, name, weight) => ({ name, weight, audio: encodeAudioBufferToRecord(buffer) });
  return {
    key,
    savedAt: Date.now(),
    primary: primary && primary.buffer ? enc(primary.buffer, primary.name || "Reference", 1) : null,
    extras: multiRefs.filter((r) => r.buffer).map((r) => enc(r.buffer, r.name, r.weight ?? 1))
  };
}

/** Decode a stored reference record into AudioBuffers. */
export function decodeReferenceRecord(ctx, record) {
  if (!record) return { primary: null, extras: [] };
  const dec = (e) => ({ name: e.name, weight: e.weight ?? 1, buffer: decodeRecordToAudioBuffer(ctx, e.audio) });
  return {
    primary: record.primary ? dec(record.primary) : null,
    extras: Array.isArray(record.extras) ? record.extras.map(dec) : []
  };
}

export class ReferenceStore {
  constructor(dbName = REFERENCE_DB) {
    this.dbName = dbName;
    this._db = null;
  }

  isSupported() { return typeof indexedDB !== "undefined"; }

  open() {
    if (this._db) return Promise.resolve(this._db);
    if (!this.isSupported()) return Promise.reject(new Error("IndexedDB is not available."));
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(REFERENCE_STORE)) db.createObjectStore(REFERENCE_STORE, { keyPath: "key" });
      };
      req.onsuccess = () => { this._db = req.result; resolve(this._db); };
      req.onerror = () => reject(req.error || new Error("Failed to open reference store."));
    });
  }

  async _req(mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(REFERENCE_STORE, mode);
      const req = fn(tx.objectStore(REFERENCE_STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async put(record) {
    if (!record || !record.key) throw new Error("Reference record needs a key.");
    await this._req("readwrite", (s) => s.put(record));
    return record.key;
  }

  async get(key) {
    const r = await this._req("readonly", (s) => s.get(key));
    return r || null;
  }

  async delete(key) {
    await this._req("readwrite", (s) => s.delete(key));
  }

  async keys() {
    return this._req("readonly", (s) => s.getAllKeys());
  }
}
