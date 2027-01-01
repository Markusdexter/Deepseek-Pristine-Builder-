/**
 * AetherMix Pro v1.4 — Closed-Loop Mastering Assistant (CL-1 / CL-2 / CL-3)
 *
 * Implements the headroom + oXygen physics-driven closed-loop architecture
 * specified in docs/PRISTINE_SPEC.md §6 and guiding docs (text 7.txt / text 8.txt):
 *
 *   1. Multi-dimensional measurement (measureMasterState):
 *      - BS.1770-4 integrated LUFS, 4x oversampled True Peak (dBTP), RMS, Crest Factor, PLR
 *      - Full-band & sub-120 Hz stereo correlation, mono-sum phase check
 *      - 24-band Zwicker Bark energies (golden-curves.json)
 *      - 5-band level-invariant spectral profile normalized over 100 Hz - 8 kHz (oXygen rule)
 *
 *   2. Bounded Specialist Router (EQ / Dynamics / Stereo / Loudness):
 *      - Scores each dimension against the selected target (Golden Curve, Streaming Platform,
 *        or Level-Invariant Reference Track).
 *      - Routes the SINGLE largest normalized error to one bounded specialist.
 *      - Applies one safe, bounded edit, re-renders offline from the unmodified source,
 *        re-measures, and stops as soon as all dimensions land within tolerance.
 *      - Emits a deterministic replay "cassette" recording every iteration's physics delta.
 *
 * Pure ES module, zero DOM / Web Audio dependencies. Runs in Node, main thread, or Worker.
 */

import { LUFSMeter, computeTruePeak4x } from "../metering.js";
import { fftRadix2, hannWindow, stereoCorrelation } from "../analysis.js";
import { monoSumCheck } from "../pristine-dsp.js";
import { GOLDEN_CURVES, barkBandEnergies, BARK_CENTERS_HZ } from "../golden-curves.js";
import { Biquad, clamp, dbToGain, gainToDb } from "../dsp/kernels.js";
import { MidSideKernel } from "../dsp/processors.js";
import { MultibandSidechainKernel } from "../dsp/multiband-sidechain.js";

/** 5 mastering EQ anchor bands for bounded tonal corrections. */
export const MASTER_EQ_BANDS = Object.freeze([
  { id: "sub",      label: "Sub (60 Hz)",       freq: 60,   q: 0.8, lo: 30,   hi: 85,    type: "lowshelf" },
  { id: "low",      label: "Low (180 Hz)",      freq: 180,  q: 1.0, lo: 85,   hi: 280,   type: "peaking" },
  { id: "mid",      label: "Mid (750 Hz)",      freq: 750,  q: 0.9, lo: 280,  hi: 1600,  type: "peaking" },
  { id: "presence", label: "Presence (3 kHz)",  freq: 3000, q: 1.0, lo: 1600, hi: 5500,  type: "peaking" },
  { id: "air",      label: "Air (10 kHz)",      freq: 10000, q: 0.7, lo: 5500, hi: 16000, type: "highshelf" },
]);

/** Convert a 24-band Bark target into level-invariant 5-band offsets (normalized to 100 Hz - 8 kHz mean). */
function barkTargetTo5BandOffsets(barkTarget) {
  const raw = MASTER_EQ_BANDS.map((band) => {
    let sum = 0, cnt = 0;
    for (let b = 0; b < 24; b++) {
      const f = BARK_CENTERS_HZ[b];
      if (f >= band.lo && f <= band.hi) { sum += barkTarget[b]; cnt++; }
    }
    return cnt > 0 ? sum / cnt : -14;
  });
  const refMean = (raw[1] + raw[2] + raw[3]) / 3;
  return raw.map((v) => v - refMean);
}

