/**
 * AetherMix Pro v1.4 — Spectral STFT/ISTFT, Dynamic Resonance Suppression,
 * Upward Expander, and BWF/iXML Delivery Metadata (Algo #62, #79, #93, #97 / BP-1)
 *
 * Implements:
 *   - Algo #62 / BP-1: Double-precision radix-2 STFT / overlap-add ISTFT with periodic
 *     Hann window & 75% overlap (strict COLA identity reconstruction < -120 dBFS error).
 *   - Algo #97: STFT Dynamic Resonance Suppression — detects narrow spectral peaks above
 *     local median bin envelope and applies smooth time-varying bin-level attenuation.
 *   - Algo #93: Upward Expander / Soft-Knee Noise Gate — attenuates below-threshold noise
 *     with continuous soft knee while leaving above-threshold audio untouched (+ null-test bypass).
 *   - Algo #79: EBU Tech 3285 v2 Broadcast Wave Format (bext) + iXML chunk writer and parser
 *     embedding integrated LUFS, LRA, Max True Peak (dBTP), Momentary & Short-Term loudness.
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { clamp, dbToGain, flushDenormal, gainToDb } from "./kernels.js";

// ─── Double-Precision Radix-2 FFT / IFFT (for < -120 dBFS STFT identity) ─────

function fft64(re, im, inverse = false) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >>> 1;
    for (; j & bit; bit >>>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    const half = len >>> 1;
    for (let i = 0; i < N; i += len) {
      let cRe = 1, cIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * cRe - im[i + j + half] * cIm;
        const vIm = re[i + j + half] * cIm + im[i + j + half] * cRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
        const nRe = cRe * wRe - cIm * wIm;
        cIm = cRe * wIm + cIm * wRe;
        cRe = nRe;
      }
    }
  }
  if (inverse) {
    const invN = 1 / N;
    for (let i = 0; i < N; i++) { re[i] *= invN; im[i] *= invN; }
  }
}

/** Periodic Hann window (exact COLA for 50% and 75% overlap). */
function periodicHann(N) {
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / N));
  return w;
}

// ─── Algo #62 / BP-1: Hann 75% Overlap STFT & Overlap-Add ISTFT ──────────────

/**
 * Forward Short-Time Fourier Transform using a periodic Hann window (default 75% overlap).
 * @param {Float32Array} signal
 * @param {{ fftSize?: number, hopSize?: number }} [options]
 */
export function stftForward(signal, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? (fftSize >>> 2); // 75% overlap
  const win = periodicHann(fftSize);
  const numFrames = Math.max(1, Math.ceil((signal.length + fftSize) / hopSize));
  const frames = [];

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize - (fftSize - hopSize);
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      re[i] = (idx >= 0 && idx < signal.length) ? signal[idx] * win[i] : 0;
    }
    fft64(re, im, false);
    frames.push({ re, im, start });
  }

  return { fftSize, hopSize, originalLength: signal.length, win, frames };
}

/**
 * Inverse STFT via weighted overlap-add (WOLA) with exact window-squared normalization.
 * Achieves < -120 dBFS reconstruction error on unmodified STFT frames.
 */
export function stftInverse(stft) {
  const { fftSize, originalLength, win, frames } = stft;
  const acc = new Float64Array(originalLength);
  const norm = new Float64Array(originalLength);

  for (let f = 0; f < frames.length; f++) {
    const { re, im, start } = frames[f];
    const tmpRe = new Float64Array(re);
    const tmpIm = new Float64Array(im);
    fft64(tmpRe, tmpIm, true);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < originalLength) {
        const w = win[i];
        acc[idx] += tmpRe[i] * w;
        norm[idx] += w * w;
      }
    }
  }

  const out = new Float32Array(originalLength);
  for (let i = 0; i < originalLength; i++) {
    out[i] = norm[i] > 1e-12 ? acc[i] / norm[i] : acc[i];
  }
  return out;
}

// ─── Algo #97: STFT Dynamic Resonance Suppression ────────────────────────────

