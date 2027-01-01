/**
 * AetherMix Pro v2.7 (V27-2) — Spectral De-Reverb & Room-Tail Suppressor
 * STFT 75%-overlap COLA late-reflection estimator and Wiener spectral suppressor.
 */

import { fftRadix2, hannWindow } from "../analysis.js";

function ifftRadix2(re, im) {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftRadix2(re, im);
  const inv = 1 / n;
  for (let i = 0; i < n; i++) { re[i] *= inv; im[i] = -im[i] * inv; }
}

/**
 * Suppress late room reflections from mono Float32Array audio using STFT
 * delayed-power late-reverberation estimation (WPE-inspired spectral subtraction).
 */
export function applySpectralDereverb(samples, sampleRate = 48000, opts = {}) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  const strength = Math.max(0, Math.min(1, opts.strength ?? 0.75));
  const dryWet = Math.max(0, Math.min(1, opts.dryWet ?? 1.0));
  if (strength === 0 || dryWet === 0) return new Float32Array(samples);

  const fftSize = opts.fftSize || 1024;
  const hop = fftSize >> 2; // 75% overlap
  const tailMs = Math.max(40, Math.min(1500, opts.tailMs ?? 250));
  const floorDb = Math.max(-48, Math.min(-3, opts.floorDb ?? -24));
  const floorLin = Math.pow(10, floorDb / 20);

  const win = hannWindow(fftSize);
  const n = samples.length;
  const out = new Float32Array(n);
  const norm = new Float32Array(n);

  const bins = (fftSize >> 1) + 1;
  const hopSec = hop / sampleRate;
  const alphaDecay = Math.exp(-hopSec / (tailMs / 1000));
  const delayFrames = Math.max(2, Math.round(0.035 / hopSec)); // 35 ms early/late split

  // Ring buffer of past frame power spectra
  const ring = Array.from({ length: delayFrames }, () => new Float64Array(bins));
  let ringIdx = 0;
  const latePow = new Float64Array(bins);
  const prevGain = new Float64Array(bins).fill(1);

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let start = 0; start < n; start += hop) {
    re.fill(0);
    im.fill(0);
    const len = Math.min(fftSize, n - start);
    for (let i = 0; i < len; i++) re[i] = samples[start + i] * win[i];

    fftRadix2(re, im);

    const delayed = ring[ringIdx];
    for (let k = 0; k < bins; k++) {
      const curPow = re[k] * re[k] + im[k] * im[k];
      // Update late-reverb model from delayed frame
      latePow[k] = Math.max(delayed[k], alphaDecay * latePow[k]);
      delayed[k] = curPow;

      let g = 1.0;
      if (curPow > 1e-12) {
        const estDry = Math.max(0, curPow - strength * 1.6 * latePow[k]);
        g = Math.sqrt(estDry / curPow);
        if (g < floorLin) g = floorLin;
      }
      // Smooth gain slightly to avoid musical noise
      g = 0.35 * prevGain[k] + 0.65 * g;
      prevGain[k] = g;

      re[k] *= g;
      im[k] *= g;
      if (k > 0 && k < bins - 1) {
        re[fftSize - k] *= g;
        im[fftSize - k] *= g;
      }
    }
    ringIdx = (ringIdx + 1) % delayFrames;

    ifftRadix2(re, im);
    for (let i = 0; i < len; i++) {
      const w = win[i];
      out[start + i] += re[i] * w;
      norm[start + i] += w * w;
    }
  }

  for (let i = 0; i < n; i++) {
    const wet = norm[i] > 1e-8 ? out[i] / norm[i] : samples[i];
    out[i] = dryWet * wet + (1 - dryWet) * samples[i];
  }
  return out;
}

/** Measure RMS attenuation (dB) of a reverb tail window between original and processed audio. */
export function estimateReverbReductionDb(orig, proc, startIdx, endIdx) {
  const s = Math.max(0, startIdx | 0);
  const e = Math.min(orig.length, proc.length, endIdx | 0);
  let eOrig = 0, eProc = 0;
  for (let i = s; i < e; i++) {
    eOrig += orig[i] * orig[i];
    eProc += proc[i] * proc[i];
  }
  if (eOrig <= 1e-15) return 0;
  return 10 * Math.log10(eOrig / Math.max(1e-15, eProc));
}
