/**
 * AetherMix Pro — ITU-R BS.1770-4 Loudness Metering, 4x Oversampled True Peak,
 * Log-Frequency Spectrum Analyzer, and Waveform Renderer.
 */

/**
 * Compute ITU-R BS.1770-4 K-weighting biquad filter coefficients for any sample rate.
 * Stage 1: High-shelf pre-filter (+4 dB acoustic head effect)
 * Stage 2: Revised Low-frequency B-weighting (RLB) high-pass filter
 * @param {number} sampleRate
 * @returns {{ stage1: {b0:number,b1:number,b2:number,a1:number,a2:number}, stage2: {b0:number,b1:number,b2:number,a1:number,a2:number} }}
 */
export function computeKWeightingCoefficients(sampleRate) {
  const fs = sampleRate || 48000;

  // Stage 1: Pre-filter high-shelf (analog prototype from BS.1770-4)
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0_1 = 1 + K / Q + K * K;
  const stage1 = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0_1,
    b1: (2 * (K * K - Vh)) / a0_1,
    b2: (Vh - (Vb * K) / Q + K * K) / a0_1,
    a1: (2 * (K * K - 1)) / a0_1,
    a2: (1 - K / Q + K * K) / a0_1
  };

  // Stage 2: RLB high-pass filter
  const f0_2 = 38.13547087602444;
  const Q_2 = 0.5003270373238773;
  const K2 = Math.tan((Math.PI * f0_2) / fs);
  const a0_2 = 1 + K2 / Q_2 + K2 * K2;
  const stage2 = {
    b0: 1 / a0_2,
    b1: -2 / a0_2,
    b2: 1 / a0_2,
    a1: (2 * (K2 * K2 - 1)) / a0_2,
    a2: (1 - K2 / Q_2 + K2 * K2) / a0_2
  };

  return { stage1, stage2 };
}

/**
 * Apply a Direct Form II Transposed biquad filter to a Float32Array.
 * @param {Float32Array} input
 * @param {{b0:number,b1:number,b2:number,a1:number,a2:number}} c
 * @param {{z1:number,z2:number}} [state]
 * @returns {Float32Array}
 */
function applyBiquad(input, c, state = { z1: 0, z2: 0 }) {
  const out = new Float32Array(input.length);
  let { z1, z2 } = state;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    out[i] = y;
  }
  state.z1 = z1;
  state.z2 = z2;
  return out;
}

/**
 * Precomputed 4x oversampling polyphase windowed-sinc FIR kernel (4 phases x 12 taps)
 * per ITU-R BS.1770-4 Annex 2 for intersample True Peak detection.
 */
const POLYPHASE_TAPS = 12;
const POLYPHASE_HALF = POLYPHASE_TAPS / 2;
const POLYPHASE_BANK = (() => {
  const bank = [];
  for (let p = 0; p < 4; p++) {
    const phase = p / 4;
    const coeffs = new Float32Array(POLYPHASE_TAPS);
    let sum = 0;
    for (let k = 0; k < POLYPHASE_TAPS; k++) {
      const x = k - POLYPHASE_HALF + 1 - phase;
      const sinc = Math.abs(x) < 1e-8 ? 1.0 : Math.sin(Math.PI * x) / (Math.PI * x);
      const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * (k + 0.5)) / POLYPHASE_TAPS);
      coeffs[k] = sinc * win;
      sum += coeffs[k];
    }
    for (let k = 0; k < POLYPHASE_TAPS; k++) coeffs[k] /= sum;
    bank.push(coeffs);
  }
  return bank;
})();

/**
 * Measure 4x oversampled True Peak of a channel buffer.
 * @param {Float32Array} samples
 * @returns {{ linear: number, dbTP: number, samplePeakDb: number }}
 */
