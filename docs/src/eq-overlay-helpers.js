/**
 * AetherMix Pro v1.7 Milestone 3 (V17-3) — Interactive Multi-Band Dynamic EQ Overlay Helpers
 *   - PeakHoldSpectrumTracker: decaying per-bin peak-hold spectrum trace
 *   - applySpectralTiltDb: configurable dB/octave pink-noise tilt calibration (0 / 3 / 4.5 dB/oct)
 *   - computePreEqSpectrumDb: analytic Pre-EQ ghost spectrum by inverting eqResponseDb
 *   - computeDynamicBandOverlay: live dynamic gain-reduction fill & badge telemetry
 */

import { eqResponseDb } from "./eq-dsp.js";

export class PeakHoldSpectrumTracker {
  constructor(length, { holdMs = 800, decayDbPerSec = 14, floorDb = -140 } = {}) {
    this.length = Math.max(1, length | 0);
    this.holdMs = Math.max(0, Number(holdMs) || 0);
    this.decayDbPerSec = Math.max(0.1, Number(decayDbPerSec) || 14);
    this.floorDb = Number(floorDb ?? -140);
    this.peaks = new Float32Array(this.length).fill(this.floorDb);
    this._holdUntil = new Float64Array(this.length).fill(0);
    this._lastTs = null;
  }

  resize(length) {
    if (length === this.length) return;
    this.length = Math.max(1, length | 0);
    this.peaks = new Float32Array(this.length).fill(this.floorDb);
    this._holdUntil = new Float64Array(this.length).fill(0);
    this._lastTs = null;
  }

  reset() {
    this.peaks.fill(this.floorDb);
    this._holdUntil.fill(0);
    this._lastTs = null;
  }

  update(currentDb, nowMs = performance.now()) {
    if (currentDb.length !== this.length) this.resize(currentDb.length);
    const dtSec = this._lastTs === null ? 0 : Math.max(0, (nowMs - this._lastTs) / 1000);
    this._lastTs = nowMs;
    const drop = this.decayDbPerSec * dtSec;

    for (let i = 0; i < this.length; i++) {
      const v = Number.isFinite(currentDb[i]) ? currentDb[i] : this.floorDb;
      if (v >= this.peaks[i]) {
        this.peaks[i] = v;
        this._holdUntil[i] = nowMs + this.holdMs;
      } else if (nowMs > this._holdUntil[i]) {
        // Only decay for elapsed time past holdUntil
        const overMs = nowMs - this._holdUntil[i];
        const effDrop = Math.min(drop, (this.decayDbPerSec * overMs) / 1000);
        this.peaks[i] = Math.max(v, this.peaks[i] - effDrop);
      }
    }
    return this.peaks;
  }
}

/**
 * Apply spectral tilt in dB/octave around pivotHz (e.g. +4.5 dB/oct around 1 kHz).
 */
export function applySpectralTiltDb(spectrumDb, freqsHz, tiltDbPerOct = 4.5, pivotHz = 1000) {
  const out = new Float32Array(spectrumDb.length);
  if (Math.abs(tiltDbPerOct) < 1e-6) {
    out.set(spectrumDb);
    return out;
  }
  const invPivot = 1 / Math.max(1, pivotHz);
  for (let i = 0; i < spectrumDb.length; i++) {
    const f = Math.max(1, freqsHz[i]);
    out[i] = spectrumDb[i] + tiltDbPerOct * Math.log2(f * invPivot);
  }
  return out;
}

/**
 * Reconstruct Pre-EQ ghost spectrum by subtracting the analytic EQ magnitude response
 * from the measured Post-EQ spectrum.
 */
export function computePreEqSpectrumDb(postSpectrumDb, freqsHz, bands = [], sampleRate = 48000) {
  const out = new Float32Array(postSpectrumDb.length);
  const normBands = bands.map((b) => ({
    ...b,
    frequency: b.frequency ?? b.freq ?? 1000,
    enabled: b.enabled !== false,
  }));
  const state = { bypass: false, bands: normBands };
  for (let i = 0; i < postSpectrumDb.length; i++) {
    const eqDb = eqResponseDb(state, freqsHz[i], sampleRate);
    out[i] = postSpectrumDb[i] - eqDb;
  }
  return out;
}

/**
 * Compute dynamic gain-reduction overlay telemetry for a single EQ band.
 */
export function computeDynamicBandOverlay(band, liveOffsetDb = 0) {
  const staticGainDb = Number(band?.gain ?? 0);
  const deltaDb = Number(liveOffsetDb) || 0;
  const dyn = band?.dyn || {};
  const active = Boolean(band?.enabled !== false && dyn.enabled && Math.abs(deltaDb) > 1e-3);
  return {
    staticGainDb,
    liveGainDb: staticGainDb + deltaDb,
    deltaDb,
    thresholdDb: Number(dyn.threshold ?? -18),
    active,
    direction: deltaDb < 0 ? "cut" : (deltaDb > 0 ? "boost" : "idle"),
  };
}