/** Built-in mastering targets (Streaming platforms + Golden Curves from golden-curves.json). */
export const MASTERING_TARGETS = Object.freeze({
  spotify: {
    id: "spotify",
    name: "Spotify Streaming (-14 LUFS)",
    lufs: -14.0,
    ceilingDb: -1.0,
    crestDb: 9.5,
    correlationRange: [0.25, 0.95],
    minBassCorrelation: 0.7,
    bandOffsetsDb: [1.5, 0.5, 0.0, -0.5, -2.5],
  },
  apple_music: {
    id: "apple_music",
    name: "Apple Music (-16 LUFS)",
    lufs: -16.0,
    ceilingDb: -1.0,
    crestDb: 10.5,
    correlationRange: [0.25, 0.95],
    minBassCorrelation: 0.7,
    bandOffsetsDb: [1.0, 0.5, 0.0, -0.5, -2.5],
  },
  club: {
    id: "club",
    name: "Club / DJ Master (-8.5 LUFS)",
    lufs: -8.5,
    ceilingDb: -0.8,
    crestDb: 6.5,
    correlationRange: [0.35, 0.98],
    minBassCorrelation: 0.85,
    bandOffsetsDb: [3.0, 1.0, 0.0, 0.0, -1.5],
  },
  modern_electronic: {
    id: "modern_electronic",
    name: "Modern Electronic (Golden Curve)",
    lufs: GOLDEN_CURVES.Modern_Electronic.lufs,
    ceilingDb: -1.0,
    crestDb: GOLDEN_CURVES.Modern_Electronic.crest,
    correlationRange: [0.25, 0.95],
    minBassCorrelation: 0.8,
    barkTarget: GOLDEN_CURVES.Modern_Electronic.barkTarget,
    bandOffsetsDb: barkTargetTo5BandOffsets(GOLDEN_CURVES.Modern_Electronic.barkTarget),
  },
  audiophile_acoustic: {
    id: "audiophile_acoustic",
    name: "Audiophile Acoustic (Golden Curve)",
    lufs: GOLDEN_CURVES.Audiophile_Acoustic.lufs,
    ceilingDb: -1.0,
    crestDb: GOLDEN_CURVES.Audiophile_Acoustic.crest,
    correlationRange: [0.2, 0.92],
    minBassCorrelation: 0.65,
    barkTarget: GOLDEN_CURVES.Audiophile_Acoustic.barkTarget,
    bandOffsetsDb: barkTargetTo5BandOffsets(GOLDEN_CURVES.Audiophile_Acoustic.barkTarget),
  },
});

export const DEFAULT_CHAIN_PARAMS = Object.freeze({
  eqGainsDb: [0, 0, 0, 0, 0],
  dynamics: {
    enabled: false,
    thresholdDb: -14,
    ratio: 1.5,
    kneeDb: 6,
    attackMs: 12,
    releaseMs: 100,
    makeupDb: 0,
  },
  stereo: {
    width: 1.0,
    monoBelowHz: 0,
  },
  loudness: {
    gainDb: 0,
    ceilingDb: -1.0,
    limiterEnabled: false,
  },
});

function cloneChainParams(p) {
  return {
    eqGainsDb: p.eqGainsDb.slice(),
    dynamics: { ...p.dynamics },
    stereo: { ...p.stereo },
    loudness: { ...p.loudness },
  };
}

function bufferChannels(buffer) {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  return [ch0, ch1];
}

function makeBufferLike(L, R, sampleRate) {
  return {
    numberOfChannels: 2,
    sampleRate,
    length: L.length,
    duration: L.length / sampleRate,
    getChannelData: (c) => (c === 0 ? L : R),
  };
}

/**
 * Measure multi-dimensional audio physics for closed-loop mastering (CL-1).
 * @param {AudioBuffer} buffer
 */