export function computeTruePeak4x(samples) {
  let samplePeak = 0;
  let truePeak = 0;
  const len = samples.length;

  for (let i = 0; i < len; i++) {
    const absVal = Math.abs(samples[i]);
    if (absVal > samplePeak) samplePeak = absVal;
    if (absVal > truePeak) truePeak = absVal;

    // Evaluate 3 interpolated sub-sample phases between i and i+1
    if (i >= POLYPHASE_HALF && i < len - POLYPHASE_HALF) {
      for (let p = 1; p < 4; p++) {
        const coeffs = POLYPHASE_BANK[p];
        let acc = 0;
        for (let k = 0; k < POLYPHASE_TAPS; k++) {
          acc += samples[i - POLYPHASE_HALF + 1 + k] * coeffs[k];
        }
        const a = Math.abs(acc);
        if (a > truePeak) truePeak = a;
      }
    }
  }

  return {
    linear: truePeak,
    dbTP: truePeak > 1e-7 ? 20 * Math.log10(truePeak) : -100,
    samplePeakDb: samplePeak > 1e-7 ? 20 * Math.log10(samplePeak) : -100
  };
}

/**
 * ITU-R BS.1770-4 Loudness & True Peak Meter.
 * Supports both live real-time readout via AnalyserNode and offline full-buffer analysis.
 */
export class LUFSMeter {
  /**
   * @param {number} [sampleRate=48000]
   */
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.coeffs = computeKWeightingCoefficients(sampleRate);
    this.reset();
  }

  reset() {
    this.stateL1 = { z1: 0, z2: 0 };
    this.stateL2 = { z1: 0, z2: 0 };
    this.stateR1 = { z1: 0, z2: 0 };
    this.stateR2 = { z1: 0, z2: 0 };
    this.momentaryBlocks = []; // 100 ms energy blocks, keep 4 for 400 ms
    this.shortTermBlocks = []; // keep 30 for 3.0 s
    this.gatedBlocks = [];     // all 400 ms block mean-squares for integrated LUFS
    this.momentaryLUFS = -70;
    this.shortTermLUFS = -70;
    this.integratedLUFS = -70;
    this.truePeakDb = -100;
    this.peakHoldDb = -100;
  }

  /**
   * Feed a live stereo block from AnalyserNodes (called from UI loop).
   * @param {Float32Array} left
   * @param {Float32Array} right
   */
  processLiveBlock(left, right) {
    const kL = applyBiquad(applyBiquad(left, this.coeffs.stage1, this.stateL1), this.coeffs.stage2, this.stateL2);
    const kR = applyBiquad(applyBiquad(right, this.coeffs.stage1, this.stateR1), this.coeffs.stage2, this.stateR2);

    let sumL = 0;
    let sumR = 0;
    for (let i = 0; i < kL.length; i++) {
      sumL += kL[i] * kL[i];
      sumR += kR[i] * kR[i];
    }
    const meanSq = (sumL + sumR) / Math.max(1, kL.length);

    this.momentaryBlocks.push(meanSq);
    if (this.momentaryBlocks.length > 12) this.momentaryBlocks.shift();

    this.shortTermBlocks.push(meanSq);
    if (this.shortTermBlocks.length > 90) this.shortTermBlocks.shift();

    const mEnergy = this.momentaryBlocks.reduce((a, b) => a + b, 0) / this.momentaryBlocks.length;
    const sEnergy = this.shortTermBlocks.reduce((a, b) => a + b, 0) / this.shortTermBlocks.length;

    this.momentaryLUFS = mEnergy > 1e-10 ? -0.691 + 10 * Math.log10(mEnergy) : -70;
    this.shortTermLUFS = sEnergy > 1e-10 ? -0.691 + 10 * Math.log10(sEnergy) : -70;

    // Absolute gate (-70 LUFS) accumulation for running integrated loudness
    if (this.momentaryLUFS > -70) {
      this.gatedBlocks.push(mEnergy);
      if (this.gatedBlocks.length > 3000) this.gatedBlocks.shift();
      this.integratedLUFS = this._computeGatedIntegrated(this.gatedBlocks);
    }

    const tpL = computeTruePeak4x(left).dbTP;
    const tpR = computeTruePeak4x(right).dbTP;
    this.truePeakDb = Math.max(tpL, tpR);
    if (this.truePeakDb > this.peakHoldDb) this.peakHoldDb = this.truePeakDb;
  }

  _computeGatedIntegrated(blocks) {
    if (blocks.length === 0) return -70;
    const absThresh = Math.pow(10, (-70 + 0.691) / 10);
    const aboveAbs = blocks.filter((e) => e > absThresh);
    if (aboveAbs.length === 0) return -70;
    const avgAbs = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
    const relThresh = avgAbs * Math.pow(10, -10 / 10); // -10 LU relative gate
    const aboveRel = aboveAbs.filter((e) => e > relThresh);
    if (aboveRel.length === 0) return -70;
    const finalMean = aboveRel.reduce((a, b) => a + b, 0) / aboveRel.length;
    return -0.691 + 10 * Math.log10(finalMean);
  }

  /**
   * Full offline ITU-R BS.1770-4 analysis on an AudioBuffer.
   * @param {AudioBuffer} audioBuffer
   * @returns {{ integratedLUFS: number, momentaryMaxLUFS: number, shortTermMaxLUFS: number, truePeakDb: number }}
   */
  analyzeBuffer(audioBuffer) {
    const sr = audioBuffer.sampleRate;
    const coeffs = computeKWeightingCoefficients(sr);
    const chCount = Math.min(2, audioBuffer.numberOfChannels);
    const filtered = [];
    let truePeakDb = -100;

    for (let ch = 0; ch < chCount; ch++) {
      const raw = audioBuffer.getChannelData(ch);
      const tp = computeTruePeak4x(raw).dbTP;
      if (tp > truePeakDb) truePeakDb = tp;
      const s1 = applyBiquad(raw, coeffs.stage1);
      filtered.push(applyBiquad(s1, coeffs.stage2));
    }

    const totalSamples = audioBuffer.length;
    const block400 = Math.round(sr * 0.4);
    const hop100 = Math.round(sr * 0.1);
    const blocks400 = [];
    let momentaryMax = -70;

    for (let start = 0; start + block400 <= totalSamples; start += hop100) {
      let energy = 0;
      for (let ch = 0; ch < filtered.length; ch++) {
        let sum = 0;
        const data = filtered[ch];
        for (let i = start; i < start + block400; i++) sum += data[i] * data[i];
        energy += sum / block400;
      }
      blocks400.push(energy);
      const lufs = energy > 1e-10 ? -0.691 + 10 * Math.log10(energy) : -70;
      if (lufs > momentaryMax) momentaryMax = lufs;
    }

    // 3-second short-term max (rolling average of 30 x 100ms hops -> ~27 overlapping 400ms blocks)
    let shortTermMax = -70;
    const stWindow = 27;
    if (blocks400.length >= stWindow) {
      let sum = 0;
      for (let i = 0; i < stWindow; i++) sum += blocks400[i];
      for (let i = stWindow; i <= blocks400.length; i++) {
        const avg = sum / stWindow;
        const lufs = avg > 1e-10 ? -0.691 + 10 * Math.log10(avg) : -70;
        if (lufs > shortTermMax) shortTermMax = lufs;
        if (i < blocks400.length) sum += blocks400[i] - blocks400[i - stWindow];
      }
    } else {
      shortTermMax = momentaryMax;
    }

    return {
      integratedLUFS: this._computeGatedIntegrated(blocks400),
      momentaryMaxLUFS: momentaryMax,
      shortTermMaxLUFS: shortTermMax,
      truePeakDb
    };
  }
}

