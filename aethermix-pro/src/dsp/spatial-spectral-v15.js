/**
 * AetherMix Pro v1.5 — Spatial & Spectral Algorithms (#55, #56, #57, #91)
 *
 * Implements:
 *   - Algo #55: Haas Widening (5-30 ms single-channel delay + real-time comb-filtering warning)
 *   - Algo #56: All-Pass Phase Rotation (200-800 Hz RBJ all-pass, exact unity magnitude)
 *   - Algo #57: LR4 All-Pass Phase Compensation on parallel/bypass path (flat ±0.1 dB blend)
 *   - Algo #91: STFT Spectral Ducking (per-bin sidechain dynamic EQ, zero-phase COLA WOLA)
 *
 * Pure ES module, zero DOM / Web Audio dependencies.
 */

import { Biquad, clamp, dbToGain, flushDenormal, LR4Crossover } from "./kernels.js";
import { stftForward, stftInverse } from "./spectral-delivery-v14.js";

// ─── Algo #55: Haas Widening with Comb-Filtering Warning ─────────────────────

class BitmaskDelay {
  constructor(minCap) {
    let size = 1;
    while (size < Math.max(16, minCap + 4)) size <<= 1;
    this.buf = new Float64Array(size);
    this.mask = size - 1;
    this.pos = 0;
  }
  reset() { this.buf.fill(0); this.pos = 0; }
  process(x, delaySamples) {
    this.buf[this.pos] = flushDenormal(x);
    const out = this.buf[(this.pos - delaySamples) & this.mask];
    this.pos = (this.pos + 1) & this.mask;
    return out;
  }
}

export const HAAS_DEFAULTS = Object.freeze({
  bypass: false,
  delayMs: 12.0,    // 0 .. 30 ms (Haas window 5..30 ms)
  channel: "R",     // "L" | "R"
  mix: 1.0,
});

/**
 * Haas Stereo Widener with mono comb-filtering warning telemetry (Algo #55).
 */
export class HaasWidenerKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...HAAS_DEFAULTS };
    this.maxSamples = Math.ceil(0.035 * sampleRate);
    this.delay = new BitmaskDelay(this.maxSamples);
    this.delaySamples = Math.round((HAAS_DEFAULTS.delayMs / 1000) * sampleRate);
  }

  setParams(patch = {}) {
    const p = this.params;
    if (typeof patch.bypass === "boolean") p.bypass = patch.bypass;
    if (typeof patch.delayMs === "number") p.delayMs = clamp(patch.delayMs, 0, 30);
    if (patch.channel === "L" || patch.channel === "R") p.channel = patch.channel;
    if (typeof patch.mix === "number") p.mix = clamp(patch.mix, 0, 1);
    this.delaySamples = clamp(Math.round((p.delayMs / 1000) * this.sampleRate), 0, this.maxSamples);
  }

  reset() { this.delay.reset(); }

  /**
   * Returns comb-filtering warning metadata when summed to mono.
   * First destructive comb notch occurs at f_notch = 1 / (2 * delaySec).
   */
  getCombWarning() {
    const dMs = this.params.delayMs;
    const active = !this.params.bypass && dMs >= 1.0 && this.params.mix > 0.05;
    const firstNotchHz = dMs > 0 ? 1000 / (2 * dMs) : Infinity;
    return {
      warning: active,
      delayMs: dMs,
      firstNotchHz,
      message: active
        ? `Mono comb-filtering warning: ${dMs.toFixed(1)} ms Haas delay creates notches starting at ${firstNotchHz.toFixed(1)} Hz when summed to mono.`
        : "No Haas comb-filtering risk.",
    };
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass || this.delaySamples === 0 || channels.length < 2) return;
    const idx = this.params.channel === "L" ? 0 : 1;
    const ch = channels[idx];
    const d = this.delaySamples;
    const mix = this.params.mix;
    for (let i = 0; i < blockSize; i++) {
      const dry = ch[i];
      const wet = this.delay.process(dry, d);
      const out = dry * (1 - mix) + wet * mix;
      ch[i] = Math.abs(out) < 1e-12 ? 0 : out;
    }
  }
}