export function measureMasterState(buffer) {
  const sr = buffer.sampleRate;
  const [L, R] = bufferChannels(buffer);
  const n = L.length;

  // 1. BS.1770-4 LUFS & 4x oversampled True Peak
  const lufsRes = new LUFSMeter(sr).analyzeBuffer(buffer);
  const lufs = Number.isFinite(lufsRes.integratedLUFS) ? lufsRes.integratedLUFS : -70;
  const tpL = computeTruePeak4x(L);
  const tpR = computeTruePeak4x(R);
  const truePeakDb = Math.max(tpL.dbTP, tpR.dbTP);

  // 2. RMS, sample peak, Crest factor, PLR
  let sumSq = 0;
  let samplePeak = 0;
  for (let i = 0; i < n; i++) {
    const aL = Math.abs(L[i]), aR = Math.abs(R[i]);
    if (aL > samplePeak) samplePeak = aL;
    if (aR > samplePeak) samplePeak = aR;
    sumSq += 0.5 * (L[i] * L[i] + R[i] * R[i]);
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const rmsDb = gainToDb(rms);
  const samplePeakDb = gainToDb(samplePeak);
  const crestDb = samplePeakDb - rmsDb;
  const plrDb = truePeakDb - lufs;

  // 3. Stereo correlation (full-band + sub-120 Hz bass-mono check + mono-sum energy loss)
  const correlation = stereoCorrelation(buffer);
  const monoCheck = monoSumCheck(L, R);

  const lpL = new Biquad(sr); lpL.set("lowpass", 120, Math.SQRT1_2);
  const lpR = new Biquad(sr); lpR.set("lowpass", 120, Math.SQRT1_2);
  let bDot = 0, bL2 = 0, bR2 = 0;
  for (let i = 0; i < n; i++) {
    const bl = lpL.process(L[i]);
    const br = lpR.process(R[i]);
    bDot += bl * br;
    bL2 += bl * bl;
    bR2 += br * br;
  }
  const bassCorrelation = (bL2 + bR2) > 1e-14 ? clamp(bDot / Math.sqrt(bL2 * bR2 + 1e-24), -1, 1) : 1.0;

  // 4. Averaged Welch power spectrum -> 24 Bark bands + 5 level-invariant EQ bands
  const fftSize = 4096;
  const hop = 2048;
  const nBins = (fftSize >>> 1) + 1;
  const binHz = sr / fftSize;
  const win = hannWindow(fftSize);
  const avgPow = new Float64Array(nBins);
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  let frames = 0;

  for (let off = 0; off + fftSize <= n; off += hop) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = 0.5 * (L[off + i] + R[off + i]) * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 0; k < nBins; k++) {
      avgPow[k] += re[k] * re[k] + im[k] * im[k];
    }
    frames++;
  }
  if (frames === 0 && n > 0) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = i < n ? 0.5 * (L[i] + R[i]) * win[i] : 0;
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 0; k < nBins; k++) avgPow[k] = re[k] * re[k] + im[k] * im[k];
    frames = 1;
  }
  for (let k = 0; k < nBins; k++) avgPow[k] /= frames;

  const barkDb = Array.from(barkBandEnergies(avgPow, binHz));

  // Level-invariant 5-band spectral profile normalized by 100 Hz - 8 kHz mean energy (oXygen rule)
  const rawBandDb = MASTER_EQ_BANDS.map((band) => {
    const loBin = Math.max(1, Math.floor(band.lo / binHz));
    const hiBin = Math.min(nBins - 1, Math.ceil(band.hi / binHz));
    let sum = 0;
    let cnt = 0;
    for (let k = loBin; k <= hiBin; k++) { sum += avgPow[k]; cnt++; }
    return 10 * Math.log10(Math.max(1e-24, sum / Math.max(1, cnt)));
  });

  // Reference anchor mean over populated midrange bands (100 Hz - 5.5 kHz: bands 1, 2, 3)
  // Ignore near-silent bins (>30 dB below peak band) so sparse harmonic mixes never skew the anchor
  const maxRawBand = Math.max(...rawBandDb);
  const anchorVals = [rawBandDb[1], rawBandDb[2], rawBandDb[3]].filter((v) => v >= maxRawBand - 30);
  const anchorMean = anchorVals.length > 0
    ? anchorVals.reduce((a, b) => a + b, 0) / anchorVals.length
    : (rawBandDb[1] + rawBandDb[2] + rawBandDb[3]) / 3;
  // Estimate analysis noise floor from the 10th-percentile Welch PSD bin across 20 Hz..20 kHz
  const sortedBins = [];
  for (let k = 1; k < nBins; k++) sortedBins.push(10 * Math.log10(Math.max(1e-24, avgPow[k])));
  sortedBins.sort((a, b) => a - b);
  const noiseFloorDb = sortedBins[Math.floor(sortedBins.length * 0.10)] ?? -120;
  // A band is active when its absolute energy is well above the analysis floor (-90 dBFS)
  // AND above the signal's spectral noise floor (+8 dB) AND within 55 dB dynamic range of peak band.
  // This lets genuinely dark mixes (e.g. LP @ 6 kHz) receive bounded air boosts while ignoring truly empty bands.
  const bandActive = rawBandDb.map((v) =>
    v > -90 &&
    v > noiseFloorDb + 8 &&
    v >= maxRawBand - 55
  );
  // Clamp level-invariant offsets to physically meaningful [-18, +18] dB bounds (prevents -67 dB empty-band artifacts)
  const bandOffsetsDb = rawBandDb.map((v) => clamp(v - anchorMean, -18, 18));

  return {
    lufs,
    truePeakDb,
    samplePeakDb,
    rmsDb,
    crestDb,
    plrDb,
    correlation,
    bassCorrelation,
    monoEnergyLossDb: monoCheck.energyLossDb,
    barkDb,
    bandOffsetsDb,
    bandActive,
  };
}