/**
 * Real-time Log-Frequency Spectrum Analyzer with Peak-Hold trace.
 */
export class SpectrumAnalyzer {
  /**
   * @param {AnalyserNode} analyserNode
   * @param {HTMLCanvasElement} canvas
   */
  constructor(analyserNode, canvas) {
    this.analyser = analyserNode;
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0.82;
    this.canvas = canvas;
    this.ctx2d = canvas.getContext("2d");
    this.freqData = new Float32Array(this.analyser.frequencyBinCount);
    this.peakHold = new Float32Array(this.analyser.frequencyBinCount).fill(-100);
  }

  resetPeaks() {
    this.peakHold.fill(-100);
  }

  draw(sampleRate = 48000) {
    const c = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.analyser.getFloatFrequencyData(this.freqData);

    c.fillStyle = "#0b0f17";
    c.fillRect(0, 0, w, h);

    // Draw log-frequency grid (20 Hz to 20 kHz)
    const minFreq = 20;
    const maxFreq = 20000;
    const logMin = Math.log10(minFreq);
    const logMax = Math.log10(maxFreq);
    const freqToX = (f) => ((Math.log10(Math.max(minFreq, f)) - logMin) / (logMax - logMin)) * w;
    const dbToY = (db) => {
      const clamped = Math.max(-90, Math.min(0, db));
      return ((0 - clamped) / 90) * h;
    };

    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.lineWidth = 1;
    c.font = "10px ui-monospace, monospace";
    c.fillStyle = "#6c7a96";

    const gridFreqs = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];
    for (const f of gridFreqs) {
      const x = freqToX(f);
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
      const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
      c.fillText(label, x + 3, h - 5);
    }

