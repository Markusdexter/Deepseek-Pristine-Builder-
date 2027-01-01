/**
 * AetherMix Pro v1.4 — Long-Term Room Resonance Detector (Pristine Rule 1.4)
 *
 * Implements Welch long-term averaged power spectral density estimation over a
 * 10-30 s analysis window (or full buffer if shorter) to isolate persistent room
 * modes from single-frame noise and brief musical transients.
 *
 * Method:
 *   1. Mono-sum input buffer and slice to the configured analysis window (default 10-30 s).
 *   2. Compute Hann-windowed, 50% overlapping FFT frames (default N=8192 for ~5.86 Hz bin spacing at 48 kHz).
 *   3. Accumulate both the long-term mean power spectrum and per-sub-segment spectra
 *      (split into >= 5 equal time slices) to score temporal persistence (0..1).
 *   4. Compute a local median spectral baseline around each bin (±1/3 octave) so broad
 *      tonal tilt does not trigger false resonance hits.
 *   5. Extract local peaks exceeding minProminenceDb and minPersistence, refine peak
 *      frequency via log-magnitude parabolic interpolation, and compute Q = f0 / BW_-3dB
 *      by linear dB interpolation of the -3 dB crossings relative to the peak.
 *   6. Propose bounded narrow corrective EQ cuts (Rule 1.3: Q >= 3.0, gain in [-6, -1] dB).
 *
 * Pure ES module, zero DOM/Web Audio dependencies. Runs identically in Node, main thread, and Worker.
 */

import { fftRadix2, hannWindow } from "../analysis.js";
import { kahanSum } from "../pristine-dsp.js";

const EPS_POWER = 1e-24;
const DB_FLOOR = -120;

function powerToDb(p) {
  return p > EPS_POWER ? Math.max(DB_FLOOR, 10 * Math.log10(p)) : DB_FLOOR;
}

function toMonoFloat32(input, sampleRateOverride) {
  if (input instanceof Float32Array) {
    return { mono: input, sampleRate: sampleRateOverride || 48000 };
  }
  if (input && typeof input.getChannelData === "function") {
    const sr = sampleRateOverride || input.sampleRate || 48000;
    const chCount = input.numberOfChannels || 1;
    const len = input.length || input.getChannelData(0).length;
    if (chCount === 1) {
      return { mono: input.getChannelData(0), sampleRate: sr };
    }
    const mono = new Float32Array(len);
    const inv = 1 / chCount;
    for (let c = 0; c < chCount; c++) {
      const ch = input.getChannelData(c);
      for (let i = 0; i < len; i++) mono[i] += ch[i] * inv;
    }
    return { mono, sampleRate: sr };
  }
  if (Array.isArray(input) && input.length > 0 && input[0] instanceof Float32Array) {
    const sr = sampleRateOverride || 48000;
    const len = input[0].length;
    const mono = new Float32Array(len);
    const inv = 1 / input.length;
    for (let c = 0; c < input.length; c++) {
      for (let i = 0; i < len; i++) mono[i] += input[c][i] * inv;
    }
    return { mono, sampleRate: sr };
  }
  throw new TypeError("detectLongTermResonances: expected Float32Array, Float32Array[], or AudioBuffer-like object");
}

function medianOf(arr) {
  if (arr.length === 0) return DB_FLOOR;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = sorted.length >>> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Compute local median spectral envelope around each FFT bin using a ±1/3-octave
 * neighborhood (minimum ±4 bins, excluding the immediate peak core ±1 bin).
 * @param {Float32Array} specDb
 * @param {number} binHz
 * @param {number} minBin
 * @param {number} maxBin
 * @returns {Float32Array}
 */
export function computeSpectralBaselineDb(specDb, binHz, minBin, maxBin) {
  const nBins = specDb.length;
  const baseline = new Float32Array(nBins);
  baseline.fill(DB_FLOOR);
  const octaveFactor = Math.pow(2, 1 / 3); // ±1/3 octave
  for (let k = minBin; k <= maxBin; k++) {
    const f = k * binHz;
    const lo = Math.max(1, Math.min(k - 4, Math.floor((f / octaveFactor) / binHz)));
    const hi = Math.min(nBins - 1, Math.max(k + 4, Math.ceil((f * octaveFactor) / binHz)));
    const vals = [];
    for (let j = lo; j <= hi; j++) {
      if (Math.abs(j - k) <= 1) continue;
      vals.push(specDb[j]);
    }
    baseline[k] = vals.length > 0 ? medianOf(vals) : specDb[k];
  }
  return baseline;
}

/**
 * Parabolic (quadratic) interpolation in dB around peak bin k.
 * Returns fractional bin offset delta in [-0.5, 0.5] and interpolated peak dB.
 */
function parabolicPeak(specDb, k) {
  const yL = specDb[Math.max(0, k - 1)];
  const y0 = specDb[k];
  const yR = specDb[Math.min(specDb.length - 1, k + 1)];
  const denom = yL - 2 * y0 + yR;
  if (Math.abs(denom) < 1e-12) return { delta: 0, peakDb: y0 };
  const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (yL - yR)) / denom));
  const peakDb = y0 - 0.25 * (yL - yR) * delta;
  return { delta, peakDb };
}