/**
 * Build a level-invariant mastering target directly from a reference track (oXygen rule, CL-3).
 * Volume differences between the reference and mix are stripped from bandOffsetsDb.
 */
export function buildTargetFromReference(refBuffer, options = {}) {
  const m = measureMasterState(refBuffer);
  return {
    id: "reference",
    name: options.name || "Reference Track (Level-Invariant)",
    lufs: options.useReferenceLufs ? clamp(m.lufs, -24, -6) : (options.targetLufs ?? -14.0),
    ceilingDb: options.ceilingDb ?? -1.0,
    crestDb: clamp(m.crestDb, 5.0, 16.0),
    correlationRange: [Math.max(0.1, m.correlation - 0.25), Math.min(0.98, m.correlation + 0.25)],
    minBassCorrelation: Math.max(0.65, Math.min(0.9, m.bassCorrelation)),
    bandOffsetsDb: m.bandOffsetsDb.slice(),
    barkTarget: m.barkDb.slice(),
  };
}

/**
 * Pure-JS lookahead brickwall true-peak limiter with 4x oversampled ceiling verification.
 * Guarantees rendered output never exceeds ceilingDb on 4x true-peak metering (Rule 7.2).
 */
function applyOfflineTruePeakLimiter(L, R, sampleRate, ceilingDb) {
  const n = L.length;
  const ceilingLin = dbToGain(ceilingDb - 0.08); // 0.08 dB safety margin for 4x intersample peaks
  const lookahead = Math.max(16, Math.round(0.004 * sampleRate)); // 4 ms lookahead
  const releaseCoeff = Math.exp(-1 / (0.060 * sampleRate));       // 60 ms release

  // Compute per-sample peak envelope looking ahead L samples
  const gainCurve = new Float32Array(n);
  gainCurve.fill(1.0);
  let smoothedGain = 1.0;

  for (let i = 0; i < n; i++) {
    let winPeak = 0;
    const end = Math.min(n, i + lookahead);
    for (let j = i; j < end; j++) {
      const aL = Math.abs(L[j]), aR = Math.abs(R[j]);
      if (aL > winPeak) winPeak = aL;
      if (aR > winPeak) winPeak = aR;
    }
    const needed = winPeak > ceilingLin ? ceilingLin / winPeak : 1.0;
    if (needed < smoothedGain) {
      // Instant downward attack to prevent overshoot
      smoothedGain = needed;
    } else {
      smoothedGain = releaseCoeff * smoothedGain + (1 - releaseCoeff) * needed;
    }
    gainCurve[i] = smoothedGain;
  }

  for (let i = 0; i < n; i++) {
    L[i] *= gainCurve[i];
    R[i] *= gainCurve[i];
  }

  // Final 4x oversampled ceiling verification trim if any ISP still peaks above ceilingDb
  const tp = Math.max(computeTruePeak4x(L).dbTP, computeTruePeak4x(R).dbTP);
  if (tp > ceilingDb) {
    const trim = dbToGain(ceilingDb - tp - 0.05);
    for (let i = 0; i < n; i++) {
      L[i] *= trim;
      R[i] *= trim;
    }
  }
}

/**
 * Pure-JS offline master chain renderer (Rule 6.1 order: EQ -> Dynamics -> Stereo -> Loudness/Limiter).
 * Always renders from the unmodified sourceBuffer so iterations never compound quantization error.
 *
 * @param {AudioBuffer} sourceBuffer
 * @param {typeof DEFAULT_CHAIN_PARAMS} chainParams
 */
