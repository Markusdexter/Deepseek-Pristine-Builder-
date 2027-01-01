/**
 * AetherMix Pro v2.8 (V28-2) — Automatic Stem Separation
 * Harmonic-Percussive Source Separation (HPSS, Fitzgerald 2010 median-filtered Wiener masks)
 * combined with Mid-Side Vocal-Center Extraction.
 */

import { fftRadix2, hannWindow } from "../analysis.js";

function ifftRadix2(re, im) {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftRadix2(re, im);
  const inv = 1 / n;
  for (let i = 0; i < n; i++) { re[i] *= inv; im[i] = -im[i] * inv; }
}

function medianOf(arr, len) {
  // Small insertion sort on scratch array (len <= 17)
  for (let i = 1; i < len; i++) {
    const x = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > x) { arr[j + 1] = arr[j]; j--; }
    arr[j + 1] = x;
  }
  return arr[len >> 1];
}

/**
 * Separate mono audio into { harmonic, percussive } via STFT median-filtered
 * Wiener masks (exact partition of unity: M_h + M_p = 1).
 */
export function separateHpss(samples, sampleRate = 48000, opts = {}) {
  const n = samples ? samples.length : 0;
  if (n === 0) return { harmonic: new Float32Array(0), percussive: new Float32Array(0) };

  const fftSize = opts.fftSize || 1024;
  const hop = fftSize >> 2;
  const bins = (fftSize >> 1) + 1;
  const timeK = Math.max(3, (opts.timeKernel ?? 9) | 1);
  const freqK = Math.max(3, (opts.freqKernel ?? 9) | 1);
  const halfT = timeK >> 1;
  const halfF = freqK >> 1;

  const win = hannWindow(fftSize);
  const numFrames = Math.max(1, Math.ceil(n / hop));
  const specRe = new Array(numFrames);
  const specIm = new Array(numFrames);
  const mags = new Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);
    const len = Math.min(fftSize, n - start);
    for (let i = 0; i < len; i++) re[i] = samples[start + i] * win[i];
    fftRadix2(re, im);
    const mag = new Float32Array(bins);
    for (let k = 0; k < bins; k++) mag[k] = Math.hypot(re[k], im[k]);
    specRe[f] = re;
    specIm[f] = im;
    mags[f] = mag;
  }

  const harm = new Float32Array(n);
  const perc = new Float32Array(n);
  const norm = new Float32Array(n);
  const scratchT = new Float32Array(timeK);
  const scratchF = new Float32Array(freqK);
  const reH = new Float64Array(fftSize), imH = new Float64Array(fftSize);
  const reP = new Float64Array(fftSize), imP = new Float64Array(fftSize);

  for (let f = 0; f < numFrames; f++) {
    const re = specRe[f], im = specIm[f];
    reH.fill(0); imH.fill(0); reP.fill(0); imP.fill(0);

    for (let k = 0; k < bins; k++) {
      // Horizontal (time) median -> harmonic estimate
      let cntT = 0;
      for (let dt = -halfT; dt <= halfT; dt++) {
        const tf = Math.max(0, Math.min(numFrames - 1, f + dt));
        scratchT[cntT++] = mags[tf][k];
      }
      const hVal = medianOf(scratchT, cntT);

      // Vertical (frequency) median -> percussive estimate
      let cntF = 0;
      for (let df = -halfF; df <= halfF; df++) {
        const kf = Math.max(0, Math.min(bins - 1, k + df));
        scratchF[cntF++] = mags[f][kf];
      }
      const pVal = medianOf(scratchF, cntF);

      const h2 = hVal * hVal;
      const p2 = pVal * pVal;
      const denom = h2 + p2 + 1e-18;
      const mh = h2 / denom;
      const mp = 1 - mh;

      reH[k] = re[k] * mh; imH[k] = im[k] * mh;
      reP[k] = re[k] * mp; imP[k] = im[k] * mp;
      if (k > 0 && k < bins - 1) {
        reH[fftSize - k] = re[fftSize - k] * mh; imH[fftSize - k] = im[fftSize - k] * mh;
        reP[fftSize - k] = re[fftSize - k] * mp; imP[fftSize - k] = im[fftSize - k] * mp;
      }
    }

    ifftRadix2(reH, imH);
    ifftRadix2(reP, imP);
    const start = f * hop;
    const len = Math.min(fftSize, n - start);
    for (let i = 0; i < len; i++) {
      const w = win[i];
      harm[start + i] += reH[i] * w;
      perc[start + i] += reP[i] * w;
      norm[start + i] += w * w;
    }
  }

  for (let i = 0; i < n; i++) {
    if (norm[i] > 1e-8) { harm[i] /= norm[i]; perc[i] /= norm[i]; }
  }
  return { harmonic: harm, percussive: perc };
}

/**
 * Split stereo (left, right) into { vocals, drums, harmonic, other } using
 * Mid-Side decomposition + HPSS + vocal-band spectral center extraction (200 Hz–5.5 kHz).
 */
export function separateStemsHpssMidSide(left, right, sampleRate = 48000, opts = {}) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (n === 0) {
    const z = new Float32Array(0);
    return { vocals: z, drums: z, harmonic: z, other: z };
  }

  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }

  const { harmonic: midH, percussive: drums } = separateHpss(mid, sampleRate, opts);

  // Extract vocal-center band (200 Hz..5500 Hz) from midH via STFT spectral mask
  const fftSize = 1024, hop = 256, bins = 513;
  const win = hannWindow(fftSize);
  const binHz = sampleRate / fftSize;
  const vocals = new Float32Array(n);
  const harmonic = new Float32Array(n);
  const norm = new Float32Array(n);
  const reV = new Float64Array(fftSize), imV = new Float64Array(fftSize);
  const reB = new Float64Array(fftSize), imB = new Float64Array(fftSize);

  for (let start = 0; start < n; start += hop) {
    reV.fill(0); imV.fill(0);
    const len = Math.min(fftSize, n - start);
    for (let i = 0; i < len; i++) reV[i] = midH[start + i] * win[i];
    fftRadix2(reV, imV);
    reB.set(reV); imB.set(imV);

    for (let k = 0; k < bins; k++) {
      const f = k * binHz;
      const mv = (f >= 200 && f <= 5500) ? 1.0 : 0.0;
      const mb = 1.0 - mv;
      reV[k] *= mv; imV[k] *= mv;
      reB[k] *= mb; imB[k] *= mb;
      if (k > 0 && k < bins - 1) {
        reV[fftSize - k] *= mv; imV[fftSize - k] *= mv;
        reB[fftSize - k] *= mb; imB[fftSize - k] *= mb;
      }
    }
    ifftRadix2(reV, imV);
    ifftRadix2(reB, imB);
    for (let i = 0; i < len; i++) {
      const w = win[i];
      vocals[start + i] += reV[i] * w;
      harmonic[start + i] += reB[i] * w;
      norm[start + i] += w * w;
    }
  }
  for (let i = 0; i < n; i++) {
    if (norm[i] > 1e-8) { vocals[i] /= norm[i]; harmonic[i] /= norm[i]; }
  }

  return { vocals, drums, harmonic, other: side };
}