/**
 * Estimate -3 dB bandwidth and Q around peak bin k using linear dB interpolation.
 */
function estimatePeakQ(specDb, peakBin, freqHz, peakDb, binHz, baselineDb) {
  // For narrow modes sitting on noise, the -3 dB point is measured relative to the peak,
  // clamped above the baseline so we don't wander into adjacent noise floor.
  const targetDb = Math.max(peakDb - 3.0103, baselineDb + 1.0);
  let fLow = Math.max(binHz, freqHz - binHz);
  let fHigh = freqHz + binHz;

  // Walk left until crossing below targetDb
  for (let k = peakBin; k > 1; k--) {
    if (specDb[k - 1] <= targetDb) {
      const yHi = specDb[k];
      const yLo = specDb[k - 1];
      const frac = yHi !== yLo ? (yHi - targetDb) / (yHi - yLo) : 0.5;
      fLow = (k - Math.max(0, Math.min(1, frac))) * binHz;
      break;
    }
    if (peakBin - k > 64) {
      fLow = (k - 1) * binHz;
      break;
    }
  }

  // Walk right until crossing below targetDb
  const maxK = specDb.length - 2;
  for (let k = peakBin; k < maxK; k++) {
    if (specDb[k + 1] <= targetDb) {
      const yHi = specDb[k];
      const yLo = specDb[k + 1];
      const frac = yHi !== yLo ? (yHi - targetDb) / (yHi - yLo) : 0.5;
      fHigh = (k + Math.max(0, Math.min(1, frac))) * binHz;
      break;
    }
    if (k - peakBin > 64) {
      fHigh = (k + 1) * binHz;
      break;
    }
  }

  const bwHz = Math.max(binHz * 0.5, fHigh - fLow);
  const q = Math.max(0.5, Math.min(100, freqHz / bwHz));
  return { fLow, fHigh, bwHz, q };
}

/**
 * Detect persistent room resonances over a long-term (10-30 s) averaged spectrum.
 *
 * @param {Float32Array|Float32Array[]|AudioBuffer} input
 * @param {object} [options]
 * @param {number} [options.sampleRate] Sample rate in Hz (required if input is Float32Array)
 * @param {number} [options.fftSize=8192] Power-of-two FFT size
 * @param {number} [options.minFreq=25] Minimum frequency to scan (Hz)
 * @param {number} [options.maxFreq=8000] Maximum frequency to scan (Hz)
 * @param {number} [options.minProminenceDb=6] Minimum dB above local ±1/3-oct baseline
 * @param {number} [options.minPersistence=0.6] Minimum fraction of time segments showing the peak
 * @param {number} [options.maxResonances=12] Max resonances to return (sorted by prominence)
 * @param {number} [options.maxWindowSec=30] Cap analysis window to at most 30 s
 * @param {number} [options.segments=6] Number of time sub-segments for persistence gating
 * @returns {{
 *   sampleRate: number,
 *   fftSize: number,
 *   durationSec: number,
 *   frameCount: number,
 *   longTermWindowValid: boolean,
 *   resonances: Array<{
 *     freqHz: number,
 *     q: number,
 *     bwHz: number,
 *     peakDb: number,
 *     baselineDb: number,
 *     prominenceDb: number,
 *     persistence: number,
 *     suggestedCut: { freq: number, q: number, gainDb: number }
 *   }>,
 *   spectrumDb: Float32Array,
 *   baselineDb: Float32Array
 * }}
 */