export function renderMasterChainOffline(sourceBuffer, chainParams) {
  const sr = sourceBuffer.sampleRate;
  const [srcL, srcR] = bufferChannels(sourceBuffer);
  const n = srcL.length;
  const L = srcL.slice();
  const R = srcR.slice();

  // Stage 1: 5-Band Mastering EQ (RBJ TDF-II biquads, fc clamped <= 0.49*sr)
  for (let b = 0; b < MASTER_EQ_BANDS.length; b++) {
    const gainDb = clamp(chainParams.eqGainsDb[b] || 0, -4.5, 4.5);
    if (Math.abs(gainDb) < 0.05) continue;
    const spec = MASTER_EQ_BANDS[b];
    const fL = new Biquad(sr); fL.set(spec.type, spec.freq, spec.q, gainDb);
    const fR = new Biquad(sr); fR.set(spec.type, spec.freq, spec.q, gainDb);
    for (let i = 0; i < n; i++) {
      L[i] = fL.process(L[i]);
      R[i] = fR.process(R[i]);
    }
  }

  // Stage 2: Dynamics (3-band LR4 multiband glue compression when enabled)
  if (chainParams.dynamics?.enabled) {
    const d = chainParams.dynamics;
    const mb = new MultibandSidechainKernel(sr);
    const bandCfg = {
      thresholdDb: clamp(d.thresholdDb ?? -14, -36, 0),
      ratio: clamp(d.ratio ?? 1.5, 1, 8),
      kneeDb: clamp(d.kneeDb ?? 6, 0, 12),
      attackMs: clamp(d.attackMs ?? 12, 1, 80),
      releaseMs: clamp(d.releaseMs ?? 100, 20, 400),
      makeupDb: clamp(d.makeupDb ?? 0, -6, 12),
      sidechainSource: "BAND",
    };
    mb.setParams({ bypass: false, bands: [bandCfg, bandCfg, bandCfg] });
    for (let off = 0; off < n; off += 128) {
      const len = Math.min(128, n - off);
      mb.process([L.subarray(off, off + len), R.subarray(off, off + len)], len);
    }
  }

  // Stage 3: Stereo Imager & Bass-Mono (Rule 5.4 width <= 2.0, Rule 5.5 bass-mono)
  const width = clamp(chainParams.stereo?.width ?? 1.0, 0.2, 2.0);
  const monoBelowHz = clamp(chainParams.stereo?.monoBelowHz ?? 0, 0, 250);
  if (Math.abs(width - 1.0) > 0.01 || monoBelowHz > 20) {
    const ms = new MidSideKernel(sr);
    ms.setParams({
      bypass: false,
      monoBelowHz: monoBelowHz > 20 ? monoBelowHz : 20,
      widthLow: monoBelowHz > 20 ? 0.0 : width,
      widthMid: width,
      widthHigh: width,
    });
    if (typeof ms.snapBypass === "function") ms.snapBypass();
    for (let off = 0; off < n; off += 128) {
      const len = Math.min(128, n - off);
      ms.process([L.subarray(off, off + len), R.subarray(off, off + len)], len);
    }
  }

  // Stage 4: Loudness Gain + Lookahead True-Peak Limiter (Rule 7.2 ceiling)
  const gainDb = clamp(chainParams.loudness?.gainDb ?? 0, -18, 24);
  if (Math.abs(gainDb) > 0.01) {
    const g = dbToGain(gainDb);
    for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
  }
  if (chainParams.loudness?.limiterEnabled) {
    const ceilingDb = clamp(chainParams.loudness.ceilingDb ?? -1.0, -6.0, -0.1);
    applyOfflineTruePeakLimiter(L, R, sr, ceilingDb);
  }

  return makeBufferLike(L, R, sr);
}

/**
 * Compute normalized errors across the 4 specialists (EQ, Dynamics, Stereo, Loudness).
 * Any specialist with normalizedError <= 1.0 is inside tolerance.
 */
function evaluateErrors(metrics, target, tolerances) {
  // 1. Loudness & True Peak error
  const lufsErr = Math.abs(metrics.lufs - target.lufs);
  const tpOver = Math.max(0, metrics.truePeakDb - target.ceilingDb);
  const loudnessNorm = Math.max(lufsErr / tolerances.lufs, tpOver > 0.05 ? (tpOver / 0.2) + 1.5 : 0);

  // 2. EQ error (largest level-invariant band deviation)
  let worstBandIdx = 0;
  let worstBandDelta = 0;
  for (let b = 0; b < 5; b++) {
    if (metrics.bandActive && !metrics.bandActive[b]) continue;
    const delta = clamp(target.bandOffsetsDb[b] - metrics.bandOffsetsDb[b], -18, 18);
    if (Math.abs(delta) > Math.abs(worstBandDelta)) {
      worstBandDelta = delta;
      worstBandIdx = b;
    }
  }
  const eqNorm = Math.abs(worstBandDelta) / tolerances.eqDb;

  // 3. Stereo error (bass-mono sub correlation or full-band correlation)
  const bassCorrDeficit = Math.max(0, (target.minBassCorrelation ?? 0.7) - metrics.bassCorrelation);
  const [corrMin, corrMax] = target.correlationRange || [0.25, 0.95];
  const corrErr = metrics.correlation < corrMin
    ? (corrMin - metrics.correlation)
    : metrics.correlation > corrMax
      ? (metrics.correlation - corrMax)
      : 0;
  const stereoNorm = Math.max(bassCorrDeficit / 0.15, corrErr / 0.15);

  // 4. Dynamics error (crest factor deviation)
  const crestDelta = metrics.crestDb - target.crestDb; // positive -> too dynamic, negative -> over-compressed
  const dynamicsNorm = Math.abs(crestDelta) / tolerances.crestDb;

  const totalError = loudnessNorm + eqNorm + stereoNorm + dynamicsNorm;
  return {
    totalError,
    loudness: { norm: loudnessNorm, lufsErr, tpOver, deltaLufs: target.lufs - metrics.lufs },
    eq: { norm: eqNorm, worstBandIdx, worstBandDelta },
    stereo: { norm: stereoNorm, bassCorrDeficit, corrErr, correlation: metrics.correlation, bassCorrelation: metrics.bassCorrelation },
    dynamics: { norm: dynamicsNorm, crestDelta },
  };
}