/**
 * Time-varying bin-resolution dynamic notch suppressor (Algo #97).
 * Detects narrowband spectral spikes exceeding a local median bin floor by thresholdDb
 * and smoothly attenuates those bins without smearing broadband transients.
 *
 * @param {Float32Array} signal
 * @param {number} [sampleRate=48000]
 * @param {{ fftSize?: number, hopSize?: number, thresholdDb?: number, maxCutDb?: number, minFreq?: number, maxFreq?: number }} [options]
 * @returns {Float32Array}
 */
export function suppressDynamicResonances(signal, sampleRate = 48000, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? (fftSize >>> 2);
  const thresholdDb = options.thresholdDb ?? 10.0;
  const maxCutDb = clamp(options.maxCutDb ?? 18.0, 1, 36);
  const minFreq = options.minFreq ?? 150;
  const maxFreq = Math.min(options.maxFreq ?? 14000, sampleRate * 0.45);

  const stft = stftForward(signal, { fftSize, hopSize });
  const nBins = (fftSize >>> 1) + 1;
  const binHz = sampleRate / fftSize;
  const minBin = Math.max(4, Math.floor(minFreq / binHz));
  const maxBin = Math.min(nBins - 5, Math.ceil(maxFreq / binHz));

  const prevGain = new Float64Array(nBins);
  prevGain.fill(1.0);
  const magDb = new Float64Array(nBins);

  for (let f = 0; f < stft.frames.length; f++) {
    const { re, im } = stft.frames[f];
    for (let k = 0; k < nBins; k++) {
      magDb[k] = 10 * Math.log10(re[k] * re[k] + im[k] * im[k] + 1e-24);
    }

    for (let k = minBin; k <= maxBin; k++) {
      // Local median of ±6 surrounding bins (excluding ±1 peak core)
      const neigh = [];
      for (let j = k - 6; j <= k + 6; j++) {
        if (Math.abs(j - k) <= 1) continue;
        neigh.push(magDb[j]);
      }
      neigh.sort((a, b) => a - b);
      const localFloor = neigh[neigh.length >>> 1];
      const excessDb = magDb[k] - localFloor - thresholdDb;

      let targetGain = 1.0;
      if (excessDb > 0) {
        const cutDb = Math.min(maxCutDb, excessDb * 0.85);
        targetGain = dbToGain(-cutDb);
      }
      // Smooth gain across consecutive STFT frames to prevent musical noise
      const smooth = targetGain < prevGain[k] ? 0.35 : 0.75;
      const g = smooth * prevGain[k] + (1 - smooth) * targetGain;
      prevGain[k] = g;

      re[k] *= g;
      im[k] *= g;
      if (k > 0 && k < nBins - 1) {
        const mirror = fftSize - k;
        re[mirror] *= g;
        im[mirror] *= g;
      }
    }
  }

  return stftInverse(stft);
}

// ─── Algo #93: Upward Expander / Soft-Knee Noise Gate ────────────────────────

export const EXPANDER_DEFAULTS = Object.freeze({
  bypass: false,
  thresholdDb: -36,
  ratio: 2.5,      // > 1 expands signals below threshold downward
  kneeDb: 6,
  attackMs: 2,
  releaseMs: 80,
  rangeDb: -36,    // max attenuation floor (dB)
});

/**
 * Downward/Upward-style Soft-Knee Expander (Algo #93: reduces gain below threshold,
 * leaves above-threshold material untouched). Bypass is strictly sample-identical (#100).
 */
