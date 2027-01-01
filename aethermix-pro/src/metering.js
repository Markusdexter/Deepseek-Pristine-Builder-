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
      const win = Math.abs(x) < POLYPHASE_HALF
        ? 0.54 + 0.46 * Math.cos((Math.PI * x) / POLYPHASE_HALF)
        : 0.08;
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
  if (!samples || samples.length === 0) {
    return { linear: 0, dbTP: -100, samplePeakDb: -100 };
  }
  let samplePeak = 0;
  let truePeak = 0;
  const len = samples.length;

  const c1 = POLYPHASE_BANK[1], c2 = POLYPHASE_BANK[2], c3 = POLYPHASE_BANK[3];
  const interiorStart = Math.min(len, POLYPHASE_HALF);
  const interiorEnd = Math.max(interiorStart, len - POLYPHASE_HALF);

  // Leading boundary (0 .. interiorStart - 1)
  for (let i = 0; i < interiorStart; i++) {
    const absVal = Math.abs(samples[i]);
    if (absVal > samplePeak) samplePeak = absVal;
    if (absVal > truePeak) truePeak = absVal;
    if (len >= 2) {
      const base = i - POLYPHASE_HALF + 1;
      for (let p = 1; p < 4; p++) {
        const coeffs = POLYPHASE_BANK[p];
        let acc = 0;
        for (let k = 0; k < POLYPHASE_TAPS; k++) {
          const idx = base + k;
          if (idx >= 0 && idx < len) acc += samples[idx] * coeffs[k];
        }
        const a = acc < 0 ? -acc : acc;
        if (a > truePeak) truePeak = a;
      }
    }
  }

  // Branchless fast interior path
  for (let i = interiorStart; i < interiorEnd; i++) {
    const v = samples[i];
    const absVal = v < 0 ? -v : v;
    if (absVal > samplePeak) samplePeak = absVal;
    if (absVal > truePeak) truePeak = absVal;
    const base = i - POLYPHASE_HALF + 1;
    let a1 = 0, a2 = 0, a3 = 0;
    for (let k = 0; k < POLYPHASE_TAPS; k++) {
      const s = samples[base + k];
      a1 += s * c1[k];
      a2 += s * c2[k];
      a3 += s * c3[k];
    }
    if (a1 < 0) a1 = -a1; if (a1 > truePeak) truePeak = a1;
    if (a2 < 0) a2 = -a2; if (a2 > truePeak) truePeak = a2;
    if (a3 < 0) a3 = -a3; if (a3 > truePeak) truePeak = a3;
  }

  // Trailing boundary (interiorEnd .. len - 1)
  for (let i = interiorEnd; i < len; i++) {
    const absVal = Math.abs(samples[i]);
    if (absVal > samplePeak) samplePeak = absVal;
    if (absVal > truePeak) truePeak = absVal;
    if (len >= 2) {
      const base = i - POLYPHASE_HALF + 1;
      for (let p = 1; p < 4; p++) {
        const coeffs = POLYPHASE_BANK[p];
        let acc = 0;
        for (let k = 0; k < POLYPHASE_TAPS; k++) {
          const idx = base + k;
          if (idx >= 0 && idx < len) acc += samples[idx] * coeffs[k];
        }
        const a = acc < 0 ? -acc : acc;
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

/**
 * Compute EBU Tech 3342 Loudness Range (LRA) in LU from an array of 3-second short-term
 * mean-square K-weighted energy blocks.
 *
 * Algorithm (EBU Tech 3342):
 *  1. Convert block energies to LUFS and apply absolute gate (> -70 LUFS).
 *  2. Compute power-averaged loudness of surviving blocks and apply relative gate (>= L_avg - 20 LU).
 *  3. Return P95 - P10 of the surviving LUFS distribution (0 LU if fewer than 2 blocks survive).
 *
 * @param {number[]} shortTermEnergies
 * @returns {number} Loudness Range in LU
 */
export function computeLRA(shortTermEnergies) {
  if (!Array.isArray(shortTermEnergies) || shortTermEnergies.length < 2) return 0;
  const absThresh = Math.pow(10, (-70 + 0.691) / 10);
  const aboveAbs = [];
  let sumAbs = 0;
  for (let i = 0; i < shortTermEnergies.length; i++) {
    const e = shortTermEnergies[i];
    if (e > absThresh) {
      aboveAbs.push(e);
      sumAbs += e;
    }
  }
  if (aboveAbs.length < 2) return 0;

  const avgAbs = sumAbs / aboveAbs.length;
  const relThresh = avgAbs * Math.pow(10, -20 / 10); // -20 LU relative gate per EBU Tech 3342
  const lufsVals = [];
  for (let i = 0; i < aboveAbs.length; i++) {
    if (aboveAbs[i] >= relThresh) {
      lufsVals.push(-0.691 + 10 * Math.log10(aboveAbs[i]));
    }
  }
  if (lufsVals.length < 2) return 0;

  lufsVals.sort((a, b) => a - b);
  const pct = (p) => {
    const idx = p * (lufsVals.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(lufsVals.length - 1, Math.ceil(idx));
    const frac = idx - lo;
    return lufsVals[lo] + (lufsVals[hi] - lufsVals[lo]) * frac;
  };
  return Math.max(0, pct(0.95) - pct(0.10));
}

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
    this.shortTermLraBlocks = []; // 3-second short-term energies for EBU Tech 3342 LRA
    this.momentaryLUFS = -70;
    this.shortTermLUFS = -70;
    this.integratedLUFS = -70;
    this.lraLU = 0;
    this.truePeakDb = -100;
    this.peakHoldDb = -100;
  }

  /**
   * Feed a live stereo block from AnalyserNodes (called from UI loop).
   * @param {Float32Array} left
   * @param {Float32Array} right
   */
  _kWeightEnergy(samples, c1, st1, c2, st2) {
    let z11 = st1.z1, z12 = st1.z2;
    let z21 = st2.z1, z22 = st2.z2;
    const b10 = c1.b0, b11 = c1.b1, b12 = c1.b2, a11 = c1.a1, a12 = c1.a2;
    const b20 = c2.b0, b21 = c2.b1, b22 = c2.b2, a21 = c2.a1, a22 = c2.a2;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y1 = b10 * x + z11;
      z11 = b11 * x - a11 * y1 + z12;
      z12 = b12 * x - a12 * y1;
      const y2 = b20 * y1 + z21;
      z21 = b21 * y1 - a21 * y2 + z22;
      z22 = b22 * y1 - a22 * y2;
      sum += y2 * y2;
    }
    st1.z1 = z11; st1.z2 = z12;
    st2.z1 = z21; st2.z2 = z22;
    return sum;
  }

  processLiveBlock(left, right) {
    const sumL = this._kWeightEnergy(left, this.coeffs.stage1, this.stateL1, this.coeffs.stage2, this.stateL2);
    const sumR = this._kWeightEnergy(right, this.coeffs.stage1, this.stateR1, this.coeffs.stage2, this.stateR2);
    const meanSq = (sumL + sumR) / Math.max(1, left.length);

    this.momentaryBlocks.push(meanSq);
    if (this.momentaryBlocks.length > 12) this.momentaryBlocks.shift();

    this.shortTermBlocks.push(meanSq);
    if (this.shortTermBlocks.length > 90) this.shortTermBlocks.shift();

    const mEnergy = this.momentaryBlocks.reduce((a, b) => a + b, 0) / this.momentaryBlocks.length;
    const sEnergy = this.shortTermBlocks.reduce((a, b) => a + b, 0) / this.shortTermBlocks.length;

    this.momentaryLUFS = mEnergy > 1e-10 ? -0.691 + 10 * Math.log10(mEnergy) : -70;
    this.shortTermLUFS = sEnergy > 1e-10 ? -0.691 + 10 * Math.log10(sEnergy) : -70;

    // Absolute gate (-70 LUFS) accumulation for running integrated loudness & LRA
    if (this.momentaryLUFS > -70) {
      this.gatedBlocks.push(mEnergy);
      if (this.gatedBlocks.length > 3000) this.gatedBlocks.shift();
      this.integratedLUFS = this._computeGatedIntegrated(this.gatedBlocks);
    }
    if (this.shortTermLUFS > -70 && this.shortTermBlocks.length >= 15) {
      this.shortTermLraBlocks.push(sEnergy);
      if (this.shortTermLraBlocks.length > 3000) this.shortTermLraBlocks.shift();
      this.lraLU = computeLRA(this.shortTermLraBlocks);
    }

    const tpL = computeTruePeak4x(left).dbTP;
    const tpR = computeTruePeak4x(right).dbTP;
    this.truePeakDb = Math.max(tpL, tpR);
    if (this.truePeakDb > this.peakHoldDb) this.peakHoldDb = this.truePeakDb;
  }

  _computeGatedIntegrated(blocks) {
    const n = blocks.length;
    if (n === 0) return -70;
    const absThresh = 1.1724653045904975e-7; // 10^((-70 + 0.691) / 10)
    let sumAbs = 0, cntAbs = 0;
    for (let i = 0; i < n; i++) {
      const e = blocks[i];
      if (e > absThresh) { sumAbs += e; cntAbs++; }
    }
    if (cntAbs === 0) return -70;
    const relThresh = (sumAbs / cntAbs) * 0.1; // -10 LU relative gate
    let sumRel = 0, cntRel = 0;
    for (let i = 0; i < n; i++) {
      const e = blocks[i];
      if (e > absThresh && e >= relThresh) { sumRel += e; cntRel++; }
    }
    if (cntRel === 0) return -70;
    return -0.691 + 10 * Math.log10(sumRel / cntRel);
  }

  /**
   * Full offline ITU-R BS.1770-4 analysis on an AudioBuffer.
   * @param {AudioBuffer} audioBuffer
   * @returns {{ integratedLUFS: number, momentaryMaxLUFS: number, shortTermMaxLUFS: number, truePeakDb: number }}
   */
  analyzeBuffer(audioBuffer) {
    const sr = audioBuffer.sampleRate;
    const coeffs = computeKWeightingCoefficients(sr);
    // ITU-R BS.1770-4 channel weights: L/R/C=1.0, LFE(ch3)=0.0, Ls/Rs(ch4,5)=1.41 (+1.5 dB)
    const chCount = Math.min(6, Math.max(0, audioBuffer.numberOfChannels || 0));
    const chWeights = chCount >= 6 ? [1.0, 1.0, 1.0, 0.0, 1.41, 1.41]
      : chCount === 5 ? [1.0, 1.0, 1.0, 1.41, 1.41]
      : Array(chCount).fill(1.0);
    const filtered = [];
    let truePeakDb = -100;

    for (let ch = 0; ch < chCount; ch++) {
      const raw = audioBuffer.getChannelData(ch);
      const tp = computeTruePeak4x(raw).dbTP;
      if (tp > truePeakDb) truePeakDb = tp;
      const s1 = applyBiquad(raw, coeffs.stage1);
      filtered.push(applyBiquad(s1, coeffs.stage2));
    }

    const totalSamples = audioBuffer.length || 0;
    const block400 = Math.max(1, Math.round(sr * 0.4));
    const hop100 = Math.max(1, Math.round(sr * 0.1));
    const blocks400 = [];
    let momentaryMax = -70;

    for (let start = 0; start + block400 <= totalSamples; start += hop100) {
      let energy = 0;
      for (let ch = 0; ch < filtered.length; ch++) {
        const w = chWeights[ch];
        if (w === 0) continue;
        let sum = 0;
        const data = filtered[ch];
        for (let i = start; i < start + block400; i++) sum += data[i] * data[i];
        energy += w * (sum / block400);
      }
      blocks400.push(energy);
      const lufs = energy > 1e-10 ? -0.691 + 10 * Math.log10(energy) : -70;
      if (lufs > momentaryMax) momentaryMax = lufs;
    }

    // Short-item fallback (< 400 ms but non-empty): measure over available samples instead of -70 LUFS
    if (blocks400.length === 0 && totalSamples > 0 && filtered.length > 0) {
      let energy = 0;
      for (let ch = 0; ch < filtered.length; ch++) {
        const w = chWeights[ch];
        if (w === 0) continue;
        let sum = 0;
        const data = filtered[ch];
        for (let i = 0; i < totalSamples; i++) sum += data[i] * data[i];
        energy += w * (sum / totalSamples);
      }
      blocks400.push(energy);
      momentaryMax = energy > 1e-10 ? -0.691 + 10 * Math.log10(energy) : -70;
    }

    // 3-second short-term blocks (hop 100 ms) for short-term max & EBU Tech 3342 LRA
    let shortTermMax = -70;
    const stEnergies = [];
    const block3000 = Math.round(sr * 3.0);
    if (totalSamples >= block3000) {
      // Exact 3-second sliding window in 100 ms hops
      for (let start = 0; start + block3000 <= totalSamples; start += hop100) {
        let energy = 0;
        for (let ch = 0; ch < filtered.length; ch++) {
          const w = chWeights[ch];
          if (w === 0) continue;
          let sum = 0;
          const data = filtered[ch];
          for (let i = start; i < start + block3000; i++) sum += data[i] * data[i];
          energy += w * (sum / block3000);
        }
        stEnergies.push(energy);
        const lufs = energy > 1e-10 ? -0.691 + 10 * Math.log10(energy) : -70;
        if (lufs > shortTermMax) shortTermMax = lufs;
      }
    } else {
      shortTermMax = momentaryMax;
    }

    return {
      integratedLUFS: this._computeGatedIntegrated(blocks400),
      momentaryMaxLUFS: momentaryMax,
      shortTermMaxLUFS: shortTermMax,
      lraLU: computeLRA(stEnergies),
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

  _getLayout(binCount, sampleRate, w, h) {
    const key = `${binCount}|${sampleRate}|${w}|${h}`;
    if (this._layoutKey === key) return this._layout;
    const minFreq = 20, maxFreq = 20000;
    const logMin = Math.log10(minFreq), invSpan = w / (Math.log10(maxFreq) - logMin);
    const freqToX = (f) => (Math.log10(Math.max(minFreq, f)) - logMin) * invSpan;
    const nyquist = sampleRate * 0.5;
    const binX = new Float32Array(binCount);
    let binStart = binCount, binEnd = 0;
    for (let i = 1; i < binCount; i++) {
      const freq = (i / binCount) * nyquist;
      if (freq >= minFreq && freq <= maxFreq) {
        if (i < binStart) binStart = i;
        binEnd = i;
        binX[i] = freqToX(freq);
      }
    }
    const gridFreqs = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];
    const gridX = gridFreqs.map(freqToX);
    const gridLabels = gridFreqs.map((f) => (f >= 1000 ? `${f / 1000}k` : `${f}`));
    const dbLevels = [-12, -24, -36, -48, -60, -72];
    const dbY = dbLevels.map((db) => (-db / 90) * h);
    const dbLabels = dbLevels.map((db) => `${db}dB`);
    const grad = this.ctx2d.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(0, 210, 255, 0.55)");
    grad.addColorStop(1, "rgba(0, 210, 255, 0.04)");
    this._layoutKey = key;
    this._layout = { binStart, binEnd, binX, gridX, gridLabels, dbY, dbLabels, grad, yScale: -h / 90 };
    return this._layout;
  }

  draw(sampleRate = 48000) {
    const c = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const freqData = this.freqData;
    const peakHold = this.peakHold;
    this.analyser.getFloatFrequencyData(freqData);

    c.fillStyle = "#0b0f17";
    c.fillRect(0, 0, w, h);

    const lay = this._getLayout(freqData.length, sampleRate, w, h);
    const { binStart, binEnd, binX, gridX, gridLabels, dbY, dbLabels, grad, yScale } = lay;

    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.lineWidth = 1;
    c.font = "10px ui-monospace, monospace";
    c.fillStyle = "#6c7a96";

    for (let g = 0; g < gridX.length; g++) {
      const x = gridX[g];
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
      c.fillText(gridLabels[g], x + 3, h - 5);
    }
    for (let d = 0; d < dbY.length; d++) {
      const y = dbY[d];
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      c.fillText(dbLabels[d], 4, y - 2);
    }

    // Spectrum fill + peak hold update in one pass
    c.beginPath();
    c.moveTo(0, h);
    for (let i = binStart; i <= binEnd; i++) {
      const db = freqData[i];
      if (db > peakHold[i]) peakHold[i] = db;
      else peakHold[i] = peakHold[i] - 0.12 > -100 ? peakHold[i] - 0.12 : -100;
      const clamped = db < -90 ? -90 : (db > 0 ? 0 : db);
      c.lineTo(binX[i], clamped * yScale);
    }
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = grad;
    c.fill();

    // Spectrum line
    c.beginPath();
    for (let i = binStart; i <= binEnd; i++) {
      const db = freqData[i];
      const clamped = db < -90 ? -90 : (db > 0 ? 0 : db);
      if (i === binStart) c.moveTo(binX[i], clamped * yScale);
      else c.lineTo(binX[i], clamped * yScale);
    }
    c.strokeStyle = "#00d2ff";
    c.lineWidth = 1.6;
    c.stroke();

    // Peak hold line
    c.beginPath();
    for (let i = binStart; i <= binEnd; i++) {
      const db = peakHold[i];
      const clamped = db < -90 ? -90 : (db > 0 ? 0 : db);
      if (i === binStart) c.moveTo(binX[i], clamped * yScale);
      else c.lineTo(binX[i], clamped * yScale);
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
const _WAVEFORM_PEAK_CACHE = new WeakMap();
function getWaveformPeaks(data, w) {
  let byWidth = _WAVEFORM_PEAK_CACHE.get(data);
  if (!byWidth) { byWidth = new Map(); _WAVEFORM_PEAK_CACHE.set(data, byWidth); }
  let entry = byWidth.get(w);
  if (entry) return entry;
  const mins = new Float32Array(w);
  const maxs = new Float32Array(w);
  const step = Math.max(1, Math.floor(data.length / w));
  const len = data.length;
  for (let x = 0; x < w; x++) {
    let min = 1.0, max = -1.0;
    const base = x * step;
    const end = base + step < len ? base + step : len;
    for (let i = base; i < end; i++) {
      const v = data[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    mins[x] = min;
    maxs[x] = max;
  }
  entry = { mins, maxs };
  if (byWidth.size > 8) byWidth.clear();
  byWidth.set(w, entry);
  return entry;
}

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
  const { mins, maxs } = getWaveformPeaks(data, w);
  const mid = h * 0.5;
  const scale = mid * 0.9;

  c.fillStyle = color;
  for (let x = 0; x < w; x++) {
    const yTop = mid - maxs[x] * scale;
    const yBot = mid - mins[x] * scale;
    const barH = yBot - yTop;
    c.fillRect(x, yTop, 1, barH > 1 ? barH : 1);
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


/**
 * Rolling Loudness-Over-Time Graph (Momentary & Short-Term LUFS with Target Line).
 */
export class LoudnessHistoryGraph {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ maxPoints?: number, targetLUFS?: number }} [opts]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx2d = canvas ? canvas.getContext("2d") : null;
    this.maxPoints = opts.maxPoints || 240;
    this.targetLUFS = typeof opts.targetLUFS === "number" ? opts.targetLUFS : -14;
    /** @type {Array<{ m: number, s: number }>} */
    this.history = [];
    this._lastPushMs = 0;
  }

  setTarget(lufs) {
    if (Number.isFinite(lufs)) this.targetLUFS = Math.max(-36, Math.min(-4, lufs));
  }

  reset() {
    this.history = [];
  }

  /**
   * Push a new momentary & short-term reading (throttled to ~6 Hz for smooth 40s window).
   * @param {number} momentary
   * @param {number} shortTerm
   * @param {number} [nowMs]
   */
  push(momentary, shortTerm, nowMs = performance.now()) {
    if (nowMs - this._lastPushMs < 160) return;
    this._lastPushMs = nowMs;
    this.history.push({
      m: Number.isFinite(momentary) ? Math.max(-54, Math.min(0, momentary)) : -54,
      s: Number.isFinite(shortTerm) ? Math.max(-54, Math.min(0, shortTerm)) : -54
    });
    if (this.history.length > this.maxPoints) this.history.shift();
  }

  draw() {
    if (!this.ctx2d || !this.canvas) return;
    const c = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const minDb = -48;
    const maxDb = 0;
    const yOf = (db) => {
      const clamped = Math.max(minDb, Math.min(maxDb, db));
      return ((maxDb - clamped) / (maxDb - minDb)) * (h - 14) + 7;
    };

    c.fillStyle = "#0b0f17";
    c.fillRect(0, 0, w, h);

    // Horizontal LUFS grid
    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.fillStyle = "#6c7a96";
    c.font = "9px ui-monospace, monospace";
    c.lineWidth = 1;
    for (const db of [-42, -30, -24, -18, -14, -9, -6]) {
      const y = yOf(db);
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      if (db === -30 || db === -18 || db === -6) c.fillText(String(db), 3, y - 2);
    }

    // Target LUFS dashed line
    const ty = yOf(this.targetLUFS);
    c.save();
    c.setLineDash([4, 3]);
    c.strokeStyle = "rgba(46, 229, 157, 0.85)";
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, ty);
    c.lineTo(w, ty);
    c.stroke();
    c.restore();
    c.fillStyle = "#2ee59d";
    c.fillText(`Target ${this.targetLUFS.toFixed(0)}`, w - 58, Math.max(10, ty - 3));

    if (this.history.length > 1) {
      const stepX = w / (this.maxPoints - 1);
      const startX = w - (this.history.length - 1) * stepX;

      // Momentary trace (cyan)
      c.beginPath();
      for (let i = 0; i < this.history.length; i++) {
        const x = startX + i * stepX;
        const y = yOf(this.history[i].m);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.strokeStyle = "rgba(0, 210, 255, 0.72)";
      c.lineWidth = 1.3;
      c.stroke();

      // Short-term trace (amber)
      c.beginPath();
      for (let i = 0; i < this.history.length; i++) {
        const x = startX + i * stepX;
        const y = yOf(this.history[i].s);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.strokeStyle = "#ff9f1c";
      c.lineWidth = 2;
      c.stroke();
    } else {
      c.fillStyle = "#6c7a96";
      c.font = "11px sans-serif";
      c.fillText("Play audio to plot Momentary & Short-Term LUFS", 10, h / 2 + 4);
    }

    // Compact legend
    c.font = "9px sans-serif";
    c.fillStyle = "#00d2ff"; c.fillText("— M", 26, 11);
    c.fillStyle = "#ff9f1c"; c.fillText("— S", 52, 11);
  }
}

/**
 * Stereo Goniometer (Vectorscope) and Pearson Stereo Correlation Meter.
 */
export class StereoVectorscope {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx2d = canvas ? canvas.getContext("2d") : null;
    this.correlation = 1.0;
    this.smoothedCorrelation = 1.0;
  }

  /**
   * Compute instantaneous and smoothed Pearson stereo correlation r in [-1, +1].
   * @param {Float32Array} left
   * @param {Float32Array} right
   * @returns {{ correlation: number, smoothedCorrelation: number }}
   */
  computeCorrelation(left, right) {
    let dot = 0;
    let sumL = 0;
    let sumR = 0;
    const len = Math.min(left.length, right.length);
    for (let i = 0; i < len; i++) {
      const l = left[i];
      const r = right[i];
      dot += l * r;
      sumL += l * l;
      sumR += r * r;
    }
    const denom = Math.sqrt(sumL * sumR);
    const corr = denom > 1e-9 ? Math.max(-1, Math.min(1, dot / denom)) : 0;
    this.correlation = corr;
    if (denom > 1e-9) {
      this.smoothedCorrelation = this.smoothedCorrelation * 0.85 + corr * 0.15;
    }
    return { correlation: this.correlation, smoothedCorrelation: this.smoothedCorrelation };
  }

  /**
   * Render the goniometer Lissajous display (Mid = vertical, Side = horizontal).
   * @param {Float32Array} left
   * @param {Float32Array} right
   */
  draw(left, right) {
    if (!this.ctx2d || !this.canvas) return;
    const c = this.ctx2d;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.44;

    // Slight phosphor persistence fade
    c.fillStyle = "rgba(11, 15, 23, 0.38)";
    c.fillRect(0, 0, w, h);

    // Circular graticule & M/S + L/R axes
    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.stroke();

    // Vertical (M) & Horizontal (S)
    c.beginPath();
    c.moveTo(cx, cy - radius); c.lineTo(cx, cy + radius);
    c.moveTo(cx - radius, cy); c.lineTo(cx + radius, cy);
    c.stroke();

    // Diagonal L/R axes
    const diag = radius * Math.SQRT1_2;
    c.strokeStyle = "rgba(255,255,255,0.05)";
    c.beginPath();
    c.moveTo(cx - diag, cy - diag); c.lineTo(cx + diag, cy + diag);
    c.moveTo(cx + diag, cy - diag); c.lineTo(cx - diag, cy + diag);
    c.stroke();

    c.fillStyle = "#6c7a96";
    c.font = "9px ui-monospace, monospace";
    c.fillText("L", cx - diag - 8, cy - diag + 4);
    c.fillText("R", cx + diag + 2, cy - diag + 4);
    c.fillText("+M", cx - 7, cy - radius - 2);

    if (!left || !right || left.length === 0) return;

    // Plot rotated 45 deg: x = (L - R) * 0.707, y = -(L + R) * 0.707
    const step = Math.max(1, Math.floor(left.length / 400));
    const color = this.smoothedCorrelation < 0 ? "rgba(255, 77, 109, 0.78)" : "rgba(0, 210, 255, 0.72)";
    c.strokeStyle = color;
    c.lineWidth = 1.1;
    c.beginPath();
    let started = false;
    for (let i = 0; i < left.length; i += step) {
      const l = left[i];
      const r = right[i];
      const s = (l - r) * Math.SQRT1_2;
      const m = (l + r) * Math.SQRT1_2;
      const px = cx + Math.max(-1, Math.min(1, s)) * radius;
      const py = cy - Math.max(-1, Math.min(1, m)) * radius;
      if (!started) { c.moveTo(px, py); started = true; }
      else c.lineTo(px, py);
    }
    c.stroke();
  }
}
