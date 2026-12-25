/**
 * AetherMix Pro v1.3 (analysis stream) — Onset detection & tempo estimation.
 *
 * Spectral-flux onset detection function (ODF):
 *   flux[t] = sum_k max(0, log(1 + g * |X_t[k]|) - log(1 + g * |X_{t-1}[k]|))
 * The log compression makes the flux sensitive to both loud and quiet onsets.
 *
 * Tempo is estimated from the autocorrelation of the mean-removed, half-wave-rectified ODF,
 * weighted by a log-normal prior centred near 120 BPM, with parabolic peak interpolation.
 * Candidate tempi are checked against half/double alternatives using the onset spacing.
 */

import { stftMagnitudes } from "./dsp-core.js";

/**
 * Compute the spectral-flux onset detection function.
 * @param {Float32Array} signal mono
 * @param {number} sampleRate
 * @param {{ fftSize?: number, hop?: number, compression?: number }} [opts]
 * @returns {{ flux: Float32Array, times: Float32Array, fps: number, hop: number }}
 */
export function onsetDetectionFunction(signal, sampleRate, opts = {}) {
  const fftSize = opts.fftSize || 1024;
  const hop = opts.hop || 64;
  const gamma = opts.compression || 100;
  const stft = stftMagnitudes(signal, sampleRate, { fftSize, hop });
  const frames = stft.frames;
  const flux = new Float32Array(frames);
  for (let t = 1; t < frames; t++) {
    const cur = stft.mags[t];
    const prev = stft.mags[t - 1];
    let s = 0;
    for (let k = 1; k < stft.bins; k++) {
      const d = Math.log1p(gamma * cur[k]) - Math.log1p(gamma * prev[k]);
      if (d > 0) s += d;
    }
    flux[t] = s;
  }
  return { flux, times: stft.frameTimes, fps: sampleRate / hop, hop };
}

/**
 * Adaptive-threshold peak picking on an ODF.
 * A frame is an onset if it is the local maximum within +/- preMax frames and exceeds the
 * moving mean (+/- preAvg) plus delta.
 * @returns {{ indices: number[], times: number[], strengths: number[] }}
 */
export function pickOnsets(odf, opts = {}) {
  const flux = odf.flux;
  const n = flux.length;
  const preMax = opts.preMax ?? 3;
  const postMax = opts.postMax ?? 3;
  const preAvg = opts.preAvg ?? 8;
  const postAvg = opts.postAvg ?? 8;
  const delta = opts.delta ?? 0.08;
  const wait = opts.wait ?? 4;
  let maxFlux = 0;
  for (let i = 0; i < n; i++) if (flux[i] > maxFlux) maxFlux = flux[i];
  const indices = [];
  const times = [];
  const strengths = [];
  if (maxFlux <= 1e-9) return { indices, times, strengths };
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = flux[i] / maxFlux;
    let isMax = true;
    for (let k = Math.max(0, i - preMax); k <= Math.min(n - 1, i + postMax); k++) {
      if (flux[k] > flux[i] || (k > i && flux[k] === flux[i])) { isMax = false; break; }
    }
    if (!isMax) continue;
    let mean = 0;
    let cnt = 0;
    for (let k = Math.max(0, i - preAvg); k <= Math.min(n - 1, i + postAvg); k++) { mean += flux[k] / maxFlux; cnt++; }
    mean /= Math.max(1, cnt);
    if (v < mean + delta) continue;
    if (i - last < wait) continue;
    last = i;
    indices.push(i);
    times.push(odf.times[i]);
    strengths.push(v);
  }
  return { indices, times, strengths };
}

/** Normalised autocorrelation of a signal for lags 0..maxLag. */
export function autocorrelation(x, maxLag) {
  const n = x.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= Math.max(1, n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = Math.max(0, x[i] - mean); // half-wave rectified
  const ac = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += y[i] * y[i - lag];
    ac[lag] = s / Math.max(1, n - lag);
  }
  const z = ac[0] || 1;
  for (let lag = 0; lag <= maxLag; lag++) ac[lag] /= z;
  return ac;
}

/**
 * Estimate tempo (BPM) from an ODF by autocorrelation.
 * @returns {{ bpm: number, confidence: number, candidates: { bpm: number, score: number }[] }}
 */