export class UpwardExpanderKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...EXPANDER_DEFAULTS };
    this.env = 0;
    this.attackCoeff = 0;
    this.releaseCoeff = 0;
    this._updateCoeffs();
  }

  _updateCoeffs() {
    const sr = this.sampleRate;
    const tauA = Math.max(0.0002, (this.params.attackMs ?? 2) / 1000);
    const tauR = Math.max(0.005, (this.params.releaseMs ?? 80) / 1000);
    this.attackCoeff = Math.exp(-1 / (tauA * sr));
    this.releaseCoeff = Math.exp(-1 / (tauR * sr));
  }

  setParams(patch = {}) {
    Object.assign(this.params, patch);
    this._updateCoeffs();
  }

  reset() {
    this.env = 0;
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass) return;
    const L = channels[0];
    const R = channels[1] || channels[0];
    const thresh = this.params.thresholdDb ?? -36;
    const ratio = Math.max(1, this.params.ratio ?? 2.5);
    const w = Math.max(0, this.params.kneeDb ?? 6);
    const halfW = w * 0.5;
    const minGainDb = Math.min(0, this.params.rangeDb ?? -36);

    for (let i = 0; i < blockSize; i++) {
      const det = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      const c = det > this.env ? this.attackCoeff : this.releaseCoeff;
      this.env = flushDenormal(c * this.env + (1 - c) * det);

      const levelDb = gainToDb(this.env);
      const under = thresh - levelDb; // > 0 when signal is below threshold
      let gainDb = 0;
      if (w > 0 && Math.abs(under) <= halfW) {
        const x = under + halfW;
        gainDb = -((ratio - 1) * x * x) / (2 * w);
      } else if (under > halfW) {
        gainDb = -under * (ratio - 1);
      }
      gainDb = Math.max(minGainDb, Math.min(0, gainDb));
      const g = dbToGain(gainDb);
      L[i] *= g;
      if (channels[1]) R[i] *= g;
    }
  }
}

// ─── Algo #79: BWF (bext) + iXML WAV Loudness Metadata Chunks ────────────────

function writeAscii(view, offset, str, maxLen) {
  const s = String(str || "");
  for (let i = 0; i < maxLen; i++) {
    view.setUint8(offset + i, i < s.length ? s.charCodeAt(i) & 0x7f : 0);
  }
}

