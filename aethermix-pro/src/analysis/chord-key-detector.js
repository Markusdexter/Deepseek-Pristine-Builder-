/**
 * AetherMix Pro v2.7 (V27-1) — Polyphonic Chord & Key/Scale Progression Detector
 * Uses 12-bin FFT chromagram, Krumhansl-Schmuckler major/minor key correlation,
 * chord template matching, and 2-track harmonic mix-clash warnings.
 */

import { fftRadix2, hannWindow } from "../analysis.js";

export const PITCH_CLASSES = Object.freeze(["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"]);

// Krumhansl-Schmuckler (1990) tonal hierarchy profiles
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearson(a, b) {
  let ma = 0, mb = 0;
  for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
  ma /= 12; mb /= 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return da > 1e-12 && db > 1e-12 ? num / Math.sqrt(da * db) : 0;
}

/** Compute normalized 12-bin pitch-class chromagram from mono samples. */
export function computeChromagram(samples, sampleRate = 48000, fftSize = 8192) {
  const chroma = new Float64Array(12);
  if (!samples || samples.length === 0) return Array.from(chroma);
  const N = Math.max(1024, 1 << Math.round(Math.log2(fftSize)));
  const hop = N >> 1;
  const win = hannWindow(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const binHz = sampleRate / N;
  const kMin = Math.max(1, Math.floor(65 / binHz));
  const kMax = Math.min((N >> 1) - 1, Math.ceil(2100 / binHz));

  for (let start = 0; start < samples.length; start += hop) {
    re.fill(0); im.fill(0);
    const len = Math.min(N, samples.length - start);
    for (let i = 0; i < len; i++) re[i] = samples[start + i] * win[i];
    fftRadix2(re, im);
    const pwr = new Float64Array(kMax + 2);
    for (let k = Math.max(1, kMin - 1); k <= kMax + 1; k++) {
      pwr[k] = re[k] * re[k] + im[k] * im[k];
    }
    for (let k = kMin; k <= kMax; k++) {
      const p0 = pwr[k];
      if (p0 <= 1e-12 || p0 < pwr[k - 1] || p0 < pwr[k + 1]) continue;
      // Parabolic interpolation on log power for sub-bin pitch accuracy
      const a = Math.log(Math.max(1e-15, pwr[k - 1]));
      const b = Math.log(Math.max(1e-15, p0));
      const c = Math.log(Math.max(1e-15, pwr[k + 1]));
      const denom = a - 2 * b + c;
      const delta = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / denom)) : 0;
      const freq = (k + delta) * binHz;
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      const pc = ((midi % 12) + 12) % 12;
      chroma[pc] += p0;
    }
    if (start + N >= samples.length) break;
  }

  let sum = 0;
  for (let i = 0; i < 12; i++) sum += chroma[i];
  if (sum > 1e-12) for (let i = 0; i < 12; i++) chroma[i] /= sum;
  return Array.from(chroma);
}

/** Detect global musical key & mode via Krumhansl-Schmuckler correlation. */
export function detectKeyAndScale(samples, sampleRate = 48000) {
  const chroma = computeChromagram(samples, sampleRate);
  let bestKey = "C major", bestRoot = "C", bestMode = "major", bestScore = -2;
  for (let r = 0; r < 12; r++) {
    const rot = new Array(12);
    for (let i = 0; i < 12; i++) rot[i] = chroma[(i + r) % 12];
    const sMaj = pearson(rot, KS_MAJOR);
    if (sMaj > bestScore) { bestScore = sMaj; bestRoot = PITCH_CLASSES[r]; bestMode = "major"; bestKey = `${bestRoot} major`; }
    const sMin = pearson(rot, KS_MINOR);
    if (sMin > bestScore) { bestScore = sMin; bestRoot = PITCH_CLASSES[r]; bestMode = "minor"; bestKey = `${bestRoot} minor`; }
  }
  return {
    key: bestKey,
    root: bestRoot,
    mode: bestMode,
    confidence: Number(Math.max(0, Math.min(1, (bestScore + 1) / 2)).toFixed(3)),
    chroma
  };
}

function matchChord(chroma) {
  let bestChord = "N", bestScore = 0;
  for (let r = 0; r < 12; r++) {
    const maj = chroma[r] + chroma[(r + 4) % 12] + chroma[(r + 7) % 12] - 0.35 * chroma[(r + 3) % 12];
    if (maj > bestScore) { bestScore = maj; bestChord = PITCH_CLASSES[r]; }
    const min = chroma[r] + chroma[(r + 3) % 12] + chroma[(r + 7) % 12] - 0.35 * chroma[(r + 4) % 12];
    if (min > bestScore) { bestScore = min; bestChord = PITCH_CLASSES[r] + "m"; }
  }
  return { chord: bestChord, confidence: Number(Math.min(1, bestScore).toFixed(3)) };
}

/** Segment audio into windows and track chord progression over time. */
export function detectChordProgression(samples, sampleRate = 48000, windowSec = 0.5) {
  if (!samples || samples.length === 0) return [];
  const winSmp = Math.max(2048, Math.round(sampleRate * windowSec));
  const out = [];
  for (let start = 0; start < samples.length; start += winSmp) {
    const slice = samples.subarray(start, Math.min(samples.length, start + winSmp));
    if (slice.length < 1024) break;
    const chroma = computeChromagram(slice, sampleRate, 8192);
    const { chord, confidence } = matchChord(chroma);
    out.push({ timeSec: Number((start / sampleRate).toFixed(2)), chord, confidence });
  }
  return out;
}

/** Detect minor-2nd (semitone) and tritone harmonic mix clashes between two tracks. */
export function detectHarmonicClashes(samplesA, samplesB, sampleRate = 48000) {
  const cA = computeChromagram(samplesA, sampleRate);
  const cB = computeChromagram(samplesB, sampleRate);
  const topA = cA.map((v, i) => ({ pc: i, v })).filter((x) => x.v >= 0.18);
  const topB = cB.map((v, i) => ({ pc: i, v })).filter((x) => x.v >= 0.18);
  const clashes = [];
  for (const a of topA) {
    for (const b of topB) {
      const dist = Math.min((a.pc - b.pc + 12) % 12, (b.pc - a.pc + 12) % 12);
      if (dist === 1) {
        clashes.push({
          noteA: PITCH_CLASSES[a.pc],
          noteB: PITCH_CLASSES[b.pc],
          interval: "minor-2nd",
          severity: "high",
          suggestion: `Carve or retune ${PITCH_CLASSES[a.pc]}/${PITCH_CLASSES[b.pc]} semitone rub.`
        });
      } else if (dist === 6) {
        clashes.push({
          noteA: PITCH_CLASSES[a.pc],
          noteB: PITCH_CLASSES[b.pc],
          interval: "tritone",
          severity: "medium",
          suggestion: `Verify intentional tritone tension between ${PITCH_CLASSES[a.pc]} and ${PITCH_CLASSES[b.pc]}.`
        });
      }
    }
  }
  return { clashes, chromaA: cA, chromaB: cB };
}