// ─── Algo #56: All-Pass Phase Rotation (200-800 Hz RBJ All-Pass) ─────────────

export const PHASEROT_DEFAULTS = Object.freeze({
  bypass: false,
  freqHz: 400,     // 200-800 Hz nominal vocal/crossover phase rotation range
  q: 0.707,
  stages: 2,       // 1..4 cascaded 2nd-order all-pass stages
});

/**
 * RBJ All-Pass Phase Rotator: alters phase without changing magnitude response (Algo #56).
 */
export class AllpassPhaseRotatorKernel {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.params = { ...PHASEROT_DEFAULTS };
    this.stagesL = Array.from({ length: 4 }, () => new Biquad(sampleRate));
    this.stagesR = Array.from({ length: 4 }, () => new Biquad(sampleRate));
    this._sync();
  }

  _sync() {
    const fc = clamp(this.params.freqHz, 40, this.sampleRate * 0.45);
    const q = clamp(this.params.q, 0.2, 8.0);
    for (let s = 0; s < 4; s++) {
      this.stagesL[s].set("allpass", fc, q);
      this.stagesR[s].set("allpass", fc, q);
    }
  }

  setParams(patch = {}) {
    const p = this.params;
    if (typeof patch.bypass === "boolean") p.bypass = patch.bypass;
    if (typeof patch.freqHz === "number") p.freqHz = clamp(patch.freqHz, 40, 8000);
    if (typeof patch.q === "number") p.q = clamp(patch.q, 0.2, 8.0);
    if (typeof patch.stages === "number") p.stages = clamp(Math.round(patch.stages), 1, 4);
    this._sync();
  }

  reset() {
    for (let s = 0; s < 4; s++) { this.stagesL[s].reset(); this.stagesR[s].reset(); }
  }

  process(channels, blockSize = channels[0].length) {
    if (this.params.bypass) return;
    const L = channels[0];
    const R = channels[1] || null;
    const stages = this.params.stages;
    for (let i = 0; i < blockSize; i++) {
      let l = L[i];
      for (let s = 0; s < stages; s++) l = this.stagesL[s].process(l);
      L[i] = Math.abs(l) < 1e-12 ? 0 : l;
      if (R) {
        let r = R[i];
        for (let s = 0; s < stages; s++) r = this.stagesR[s].process(r);
        R[i] = Math.abs(r) < 1e-12 ? 0 : r;
      }
    }
  }
}

// ─── Algo #57: LR4 All-Pass Phase Compensation on Parallel/Bypass Path ───────

/**
 * Splits a signal with an LR4 crossover and phase-aligns the dry/bypass path using
 * the exact matching 2nd-order Butterworth all-pass filter at fc so parallel blending
 * sums flat within ±0.1 dB across 20 Hz - 20 kHz (Algo #57).
 */
export class Lr4PhaseCompensatedBlender {
  constructor(sampleRate = 48000, crossoverHz = 1000) {
    this.sampleRate = sampleRate;
    this.crossoverHz = clamp(crossoverHz, 40, sampleRate * 0.45);
    this.xo = new LR4Crossover(sampleRate, this.crossoverHz);
    this.dryAllpass = new Biquad(sampleRate);
    this.dryAllpass.set("allpass", this.crossoverHz, Math.SQRT1_2);
  }

  reset() {
    this.xo.reset();
    this.dryAllpass.reset();
  }

  /**
   * Process buffer blending LR4-split sum with dry path.
   * @param {Float32Array} input
   * @param {number} [wetMix=0.5]
   * @param {boolean} [compensateDry=true] Set false only to demonstrate uncompensated cancellation
   */
  processBuffer(input, wetMix = 0.5, compensateDry = true) {
    this.reset();
    const out = new Float32Array(input.length);
    const wet = clamp(wetMix, 0, 1);
    const dry = 1 - wet;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const low = this.xo.lp2.process(this.xo.lp1.process(x));
      const high = this.xo.hp2.process(this.xo.hp1.process(x));
      const lr4Sum = low + high;
      const dryAligned = compensateDry ? this.dryAllpass.process(x) : x;
      out[i] = dry * dryAligned + wet * lr4Sum;
    }
    return out;
  }
}

