/**
 * AetherMix Pro v2.6 (V26-3) — Real-Time Dynamic De-Masking Auto-EQ
 * Detects 24-band Bark spectral collisions between a priority track (e.g. Vocal) and
 * target bus (e.g. Instruments) and applies envelope-followed dynamic peaking cuts.
 */

import { computeBarkSpectrum, BARK_BAND_EDGES_HZ } from "../analysis/bark-psychoacoustics.js";

function peakingCoeffs(freqHz, q, gainDb, sr) {
  const f = Math.max(30, Math.min(sr * 0.45, freqHz));
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f) / sr;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(0.4, q));
  const b0 = 1 + alpha * A, b1 = -2 * cos, b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A, a1 = -2 * cos, a2 = 1 - alpha / A;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * Analyze 24-band Bark spectral collisions between priority (vocal) and target (instrument) signals.
 */
export function analyzeBarkCollision(prioritySamples, targetSamples, sampleRate = 48000, opts = {}) {
  const maxCutDb = Math.max(0.5, Math.min(12, Number(opts.maxCutDb) || 6));
  const maxBands = Math.max(1, Math.min(8, Number(opts.maxBands) || 4));
  const sensitivity = Math.max(0.1, Math.min(2, Number(opts.sensitivity) || 0.85));
  const minHz = Number(opts.minHz) || 150;
  const maxHz = Number(opts.maxHz) || 10000;

  const pSpec = computeBarkSpectrum(prioritySamples, sampleRate);
  const tSpec = computeBarkSpectrum(targetSamples, sampleRate);

  const candidates = [];
  let totalMaskingDb = 0;
  for (let b = 0; b < 24; b++) {
    const lo = BARK_BAND_EDGES_HZ[b], hi = BARK_BAND_EDGES_HZ[b + 1];
    const centerHz = Math.round(Math.sqrt(lo * hi));
    if (centerHz < minHz || centerHz > maxHz) continue;
    const pDb = pSpec.bandEnergiesDb[b];
    const tDb = tSpec.bandEnergiesDb[b];
    if (pDb < -55 || tDb < -55) continue;
    // Collision score: both tracks have substantial energy in this Bark band
    const overlapDb = Math.min(pDb, tDb) + 55; // > 0 when both above -55 dB
    const maskerRatio = Math.max(0, (tDb - pDb) + 12); // higher when target crowds priority
    const collision = overlapDb * 0.12 * (maskerRatio / 12) * sensitivity;
    if (collision > 0.4) {
      totalMaskingDb += collision;
      candidates.push({
        band: b,
        centerHz,
        q: Number((centerHz / Math.max(40, hi - lo) * 0.85).toFixed(2)),
        collisionScore: Number(collision.toFixed(2)),
        cutDb: Number((-Math.min(maxCutDb, collision)).toFixed(2))
      });
    }
  }

  candidates.sort((a, b) => b.collisionScore - a.collisionScore);
  return {
    cuts: candidates.slice(0, maxBands),
    totalMaskingDb: Number(totalMaskingDb.toFixed(2))
  };
}

/**
 * Apply envelope-followed dynamic Bark de-masking EQ cuts to targetSamples keyed by prioritySamples.
 */
export function applyDynamicDemasking(prioritySamples, targetSamples, sampleRate = 48000, opts = {}) {
  const n = targetSamples ? targetSamples.length : 0;
  if (n === 0) return { output: new Float32Array(0), cuts: [], beforeMaskingDb: 0, afterMaskingDb: 0, reductionDb: 0 };

  const before = analyzeBarkCollision(prioritySamples, targetSamples, sampleRate, opts);
  const out = Float32Array.from(targetSamples);
  if (before.cuts.length === 0) {
    return { output: out, cuts: [], beforeMaskingDb: before.totalMaskingDb, afterMaskingDb: before.totalMaskingDb, reductionDb: 0 };
  }

  // Smooth priority-bus presence envelope in 128-sample control blocks
  const blockSize = 128;
  const states = before.cuts.map(() => ({ z1: 0, z2: 0 }));
  let env = 0;
  for (let start = 0; start < n; start += blockSize) {
    const end = Math.min(n, start + blockSize);
    let pSq = 0;
    for (let i = start; i < end; i++) {
      const p = i < prioritySamples.length ? prioritySamples[i] : 0;
      pSq += p * p;
    }
    const pRms = Math.sqrt(pSq / Math.max(1, end - start));
    const active = Math.min(1, pRms * 6.0);
    env = active > env ? env * 0.5 + active * 0.5 : env * 0.85 + active * 0.15;

    for (let b = 0; b < before.cuts.length; b++) {
      const cut = before.cuts[b];
      const dynGainDb = cut.cutDb * env;
      if (Math.abs(dynGainDb) < 0.05) continue;
      const c = peakingCoeffs(cut.centerHz, cut.q, dynGainDb, sampleRate);
      let { z1, z2 } = states[b];
      for (let i = start; i < end; i++) {
        const x = out[i];
        const y = c.b0 * x + z1;
        z1 = c.b1 * x - c.a1 * y + z2;
        z2 = c.b2 * x - c.a2 * y;
        out[i] = y;
      }
      states[b].z1 = z1;
      states[b].z2 = z2;
    }
  }

  const after = analyzeBarkCollision(prioritySamples, out, sampleRate, opts);
  return {
    output: out,
    cuts: before.cuts,
    beforeMaskingDb: before.totalMaskingDb,
    afterMaskingDb: after.totalMaskingDb,
    reductionDb: Number(Math.max(0, before.totalMaskingDb - after.totalMaskingDb).toFixed(2))
  };
}