export function detectLongTermResonances(input, options = {}) {
  const { mono, sampleRate } = toMonoFloat32(input, options.sampleRate);
  const fftSize = options.fftSize || 8192;
  const hop = fftSize >>> 1; // 50% overlap
  const minFreq = options.minFreq ?? 25;
  const maxFreq = Math.min(options.maxFreq ?? 8000, sampleRate * 0.45);
  const minProminenceDb = options.minProminenceDb ?? 6.0;
  const minPersistence = options.minPersistence ?? 0.6;
  const maxResonances = options.maxResonances ?? 12;
  const maxWindowSec = options.maxWindowSec ?? 30;
  const numSegments = Math.max(2, options.segments ?? 6);

  const maxSamples = Math.min(mono.length, Math.round(maxWindowSec * sampleRate));
  const durationSec = maxSamples / sampleRate;
  const nBins = (fftSize >>> 1) + 1;
  const binHz = sampleRate / fftSize;

  const win = hannWindow(fftSize);
  let winPowerSum = 0;
  for (let i = 0; i < fftSize; i++) winPowerSum += win[i] * win[i];
  const powerScale = 2 / (winPowerSum * fftSize); // single-sided PSD normalization

  const frameStarts = [];
  for (let off = 0; off + fftSize <= maxSamples; off += hop) {
    frameStarts.push(off);
  }
  if (frameStarts.length === 0 && maxSamples > 0) {
    frameStarts.push(0);
  }

  const totalPower = new Float64Array(nBins);
  const segPower = Array.from({ length: numSegments }, () => new Float64Array(nBins));
  const segCounts = new Int32Array(numSegments);

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let fIdx = 0; fIdx < frameStarts.length; fIdx++) {
    const start = frameStarts[fIdx];
    const seg = Math.min(numSegments - 1, Math.floor((fIdx / frameStarts.length) * numSegments));
    segCounts[seg]++;

    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      re[i] = idx < maxSamples ? mono[idx] * win[i] : 0;
      im[i] = 0;
    }
    fftRadix2(re, im);

    for (let k = 0; k < nBins; k++) {
      const p = (re[k] * re[k] + im[k] * im[k]) * powerScale;
      totalPower[k] += p;
      segPower[seg][k] += p;
    }
  }

  const frameCount = Math.max(1, frameStarts.length);
  const spectrumDb = new Float32Array(nBins);
  for (let k = 0; k < nBins; k++) {
    spectrumDb[k] = powerToDb(totalPower[k] / frameCount);
  }

  const minBin = Math.max(2, Math.floor(minFreq / binHz));
  const maxBin = Math.min(nBins - 3, Math.ceil(maxFreq / binHz));
  const baselineDb = computeSpectralBaselineDb(spectrumDb, binHz, minBin, maxBin);

  // Per-segment dB spectra and baselines for temporal persistence scoring
  const segSpecDb = segPower.map((arr, s) => {
    const out = new Float32Array(nBins);
    const cnt = Math.max(1, segCounts[s]);
    for (let k = 0; k < nBins; k++) out[k] = powerToDb(arr[k] / cnt);
    return out;
  });

  const candidates = [];
  for (let k = minBin; k <= maxBin; k++) {
    const val = spectrumDb[k];
    if (val <= DB_FLOOR + 6) continue;
    // Strict local maximum
    if (val < spectrumDb[k - 1] || val < spectrumDb[k + 1]) continue;
    if (val === spectrumDb[k - 1] && val === spectrumDb[k + 1]) continue;

    const prominenceDb = val - baselineDb[k];
    if (prominenceDb < minProminenceDb) continue;

    // Temporal persistence: how many time segments exhibit this peak above local segment baseline
    let activeSegs = 0;
    let validSegs = 0;
    const segThreshold = Math.max(3.0, minProminenceDb * 0.5);
    for (let s = 0; s < numSegments; s++) {
      if (segCounts[s] === 0) continue;
      validSegs++;
      const sSpec = segSpecDb[s];
      // Estimate local segment floor around bin k (±6 bins excluding ±1)
      const floorSamples = [];
      const lo = Math.max(1, k - 8);
      const hi = Math.min(nBins - 2, k + 8);
      for (let j = lo; j <= hi; j++) {
        if (Math.abs(j - k) <= 1) continue;
        floorSamples.push(sSpec[j]);
      }
      const sBase = medianOf(floorSamples);
      const sPeak = Math.max(sSpec[k - 1], sSpec[k], sSpec[k + 1]);
      if (sPeak - sBase >= segThreshold) activeSegs++;
    }
    const persistence = validSegs > 0 ? activeSegs / validSegs : 1;
    if (persistence < minPersistence) continue;

    const { delta, peakDb } = parabolicPeak(spectrumDb, k);
    const freqHz = (k + delta) * binHz;
    const { bwHz, q } = estimatePeakQ(spectrumDb, k, freqHz, peakDb, binHz, baselineDb[k]);

    // Rule 1.3 compliant narrow cut proposal: Q >= 3.0, gain in [-6, -1.5] dB
    const cutGainDb = -Math.min(6.0, Math.max(1.5, prominenceDb * 0.45));
    const cutQ = Math.min(18.0, Math.max(3.0, q * 0.8));

    candidates.push({
      freqHz,
      q,
      bwHz,
      peakDb,
      baselineDb: baselineDb[k],
      prominenceDb,
      persistence,
      suggestedCut: {
        freq: Math.round(freqHz * 10) / 10,
        q: Math.round(cutQ * 100) / 100,
        gainDb: Math.round(cutGainDb * 100) / 100,
      },
    });
  }

  // Sort by prominence descending and merge peaks within 1/12 octave (1 semitone)
  candidates.sort((a, b) => b.prominenceDb - a.prominenceDb);
  const resonances = [];
  const semitoneRatio = Math.pow(2, 1 / 12);
  for (const c of candidates) {
    const tooClose = resonances.some((r) => {
      const ratio = c.freqHz > r.freqHz ? c.freqHz / r.freqHz : r.freqHz / c.freqHz;
      return ratio < semitoneRatio;
    });
    if (!tooClose) {
      resonances.push(c);
      if (resonances.length >= maxResonances) break;
    }
  }

  // Sanity metric using Kahan summation (Rule N.1)
  const avgEnergy = kahanSum(spectrumDb.subarray(minBin, maxBin + 1)) / Math.max(1, maxBin - minBin + 1);

  return {
    sampleRate,
    fftSize,
    durationSec,
    frameCount,
    longTermWindowValid: durationSec >= 10 && durationSec <= 30,
    avgSpectrumDb: avgEnergy,
    resonances,
    spectrumDb,
    baselineDb,
  };
}