// ─── Algo #91: STFT Spectral Ducking (Per-Bin Sidechain Dynamic EQ) ──────────

/**
 * Zero-phase per-bin STFT spectral ducking (Algo #91):
 * Attenuates frequency bins in targetSignal where sidechainSignal exceeds thresholdDb,
 * carving surgical space for vocals/lead instruments without minimum-phase ringing.
 *
 * @param {Float32Array} targetSignal
 * @param {Float32Array} sidechainSignal
 * @param {number} [sampleRate=48000]
 * @param {{ fftSize?: number, hopSize?: number, thresholdDb?: number, ratio?: number, maxCutDb?: number, minFreq?: number, maxFreq?: number }} [options]
 * @returns {Float32Array}
 */
export function spectralDucking(targetSignal, sidechainSignal, sampleRate = 48000, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? (fftSize >>> 2); // 75% Hann COLA overlap
  const thresholdDb = options.thresholdDb ?? -30;
  const ratio = Math.max(1.1, options.ratio ?? 4.0);
  const maxCutDb = clamp(options.maxCutDb ?? 18, 0, 36);
  const minFreq = options.minFreq ?? 80;
  const maxFreq = Math.min(options.maxFreq ?? 16000, sampleRate * 0.45);

  const stftT = stftForward(targetSignal, { fftSize, hopSize });
  const stftS = stftForward(sidechainSignal, { fftSize, hopSize });
  const nBins = (fftSize >>> 1) + 1;
  const binHz = sampleRate / fftSize;
  const minBin = Math.max(1, Math.floor(minFreq / binHz));
  const maxBin = Math.min(nBins - 2, Math.ceil(maxFreq / binHz));
  // Normalize FFT bin magnitude to approximate dBFS
  const binScale = 2 / (fftSize * 0.5);
  const prevGain = new Float64Array(nBins);
  prevGain.fill(1.0);

  const nFrames = Math.min(stftT.frames.length, stftS.frames.length);
  for (let f = 0; f < nFrames; f++) {
    const tFrame = stftT.frames[f];
    const sFrame = stftS.frames[f];
    for (let k = minBin; k <= maxBin; k++) {
      const sMag = Math.hypot(sFrame.re[k], sFrame.im[k]) * binScale;
      const sDb = sMag > 1e-12 ? 20 * Math.log10(sMag) : -120;
      let targetGain = 1.0;
      if (sDb > thresholdDb) {
        const over = sDb - thresholdDb;
        const cutDb = Math.min(maxCutDb, over * (1 - 1 / ratio));
        targetGain = dbToGain(-cutDb);
      }
      const alpha = targetGain < prevGain[k] ? 0.3 : 0.7;
      const g = alpha * prevGain[k] + (1 - alpha) * targetGain;
      prevGain[k] = g;

      tFrame.re[k] *= g;
      tFrame.im[k] *= g;
      if (k > 0 && k < nBins - 1) {
        const mirror = fftSize - k;
        tFrame.re[mirror] *= g;
        tFrame.im[mirror] *= g;
      }
    }
  }

  return stftInverse(stftT);
}

/**
 * Stereo STFT Spectral Ducking with per-bin reduction telemetry, temporal smoothing & wet/dry mix (Algo #91).
 *
 * Uses a linked mono sidechain detector across channels so stereo imaging of the target track
 * is preserved without L/R gain shifting.
 *
 * @param {Float32Array[]} targetChannels [L, R]
 * @param {Float32Array[]} sidechainChannels [scL, scR]
 * @param {number} [sampleRate=48000]
 * @param {{ fftSize?: number, hopSize?: number, thresholdDb?: number, ratio?: number, maxCutDb?: number, minFreq?: number, maxFreq?: number, smoothing?: number, mix?: number }} [options]
 * @returns {{ channels: Float32Array[], avgReductionDb: Float32Array, peakReductionDb: number, binHz: number, fftSize: number }}
 */