    for (const db of [-12, -24, -36, -48, -60, -72]) {
      const y = dbToY(db);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      c.fillText(`${db}dB`, 4, y - 2);
    }

    const binCount = this.freqData.length;
    const nyquist = sampleRate / 2;

    // Spectrum fill
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(0, 210, 255, 0.55)");
    grad.addColorStop(1, "rgba(0, 210, 255, 0.04)");

    c.beginPath();
    c.moveTo(0, h);
    for (let i = 1; i < binCount; i++) {
      const freq = (i / binCount) * nyquist;
      if (freq < minFreq || freq > maxFreq) continue;
      const db = this.freqData[i];
      if (db > this.peakHold[i]) {
        this.peakHold[i] = db;
      } else {
        this.peakHold[i] = Math.max(-100, this.peakHold[i] - 0.12);
      }
      c.lineTo(freqToX(freq), dbToY(db));
    }
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = grad;
    c.fill();

    // Spectrum line
    c.beginPath();
    let started = false;
    for (let i = 1; i < binCount; i++) {
      const freq = (i / binCount) * nyquist;
      if (freq < minFreq || freq > maxFreq) continue;
      const x = freqToX(freq);
      const y = dbToY(this.freqData[i]);
      if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y);
    }
    c.strokeStyle = "#00d2ff";
    c.lineWidth = 1.6;
    c.stroke();

    // Peak hold line
    c.beginPath();
    started = false;
    for (let i = 1; i < binCount; i++) {
      const freq = (i / binCount) * nyquist;
      if (freq < minFreq || freq > maxFreq) continue;
      const x = freqToX(freq);
      const y = dbToY(this.peakHold[i]);
      if (!started) { c.moveTo(x, y); started = true; } else c.lineTo(x, y);
    }
    c.strokeStyle = "rgba(255, 159, 28, 0.7)";
    c.lineWidth = 1;
    c.stroke();
  }
}

/**
 * Draw an audio waveform with playhead indicator onto a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {AudioBuffer | null} buffer
 * @param {number} progress 0..1
 * @param {string} [color="#00d2ff"]
 */
export function drawWaveform(canvas, buffer, progress = 0, color = "#00d2ff") {
  const c = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  c.fillStyle = "#0b0f17";
  c.fillRect(0, 0, w, h);

  // Center line
  c.strokeStyle = "rgba(255,255,255,0.08)";
  c.beginPath();
  c.moveTo(0, h / 2);
  c.lineTo(w, h / 2);
  c.stroke();

  if (!buffer || buffer.length === 0) {
    c.fillStyle = "#5c6b82";
    c.font = "12px system-ui, sans-serif";
    c.textAlign = "center";
    c.fillText("Load audio files or click 'Demo Session' to begin", w / 2, h / 2 + 4);
    c.textAlign = "left";
    return;
  }

  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / w));
  const mid = h / 2;

  c.fillStyle = color;
  for (let x = 0; x < w; x++) {
    let min = 1.0;
    let max = -1.0;
    const base = x * step;
    for (let j = 0; j < step && base + j < data.length; j++) {
      const v = data[base + j];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const yTop = mid - max * mid * 0.9;
    const yBot = mid - min * mid * 0.9;
    c.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
  }

  // Playhead
  const px = Math.max(0, Math.min(w, progress * w));
  c.strokeStyle = "#ff9f1c";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(px, 0);
  c.lineTo(px, h);
  c.stroke();
}
