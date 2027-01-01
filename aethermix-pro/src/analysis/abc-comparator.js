/**
 * AetherMix Pro v2.3 Milestone 4 (V23-4) — Loudness-Normalized 3-Way A/B/C
 * Master Chain Comparator with Integrated 24-Band Bark Spectral Diff.
 */

import { computeBarkSpectrum } from "./bark-psychoacoustics.js";
import { measureBufferLufs } from "../stem-batch-export.js";
import { measureTruePeak4xDb } from "../dsp/stem-bus-limiter-v22.js";

const VALID_SLOTS = new Set(["A", "B", "C"]);

export class AbcMasterComparator {
  constructor() {
    this.slots = { A: null, B: null, C: null };
    this.activeSlot = "A";
    this.referenceSlot = "A";
  }

  captureSlot(slot, { label = null, chain = null, buffer = null } = {}) {
    if (!VALID_SLOTS.has(slot)) throw new Error("Slot must be A, B, or C.");
    const sr = buffer?.sampleRate || 48000;
    const ch0 = buffer?.getChannelData ? buffer.getChannelData(0) : new Float32Array(0);
    const ch1 = (buffer?.numberOfChannels >= 2 && buffer?.getChannelData) ? buffer.getChannelData(1) : ch0;
    const bark = computeBarkSpectrum(ch0, sr);
    const lufs = Number(measureBufferLufs(buffer).toFixed(2));
    const tp = Number(Math.max(measureTruePeak4xDb(ch0), measureTruePeak4xDb(ch1)).toFixed(2));
    const entry = {
      slot,
      label: label || ("Chain " + slot),
      chain: chain ? JSON.parse(JSON.stringify(chain)) : {},
      integratedLufs: Number.isFinite(lufs) ? lufs : -70,
      truePeakDbTp: tp,
      barkEnergiesDb: bark.bandEnergiesDb.slice(),
      capturedAt: new Date().toISOString(),
    };
    this.slots[slot] = entry;
    return entry;
  }

  selectSlot(slot, liveClosedLoop = null) {
    if (!VALID_SLOTS.has(slot)) throw new Error("Slot must be A, B, or C.");
    const entry = this.slots[slot];
    if (!entry) throw new Error("Slot " + slot + " has not been captured yet.");
    this.activeSlot = slot;
    if (liveClosedLoop && typeof liveClosedLoop.applyChain === "function" && entry.chain) {
      liveClosedLoop.applyChain(entry.chain);
    }
    const ref = this.slots[this.referenceSlot] || entry;
    const loudnessTrimDb = Number(Math.max(-18, Math.min(18, ref.integratedLufs - entry.integratedLufs)).toFixed(2));
    return {
      activeSlot: slot,
      label: entry.label,
      integratedLufs: entry.integratedLufs,
      loudnessTrimDb,
      gainLinear: Math.pow(10, loudnessTrimDb / 20),
    };
  }

  computeBarkDiff(slotFrom = "A", slotTo = "B") {
    const a = this.slots[slotFrom];
    const b = this.slots[slotTo];
    if (!a || !b) return null;
    const deltaDb = new Array(24);
    let sumSq = 0;
    let maxBoostBand = 0, maxBoostDb = -Infinity;
    let maxCutBand = 0, maxCutDb = Infinity;
    for (let i = 0; i < 24; i++) {
      const d = Number((b.barkEnergiesDb[i] - a.barkEnergiesDb[i]).toFixed(2));
      deltaDb[i] = d;
      sumSq += d * d;
      if (d > maxBoostDb) { maxBoostDb = d; maxBoostBand = i + 1; }
      if (d < maxCutDb) { maxCutDb = d; maxCutBand = i + 1; }
    }
    return {
      from: slotFrom,
      to: slotTo,
      deltaDb,
      rmsDiffDb: Number(Math.sqrt(sumSq / 24).toFixed(2)),
      maxBoostBand,
      maxBoostDb,
      maxCutBand,
      maxCutDb,
      lufsDelta: Number((b.integratedLufs - a.integratedLufs).toFixed(2)),
    };
  }
}