export function spectralDuckingStereo(targetChannels, sidechainChannels, sampleRate = 48000, options = {}) {
  const nCh = targetChannels.length;
  const n = targetChannels[0].length;
  const fftSize = [512, 1024, 2048, 4096].includes(options.fftSize) ? options.fftSize : 2048;
  const hopSize = options.hopSize ?? (fftSize >>> 2);
  const thresholdDb = clamp(Number(options.thresholdDb ?? -30), -60, 0);
  const ratio = clamp(Number(options.ratio ?? 4.0), 1.1, 20);
  const maxCutDb = clamp(Number(options.maxCutDb ?? 18), 0, 36);
  const minFreq = clamp(Number(options.minFreq ?? 80), 20, sampleRate * 0.44);
  const maxFreq = clamp(Number(options.maxFreq ?? 16000), minFreq + 20, sampleRate * 0.45);
  const smoothing = clamp(Number(options.smoothing ?? 0.5), 0, 0.95);
  const mix = clamp(Number(options.mix ?? 1.0), 0, 1);

  const nBins = (fftSize >>> 1) + 1;
  const binHz = sampleRate / fftSize;
  const avgReductionDb = new Float32Array(nBins);

  if (mix <= 0 || maxCutDb <= 0) {
    return {
      channels: targetChannels.map((ch) => new Float32Array(ch)),
      avgReductionDb,
      peakReductionDb: 0,
      binHz,
      fftSize,
    };
  }

  // Linked mono sidechain sum (matches target length)
  const scMono = new Float32Array(n);
  const scL = sidechainChannels[0];
  const scR = sidechainChannels[1] || sidechainChannels[0];
  const scLen = Math.min(n, scL.length);
  for (let i = 0; i < scLen; i++) scMono[i] = 0.5 * (scL[i] + scR[i]);

  const stftS = stftForward(scMono, { fftSize, hopSize });
  const stftTargets = targetChannels.map((ch) => stftForward(ch, { fftSize, hopSize }));

  const minBin = Math.max(1, Math.floor(minFreq / binHz));
  const maxBin = Math.min(nBins - 2, Math.ceil(maxFreq / binHz));
  const binScale = 2 / (fftSize * 0.5);
  const prevGain = new Float64Array(nBins).fill(1.0);
  const sumCutDb = new Float64Array(nBins);
  let peakReductionDb = 0;

  const nFrames = Math.min(stftS.frames.length, stftTargets[0].frames.length);
  const atkAlpha = smoothing * 0.5;
  const relAlpha = Math.min(0.96, 0.35 + smoothing * 0.6);

  for (let f = 0; f < nFrames; f++) {
    const sFrame = stftS.frames[f];
    for (let k = minBin; k <= maxBin; k++) {
      const sMag = Math.hypot(sFrame.re[k], sFrame.im[k]) * binScale;
      const sDb = sMag > 1e-12 ? 20 * Math.log10(sMag) : -120;
      let targetGain = 1.0;
      if (sDb > thresholdDb) {
        const over = sDb - thresholdDb;
        const cutDb = Math.min(maxCutDb, over * (1 - 1 / ratio));
        targetGain = dbToGain(-cutDb);
      }
      const alpha = targetGain < prevGain[k] ? atkAlpha : relAlpha;
      const g = alpha * prevGain[k] + (1 - alpha) * targetGain;
      prevGain[k] = g;

      const appliedCutDb = g < 1 ? -20 * Math.log10(Math.max(1e-6, g)) : 0;
      sumCutDb[k] += appliedCutDb;
      if (appliedCutDb > peakReductionDb) peakReductionDb = appliedCutDb;

      for (let c = 0; c < nCh; c++) {
        const tFrame = stftTargets[c].frames[f];
        tFrame.re[k] *= g;
        tFrame.im[k] *= g;
        if (k > 0 && k < nBins - 1) {
          const mirror = fftSize - k;
          tFrame.re[mirror] *= g;
          tFrame.im[mirror] *= g;
        }
      }
    }
  }

  if (nFrames > 0) {
    for (let k = 0; k < nBins; k++) avgReductionDb[k] = sumCutDb[k] / nFrames;
  }

  const wetChannels = stftTargets.map((st) => stftInverse(st));
  const outChannels = [];
  for (let c = 0; c < nCh; c++) {
    const dry = targetChannels[c];
    const wet = wetChannels[c];
    const out = new Float32Array(n);
    if (mix >= 1) {
      out.set(wet.subarray(0, n));
    } else {
      const d = 1 - mix;
      for (let i = 0; i < n; i++) out[i] = d * dry[i] + mix * wet[i];
    }
    outChannels.push(out);
  }

  return { channels: outChannels, avgReductionDb, peakReductionDb, binHz, fftSize };
}