export function tempoFromOdf(odf, opts = {}) {
  const fps = odf.fps;
  const minBpm = opts.minBpm ?? 50;
  const maxBpm = opts.maxBpm ?? 210;
  const priorCentre = opts.priorCentre ?? 120;
  const priorWidth = opts.priorWidth ?? 0.9; // octaves (std dev of log2)
  const minLag = Math.max(1, Math.floor((60 * fps) / maxBpm));
  const maxLag = Math.min(odf.flux.length - 1, Math.ceil((60 * fps) / minBpm));
  if (maxLag <= minLag + 1) return { bpm: 0, confidence: 0, candidates: [] };
  const ac = autocorrelation(odf.flux, Math.min(odf.flux.length - 1, maxLag * 2 + 2));

  const scoreAt = (lag) => {
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / priorCentre) / priorWidth, 2));
    // Reinforce with the correlation at twice the lag (two beats) when available.
    const dbl = lag * 2 < ac.length ? Math.max(0, ac[lag * 2]) : 0;
    return (Math.max(0, ac[lag]) + 0.5 * dbl) * prior;
  };

  const peaks = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (ac[lag] >= ac[lag - 1] && ac[lag] >= ac[Math.min(ac.length - 1, lag + 1)]) {
      peaks.push({ lag, score: scoreAt(lag) });
    }
  }
  if (!peaks.length) return { bpm: 0, confidence: 0, candidates: [] };
  peaks.sort((a, b) => b.score - a.score);
  const best = peaks[0];

  // Parabolic interpolation around the best lag.
  let lag = best.lag;
  if (lag > 0 && lag < ac.length - 1) {
    const a = ac[lag - 1], b = ac[lag], c = ac[lag + 1];
    const den = a - 2 * b + c;
    if (Math.abs(den) > 1e-12) {
      const shift = (0.5 * (a - c)) / den;
      if (Math.abs(shift) < 1) lag += shift;
    }
  }
  const bpm = (60 * fps) / lag;
  const second = peaks[1] ? peaks[1].score : 0;
  const confidence = best.score > 0 ? Math.max(0, Math.min(1, (best.score - second) / best.score + 0.25 * Math.min(1, ac[best.lag]))) : 0;
  return {
    bpm: Math.round(bpm * 100) / 100,
    confidence,
    candidates: peaks.slice(0, 5).map((p) => ({ bpm: Math.round(((60 * fps) / p.lag) * 100) / 100, score: p.score }))
  };
}

/**
 * Resolve octave (half/double) ambiguity using the spacing of detected onsets.
 * When the inter-onset intervals are regular (clicks, steady beats) and their implied tempo is
 * about twice the autocorrelation tempo, and a candidate near that doubled tempo scores
 * competitively, the faster interpretation is chosen.
 */
export function resolveTempoOctave(bpm, onsetTimes, candidates, opts = {}) {
  if (!bpm || onsetTimes.length < 6) return bpm;
  const iois = [];
  for (let i = 1; i < onsetTimes.length; i++) iois.push(onsetTimes[i] - onsetTimes[i - 1]);
  const sorted = [...iois].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  if (!(med > 0)) return bpm;
  const mad = [...iois.map((v) => Math.abs(v - med))].sort((a, b) => a - b)[Math.floor(iois.length / 2)];
  if (mad / med > (opts.regularity ?? 0.12)) return bpm; // irregular spacing: trust autocorrelation
  const ioiBpm = 60 / med;
  const close = (a, b, tol = 0.04) => Math.abs(a - b) / b < tol;
  if (close(ioiBpm, bpm)) {
    // Regular onset spacing is a precise tempo estimate; refine the autocorrelation result with it
    // when both agree within 2%.
    return Math.abs(ioiBpm - bpm) / bpm < 0.02 ? Math.round(ioiBpm * 100) / 100 : bpm;
  }
  if (close(ioiBpm, bpm * 2)) {
    const best = candidates[0] ? candidates[0].score : 0;
    const dbl = candidates.find((c) => close(c.bpm, ioiBpm, 0.05));
    if (dbl && best > 0 && dbl.score / best >= (opts.minRatio ?? 0.6)) {
      return Math.round(ioiBpm * 100) / 100;
    }
  }
  return bpm;
}

/**
 * Full onset + tempo analysis of a mono signal.
 * @returns {{ bpm: number, confidence: number, onsetCount: number, onsetTimes: number[], onsetDensity: number, candidates: object[], flux: Float32Array, fluxTimes: Float32Array }}
 */
export function analyzeRhythm(signal, sampleRate, opts = {}) {
  const odf = onsetDetectionFunction(signal, sampleRate, opts);
  const onsets = pickOnsets(odf, opts.pick || {});
  const tempo = tempoFromOdf(odf, opts);
  tempo.bpm = resolveTempoOctave(tempo.bpm, onsets.times, tempo.candidates, opts);
  const duration = signal.length / sampleRate;
  return {
    bpm: tempo.bpm,
    confidence: tempo.confidence,
    candidates: tempo.candidates,
    onsetCount: onsets.indices.length,
    onsetTimes: onsets.times.map((t) => Math.round(t * 1000) / 1000),
    onsetDensity: duration > 0 ? onsets.indices.length / duration : 0,
    flux: odf.flux,
    fluxTimes: odf.times
  };
}

/**
 * Fold a tempo into a target range by doubling/halving (e.g. 60 -> 120 if preferDouble).
 * Used only for display of alternate interpretations.
 */
export function tempoAlternatives(bpm) {
  if (!bpm) return [];
  const out = [bpm];
  if (bpm * 2 <= 220) out.push(bpm * 2);
  if (bpm / 2 >= 40) out.push(bpm / 2);
  return out.map((v) => Math.round(v * 10) / 10);
}