function readAscii(view, offset, len) {
  let out = "";
  for (let i = 0; i < len; i++) {
    const c = view.getUint8(offset + i);
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function escapeXml(str) {
  return String(str || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
}

/**
 * Append EBU Tech 3285 v2 BWF ("bext", 602 bytes) and "iXML" metadata chunks
 * containing integrated LUFS, LRA, and True Peak (dBTP) to an existing WAV ArrayBuffer.
 *
 * @param {ArrayBuffer} wavBuffer
 * @param {{
 *   description?: string,
 *   originator?: string,
 *   originatorRef?: string,
 *   originationDate?: string,
 *   originationTime?: string,
 *   integratedLufs?: number,
 *   loudnessRangeLu?: number,
 *   maxTruePeakDbTp?: number,
 *   maxMomentaryLufs?: number,
 *   maxShortTermLufs?: number
 * }} [meta]
 * @returns {ArrayBuffer}
 */
export function appendBwfAndIxmlChunks(wavBuffer, meta = {}) {
  const srcBytes = new Uint8Array(wavBuffer);
  if (srcBytes.byteLength < 12) throw new Error("Invalid WAV ArrayBuffer");

  // 1. Build 602-byte BWF bext v2 payload (EBU Tech 3285)
  const bextSize = 602;
  const bextChunk = new Uint8Array(8 + bextSize);
  const bv = new DataView(bextChunk.buffer);
  writeAscii(bv, 0, "bext", 4);
  bv.setUint32(4, bextSize, true);
  const base = 8;
  writeAscii(bv, base + 0, meta.description || "AetherMix Pro Master", 256);
  writeAscii(bv, base + 256, meta.originator || "AetherMix Pro", 32);
  writeAscii(bv, base + 288, meta.originatorRef || "AETHERMIX-V14", 32);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const currentDate = `${String(now.getFullYear()).padStart(4, "0")}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const currentTime = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  writeAscii(bv, base + 320, meta.originationDate || currentDate, 10);
  writeAscii(bv, base + 330, meta.originationTime || currentTime, 8);
  // TimeReference (8 bytes uint64 = 0) at +338..+345
  bv.setUint16(base + 346, 2, true); // BWF Version 2 (includes EBU R128 loudness fields)
  // UMID (64 bytes) at +348..+411
  const toHundredths = (val, fallback = 0x7fff) =>
    Number.isFinite(val) ? clamp(Math.round(val * 100), -32768, 32767) : fallback;
  bv.setInt16(base + 412, toHundredths(meta.integratedLufs), true);   // LoudnessValue
  bv.setInt16(base + 414, toHundredths(meta.loudnessRangeLu), true);  // LoudnessRange
  bv.setInt16(base + 416, toHundredths(meta.maxTruePeakDbTp), true);  // MaxTruePeakLevel
  bv.setInt16(base + 418, toHundredths(meta.maxMomentaryLufs), true); // MaxMomentaryLoudness
  bv.setInt16(base + 420, toHundredths(meta.maxShortTermLufs), true); // MaxShortTermLoudness

  // 2. Build iXML chunk (even-padded per RIFF spec)
  const xmlStr = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<BWFXML>",
    "  <IXML_VERSION>1.50</IXML_VERSION>",
    `  <PROJECT>${escapeXml(meta.description || "AetherMix Pro Master")}</PROJECT>`,
    "  <LOUDNESS>",
    `    <LOUDNESS_STANDARD>ITU-R BS.1770-4 / EBU R128</LOUDNESS_STANDARD>`,
    `    <INTEGRATED_LUFS>${Number.isFinite(meta.integratedLufs) ? meta.integratedLufs.toFixed(2) : "NaN"}</INTEGRATED_LUFS>`,
    `    <LOUDNESS_RANGE_LU>${Number.isFinite(meta.loudnessRangeLu) ? meta.loudnessRangeLu.toFixed(2) : "NaN"}</LOUDNESS_RANGE_LU>`,
    `    <TRUE_PEAK_DBTP>${Number.isFinite(meta.maxTruePeakDbTp) ? meta.maxTruePeakDbTp.toFixed(2) : "NaN"}</TRUE_PEAK_DBTP>`,
    "  </LOUDNESS>",
    "</BWFXML>",
  ].join("\n");
  const xmlBytes = new TextEncoder().encode(xmlStr);
  const xmlPad = xmlBytes.byteLength & 1;
  const ixmlChunk = new Uint8Array(8 + xmlBytes.byteLength + xmlPad);
  const iv = new DataView(ixmlChunk.buffer);
  writeAscii(iv, 0, "iXML", 4);
  iv.setUint32(4, xmlBytes.byteLength, true);
  ixmlChunk.set(xmlBytes, 8);

  // 3. Concatenate original WAV + bext + iXML and update RIFF header size
  const srcPad = srcBytes.byteLength & 1;
  const totalLen = srcBytes.byteLength + srcPad + bextChunk.byteLength + ixmlChunk.byteLength;
  const out = new Uint8Array(totalLen);
  out.set(srcBytes, 0);
  let pos = srcBytes.byteLength + srcPad;
  out.set(bextChunk, pos); pos += bextChunk.byteLength;
  out.set(ixmlChunk, pos);

  const outView = new DataView(out.buffer);
  outView.setUint32(4, totalLen - 8, true);
  return out.buffer;
}

/**
 * Parse BWF ("bext") and "iXML" loudness chunks from a WAV ArrayBuffer.
 * @param {ArrayBuffer} wavBuffer
 */
export function readWavLoudnessMetadata(wavBuffer) {
  const view = new DataView(wavBuffer);
  const bytes = new Uint8Array(wavBuffer);
  let offset = 12; // skip "RIFF", size, "WAVE"
  let hasBext = false;
  let hasIxml = false;
  let bext = null;
  let ixml = "";

  while (offset + 8 <= view.byteLength) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const dataOff = offset + 8;
    if (dataOff + size > view.byteLength) break;

    if (id === "bext" && size >= 422) {
      hasBext = true;
      bext = {
        description: readAscii(view, dataOff + 0, 256),
        originator: readAscii(view, dataOff + 256, 32),
        version: view.getUint16(dataOff + 346, true),
        integratedLufs: view.getInt16(dataOff + 412, true) / 100,
        loudnessRangeLu: view.getInt16(dataOff + 414, true) / 100,
        maxTruePeakDbTp: view.getInt16(dataOff + 416, true) / 100,
        maxMomentaryLufs: view.getInt16(dataOff + 418, true) / 100,
        maxShortTermLufs: view.getInt16(dataOff + 420, true) / 100,
      };
    } else if (id === "iXML") {
      hasIxml = true;
      ixml = new TextDecoder().decode(bytes.subarray(dataOff, dataOff + size));
    }

    offset = dataOff + size + (size & 1);
  }

  return { hasBext, hasIxml, bext, ixml };
}