/**
 * DOM-free controller for non-destructive track-to-track STFT Spectral Ducking (#91).
 * Preserves original track buffers so users can re-process from source or revert cleanly.
 */
export class SpectralDuckingController {
  /** @param {object} engine AudioEngine instance */
  constructor(engine) {
    this.engine = engine;
    /** @type {Map<string, AudioBuffer>} */
    this._originals = new Map();
    this.lastResult = null;
  }

  hasOriginal(trackId) {
    return this._originals.has(trackId);
  }

  /**
   * Apply STFT spectral ducking to targetTrackId driven by sidechainSourceId
   * (another track id, "__self__", or "__mix__").
   */
  apply(targetTrackId, sidechainSourceId, options = {}) {
    const target = this.engine.tracks.find((t) => t.id === targetTrackId);
    if (!target || !target.buffer) return { ok: false, error: "Target track not found or empty." };

    // Always process from original clean source buffer so repeated tweaks don't compound
    if (!this._originals.has(target.id)) {
      this._originals.set(target.id, target.buffer);
    }
    const srcBuf = this._originals.get(target.id);
    const sr = srcBuf.sampleRate;
    const len = srcBuf.length;
    const nCh = srcBuf.numberOfChannels;
    const targetChannels = [];
    for (let c = 0; c < nCh; c++) targetChannels.push(srcBuf.getChannelData(c));

    let scChannels;
    if (sidechainSourceId === "__self__" || sidechainSourceId === targetTrackId) {
      scChannels = targetChannels;
    } else if (sidechainSourceId === "__mix__") {
      const mixL = new Float32Array(len);
      const mixR = new Float32Array(len);
      let contributors = 0;
      for (const tr of this.engine.tracks) {
        if (tr.id === targetTrackId || !tr.buffer) continue;
        const b = tr.buffer;
        const cL = b.getChannelData(0);
        const cR = b.numberOfChannels > 1 ? b.getChannelData(1) : cL;
        const m = Math.min(len, b.length);
        for (let i = 0; i < m; i++) { mixL[i] += cL[i]; mixR[i] += cR[i]; }
        contributors++;
      }
      if (contributors > 1) {
        const inv = 1 / contributors;
        for (let i = 0; i < len; i++) { mixL[i] *= inv; mixR[i] *= inv; }
      }
      scChannels = contributors > 0 ? [mixL, mixR] : targetChannels;
    } else {
      const scTrack = this.engine.tracks.find((t) => t.id === sidechainSourceId);
      if (!scTrack || !scTrack.buffer) return { ok: false, error: "Sidechain track not found or empty." };
      const b = scTrack.buffer;
      const cL = b.getChannelData(0);
      const cR = b.numberOfChannels > 1 ? b.getChannelData(1) : cL;
      scChannels = [cL, cR];
    }

    const res = spectralDuckingStereo(targetChannels, scChannels, sr, options);
    const nextBuf = this.engine.ctx.createBuffer(nCh, len, sr);
    for (let c = 0; c < nCh; c++) nextBuf.getChannelData(c).set(res.channels[c]);
    target.buffer = nextBuf;
    if (typeof this.engine._notify === "function") this.engine._notify();

    this.lastResult = {
      ok: true,
      targetTrackId,
      sidechainSourceId,
      peakReductionDb: res.peakReductionDb,
      avgReductionDb: res.avgReductionDb,
      binHz: res.binHz,
      fftSize: res.fftSize,
    };
    return this.lastResult;
  }

  revert(targetTrackId) {
    if (!this._originals.has(targetTrackId)) return false;
    const target = this.engine.tracks.find((t) => t.id === targetTrackId);
    if (!target) {
      this._originals.delete(targetTrackId);
      return false;
    }
    target.buffer = this._originals.get(targetTrackId);
    this._originals.delete(targetTrackId);
    if (typeof this.engine._notify === "function") this.engine._notify();
    return true;
  }
}
