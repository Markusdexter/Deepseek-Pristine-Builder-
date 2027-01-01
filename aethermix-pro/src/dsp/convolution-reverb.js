/**
 * AetherMix Pro v2.9 (V29-1) — Real-Time Partitioned Uniform-Overlap FFT Convolution Reverb
 * & Custom WAV Impulse Response (IR) Loader.
 */

import { fftRadix2 } from "../analysis.js";

function ifftRadix2(re, im) {
  const n = re.length;
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fftRadix2(re, im);
  const inv = 1 / n;
  for (let i = 0; i < n; i++) { re[i] *= inv; im[i] = -im[i] * inv; }
}

/**
 * Uniformly Partitioned Overlap-Add FFT Convolver.
 * Matches direct time-domain linear convolution to floating-point precision (< 1e-5).
 */
export class PartitionedConvolver {
  constructor(irSamples, blockSize = 512) {
    this.blockSize = Math.max(64, 1 << Math.round(Math.log2(blockSize)));
    this.fftSize = this.blockSize * 2;
    this.irLength = irSamples ? irSamples.length : 0;
    this.numPartitions = Math.max(1, Math.ceil(this.irLength / this.blockSize));

    // Precompute FFT of each zero-padded IR partition
    this.irRe = [];
    this.irIm = [];
    for (let p = 0; p < this.numPartitions; p++) {
      const re = new Float64Array(this.fftSize);
      const im = new Float64Array(this.fftSize);
      const off = p * this.blockSize;
      const len = Math.min(this.blockSize, Math.max(0, this.irLength - off));
      for (let i = 0; i < len; i++) re[i] = irSamples[off + i];
      fftRadix2(re, im);
      this.irRe.push(re);
      this.irIm.push(im);
    }

    // Frequency-domain delay line (FDL) of past input block spectra
    this.fdlRe = Array.from({ length: this.numPartitions }, () => new Float64Array(this.fftSize));
    this.fdlIm = Array.from({ length: this.numPartitions }, () => new Float64Array(this.fftSize));
    this.fdlPos = 0;
    this.overlap = new Float64Array(this.blockSize);
    this._accRe = new Float64Array(this.fftSize);
    this._accIm = new Float64Array(this.fftSize);
  }

  reset() {
    for (let p = 0; p < this.numPartitions; p++) {
      this.fdlRe[p].fill(0);
      this.fdlIm[p].fill(0);
    }
    this.overlap.fill(0);
    this.fdlPos = 0;
  }

  /** Process one block of length <= blockSize and return blockSize output samples. */
  processBlock(inputBlock) {
    const B = this.blockSize;
    const N = this.fftSize;
    const xRe = this.fdlRe[this.fdlPos];
    const xIm = this.fdlIm[this.fdlPos];
    xRe.fill(0);
    xIm.fill(0);
    const len = Math.min(B, inputBlock.length);
    for (let i = 0; i < len; i++) xRe[i] = inputBlock[i];
    fftRadix2(xRe, xIm);

    const accRe = this._accRe;
    const accIm = this._accIm;
    accRe.fill(0);
    accIm.fill(0);

    for (let p = 0; p < this.numPartitions; p++) {
      const idx = (this.fdlPos - p + this.numPartitions) % this.numPartitions;
      const fRe = this.fdlRe[idx], fIm = this.fdlIm[idx];
      const hRe = this.irRe[p], hIm = this.irIm[p];
      for (let k = 0; k < N; k++) {
        accRe[k] += fRe[k] * hRe[k] - fIm[k] * hIm[k];
        accIm[k] += fRe[k] * hIm[k] + fIm[k] * hRe[k];
      }
    }

    ifftRadix2(accRe, accIm);
    const out = new Float32Array(B);
    for (let i = 0; i < B; i++) {
      out[i] = accRe[i] + this.overlap[i];
      this.overlap[i] = accRe[i + B];
    }

    this.fdlPos = (this.fdlPos + 1) % this.numPartitions;
    return out;
  }

  /** Convolve an entire mono Float32Array with optional dryWet mix (0..1). */
  convolve(samples, { dryWet = 0.35 } = {}) {
    if (!samples || samples.length === 0) return new Float32Array(0);
    this.reset();
    const B = this.blockSize;
    const n = samples.length;
    const out = new Float32Array(n);
    const wet = Math.max(0, Math.min(1, dryWet));
    const dry = 1 - wet;
    for (let off = 0; off < n; off += B) {
      const slice = samples.subarray(off, Math.min(n, off + B));
      const blk = this.processBlock(slice);
      const len = Math.min(B, n - off);
      for (let i = 0; i < len; i++) out[off + i] = dry * samples[off + i] + wet * blk[i];
    }
    return out;
  }
}

/** Generate a deterministic synthetic exponentially-decaying room Impulse Response. */
export function generateSyntheticRoomIR(sampleRate = 48000, { rt60Sec = 1.2, predelayMs = 15, damping = 0.35 } = {}) {
  const n = Math.max(1024, Math.round(sampleRate * Math.max(0.1, Math.min(6, rt60Sec))));
  const pre = Math.max(0, Math.round(sampleRate * predelayMs / 1000));
  const ir = new Float32Array(n);
  let seed = 0x51a7b3c9;
  const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  const tau = rt60Sec / 6.907755; // -60 dB decay constant
  let lp = 0;
  for (let i = pre; i < n; i++) {
    const t = (i - pre) / sampleRate;
    const env = Math.exp(-t / tau);
    const w = rand();
    lp = lp * damping + w * (1 - damping);
    ir[i] = lp * env;
  }
  // Normalize IR energy
  let e = 0;
  for (let i = 0; i < n; i++) e += ir[i] * ir[i];
  const g = e > 1e-12 ? 1 / Math.sqrt(e) : 1;
  for (let i = 0; i < n; i++) ir[i] *= g;
  return ir;
}

/** Parse a standard RIFF PCM WAV ArrayBuffer (16/24/32-bit) into Float32Array IR channels. */
export function loadWavImpulseResponse(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  if (dv.byteLength < 44) throw new Error("Invalid WAV IR: too short");
  let off = 12, numCh = 1, sampleRate = 48000, bits = 16, audioFmt = 1;
  let dataOff = -1, dataSize = 0;
  while (off + 8 <= dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const sz = dv.getUint32(off + 4, true);
    if (id === "fmt ") {
      audioFmt = dv.getUint16(off + 8, true);
      numCh = dv.getUint16(off + 10, true);
      sampleRate = dv.getUint32(off + 12, true);
      bits = dv.getUint16(off + 22, true);
    } else if (id === "data") {
      dataOff = off + 8;
      dataSize = sz;
      break;
    }
    off += 8 + sz + (sz & 1);
  }
  if (dataOff < 0) throw new Error("Invalid WAV IR: missing data chunk");
  const bytesPerSample = bits >> 3;
  const frames = Math.floor(dataSize / (numCh * bytesPerSample));
  const channels = Array.from({ length: numCh }, () => new Float32Array(frames));
  let p = dataOff;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      let v = 0;
      if (audioFmt === 3 && bits === 32) v = dv.getFloat32(p, true);
      else if (bits === 16) v = dv.getInt16(p, true) / 32768;
      else if (bits === 24) {
        let s = dv.getUint8(p) | (dv.getUint8(p + 1) << 8) | (dv.getUint8(p + 2) << 16);
        if (s & 0x800000) s |= ~0xffffff;
        v = s / 8388608;
      }
      channels[c][i] = v;
      p += bytesPerSample;
    }
  }
  return { sampleRate, numberOfChannels: numCh, channels };
}