/**
 * Run the Closed-Loop Mastering Assistant (headroom / oXygen architecture, CL-1/2/3).
 *
 * @param {AudioBuffer} sourceBuffer
 * @param {object} [options]
 * @param {string|object} [options.target="spotify"] Target key in MASTERING_TARGETS or custom target object
 * @param {number} [options.maxIterations=6]
 * @param {object} [options.tolerances]
 * @returns {{
 *   target: object,
 *   converged: boolean,
 *   initialMetrics: object,
 *   finalMetrics: object,
 *   initialErrorScore: number,
 *   finalErrorScore: number,
 *   chainParams: typeof DEFAULT_CHAIN_PARAMS,
 *   iterations: Array<{
 *     iteration: number,
 *     specialist: "EQ"|"Dynamics"|"Stereo"|"Loudness",
 *     reason: string,
 *     patch: object,
 *     beforeError: number,
 *     afterError: number,
 *     metrics: object
 *   }>,
 *   renderedBuffer: AudioBuffer
 * }}
 */
export function runClosedLoopMaster(sourceBuffer, options = {}) {
  const target = typeof options.target === "string"
    ? (MASTERING_TARGETS[options.target] || MASTERING_TARGETS.spotify)
    : (options.target || MASTERING_TARGETS.spotify);

  const maxIterations = clamp(options.maxIterations ?? 6, 1, 12);
  const tolerances = {
    lufs: options.tolerances?.lufs ?? 0.6,
    eqDb: options.tolerances?.eqDb ?? 1.8,
    crestDb: options.tolerances?.crestDb ?? 2.2,
  };

  let chainParams = cloneChainParams(DEFAULT_CHAIN_PARAMS);
  chainParams.loudness.ceilingDb = target.ceilingDb ?? -1.0;

  let currentBuffer = sourceBuffer;
  const initialMetrics = measureMasterState(sourceBuffer);
  let currentMetrics = initialMetrics;
  let errs = evaluateErrors(currentMetrics, target, tolerances);
  const initialErrorScore = errs.totalError;

  const iterations = [];
  let converged = false;

  // Signal-flow ordering: shape Stereo / EQ / Dynamics first, reserve final pass(es) for Loudness + True-Peak ceiling
  const nonLoudnessBudget = Math.max(0, maxIterations - 1);
  let dynDone = false;
  let stereoDone = false;

  for (let iter = 1; iter <= maxIterations; iter++) {
    const inFinalLoudnessPhase = iter > nonLoudnessBudget;

    const nonLoudCandidates = inFinalLoudnessPhase ? [] : [
      { name: "Stereo",   norm: errs.stereo.norm },
      { name: "EQ",       norm: errs.eq.norm },
      { name: "Dynamics", norm: errs.dynamics.norm },
    ].filter((c) => {
      if (c.norm <= 1.0) return false;
      if (c.name === "EQ") {
        const cur = chainParams.eqGainsDb[errs.eq.worstBandIdx];
        if (errs.eq.worstBandDelta > 0 && cur >= 4.45) return false;
        if (errs.eq.worstBandDelta < 0 && cur <= -4.45) return false;
      }
      if (c.name === "Stereo") {
        if (stereoDone) return false;
        if (errs.stereo.bassCorrDeficit > 0 && chainParams.stereo.monoBelowHz >= 120 && errs.stereo.corrErr <= 0) return false;
      }
      if (c.name === "Dynamics") {
        if (dynDone) return false;
        if (errs.dynamics.crestDelta < 0 && !chainParams.dynamics.enabled) return false;
        if (errs.dynamics.crestDelta > 0 && chainParams.dynamics.ratio >= 4.5) return false;
      }
      return true;
    });

    let chosen = null;
    if (nonLoudCandidates.length > 0) {
      nonLoudCandidates.sort((a, b) => b.norm - a.norm);
      chosen = nonLoudCandidates[0].name;
    } else if (errs.loudness.lufsErr > 0.45 || errs.loudness.tpOver > 0.02 || errs.loudness.norm > 0.85) {
      chosen = "Loudness";
    } else {
      converged = true;
      break;
    }

    const beforeError = errs.totalError;

    // Build candidate patch with optional damping factor (1.0 full step, 0.5 damped backoff)
    const buildCandidate = (damp) => {
      const nextParams = cloneChainParams(chainParams);
      let reason = "";
      let patch = {};
      if (chosen === "Stereo") {
        if (errs.stereo.bassCorrDeficit > 0 && nextParams.stereo.monoBelowHz < 120) {
          nextParams.stereo.monoBelowHz = 120;
          patch = { monoBelowHz: 120 };
          reason = `Sub-120 Hz correlation is ${currentMetrics.bassCorrelation.toFixed(2)} (< ${target.minBassCorrelation.toFixed(2)}); engaged 120 Hz bass-mono.`;
        } else {
          const [cMin, cMax] = target.correlationRange || [0.25, 0.95];
          const step = (currentMetrics.correlation < cMin ? -0.2 : 0.15) * damp;
          nextParams.stereo.width = clamp(nextParams.stereo.width + step, 0.4, 2.0);
          patch = { width: Math.round(nextParams.stereo.width * 100) / 100 };
          reason = `Stereo correlation is ${currentMetrics.correlation.toFixed(2)}; adjusted width to ${patch.width.toFixed(2)}x.`;
        }
        // Keep stereo imaging level-invariant so bass-mono/width edits don't shift LUFS
        const stProbe = measureMasterState(renderMasterChainOffline(sourceBuffer, nextParams));
        const stLufsShift = currentMetrics.lufs - stProbe.lufs;
        if (Number.isFinite(stLufsShift) && Math.abs(stLufsShift) > 0.1) {
          nextParams.loudness.gainDb = Math.round(clamp(nextParams.loudness.gainDb + stLufsShift, -18, 24) * 100) / 100;
        }
      } else if (chosen === "EQ") {
        const bIdx = errs.eq.worstBandIdx;
        const band = MASTER_EQ_BANDS[bIdx];
        const stepDb = clamp(errs.eq.worstBandDelta * 0.75 * damp, -3.0, 3.0);
        const newGain = Math.round(clamp(nextParams.eqGainsDb[bIdx] + stepDb, -4.5, 4.5) * 100) / 100;
        nextParams.eqGainsDb[bIdx] = newGain;
        // Compensate loudness shift from tonal EQ so EQ remains level-invariant and never worsens loudness error
        const eqProbe = measureMasterState(renderMasterChainOffline(sourceBuffer, nextParams));
        const eqLufsShift = currentMetrics.lufs - eqProbe.lufs;
        if (Number.isFinite(eqLufsShift) && Math.abs(eqLufsShift) > 0.1) {
          nextParams.loudness.gainDb = Math.round(clamp(nextParams.loudness.gainDb + eqLufsShift, -18, 24) * 100) / 100;
        }
        patch = { band: band.id, freqHz: band.freq, gainDb: newGain };
        reason = `${band.label} level-invariant offset is ${errs.eq.worstBandDelta > 0 ? "below" : "above"} target by ${Math.abs(errs.eq.worstBandDelta).toFixed(1)} dB; set ${band.id} EQ to ${newGain > 0 ? "+" : ""}${newGain.toFixed(2)} dB.`;
      } else if (chosen === "Dynamics") {
        if (errs.dynamics.crestDelta > 0) {
          nextParams.dynamics.enabled = true;
          nextParams.dynamics.ratio = Math.round(clamp((nextParams.dynamics.ratio || 1.3) + 0.5 * damp, 1.3, 4.0) * 100) / 100;
          nextParams.dynamics.thresholdDb = Math.round(clamp(currentMetrics.rmsDb - 1.5, -28, -8) * 10) / 10;
          // Auto-compensate makeup gain so glue compression does not cause loudness oscillation
          const probe = renderMasterChainOffline(sourceBuffer, nextParams);
          const probeM = measureMasterState(probe);
          const grDelta = currentMetrics.lufs - probeM.lufs;
          if (Number.isFinite(grDelta) && Math.abs(grDelta) > 0.2) {
            nextParams.loudness.gainDb = Math.round(clamp(nextParams.loudness.gainDb + grDelta, -18, 24) * 100) / 100;
          }
          patch = { enabled: true, thresholdDb: nextParams.dynamics.thresholdDb, ratio: nextParams.dynamics.ratio };
          reason = `Crest factor is ${currentMetrics.crestDb.toFixed(1)} dB (target ${target.crestDb.toFixed(1)} dB); applied bounded glue compression (${nextParams.dynamics.ratio}:1 @ ${nextParams.dynamics.thresholdDb} dB, loudness-compensated).`;
        } else {
          nextParams.dynamics.enabled = false;
          nextParams.dynamics.ratio = 1.0;
          patch = { enabled: false };
          reason = `Crest factor is ${currentMetrics.crestDb.toFixed(1)} dB (below target ${target.crestDb.toFixed(1)} dB); bypassed master compression to preserve transients.`;
        }
      } else {
        // Loudness specialist (always final stage): exact bounded makeup gain + lookahead true-peak ceiling
        const stepGain = clamp(errs.loudness.deltaLufs * damp, -12, 14);
        nextParams.loudness.gainDb = Math.round(clamp(nextParams.loudness.gainDb + stepGain, -18, 24) * 100) / 100;
        nextParams.loudness.limiterEnabled = true;
        nextParams.loudness.ceilingDb = target.ceilingDb ?? -1.0;
        patch = { gainDb: nextParams.loudness.gainDb, ceilingDb: nextParams.loudness.ceilingDb, limiterEnabled: true };
        reason = `Integrated loudness is ${currentMetrics.lufs.toFixed(1)} LUFS (target ${target.lufs.toFixed(1)} LUFS, TP ${currentMetrics.truePeakDb.toFixed(2)} dBTP); set gain ${nextParams.loudness.gainDb >= 0 ? "+" : ""}${nextParams.loudness.gainDb.toFixed(2)} dB with ${nextParams.loudness.ceilingDb.toFixed(1)} dBTP limiter.`;
      }
      const nextBuffer = renderMasterChainOffline(sourceBuffer, nextParams);
      const nextMetrics = measureMasterState(nextBuffer);
      const nextErrs = evaluateErrors(nextMetrics, target, tolerances);
      return { nextParams, nextBuffer, nextMetrics, nextErrs, reason, patch };
    };

    // Monotonic acceptance gate with damped backoff (1.0 -> 0.5)
    let accepted = null;
    for (const damp of [1.0, 0.5]) {
      const cand = buildCandidate(damp);
      if (cand.nextErrs.totalError < beforeError - 1e-4) {
        accepted = cand;
        break;
      }
    }

    if (!accepted) {
      if (chosen === "Dynamics") { dynDone = true; continue; }
      if (chosen === "Stereo") { stereoDone = true; continue; }
      if (chosen === "Loudness") break;
      // Skip un-improvable non-loudness specialist and move to Loudness
      if (chosen === "EQ") {
        // Prevent re-picking this same band if damped step couldn't reduce total error
        chainParams.eqGainsDb[errs.eq.worstBandIdx] = errs.eq.worstBandDelta > 0 ? 4.5 : -4.5;
        continue;
      }
      break;
    }

    chainParams = accepted.nextParams;
    currentBuffer = accepted.nextBuffer;
    currentMetrics = accepted.nextMetrics;
    errs = accepted.nextErrs;

    iterations.push({
      iteration: iterations.length + 1,
      specialist: chosen,
      reason: accepted.reason,
      patch: accepted.patch,
      beforeError,
      afterError: errs.totalError,
      metrics: currentMetrics,
    });

    if (errs.loudness.lufsErr <= 0.5 && errs.loudness.tpOver <= 0.05 &&
        errs.eq.norm <= 1.0 && errs.stereo.norm <= 1.0 && errs.dynamics.norm <= 1.0) {
      converged = true;
      break;
    }
  }

  // Final convergence check: if loudness is within ±0.5 LU, TP <= ceiling, and no actionable specialist can reduce error further
  if (!converged && errs.loudness.lufsErr <= 0.5 && errs.loudness.tpOver <= 0.05 && errs.stereo.norm <= 1.0 && errs.eq.norm <= 1.0) {
    converged = true;
  }

  return {
    target,
    converged,
    initialMetrics,
    finalMetrics: currentMetrics,
    initialErrorScore,
    finalErrorScore: errs.totalError,
    chainParams,
    iterations,
    renderedBuffer: currentBuffer,
  };
}
