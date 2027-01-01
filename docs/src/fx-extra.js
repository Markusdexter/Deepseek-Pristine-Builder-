/**
 * AetherMix Pro — Extra Track & Bus Effects (v1.2)
 *
 *  - StereoDelay: tempo-synced or free-time stereo / ping-pong delay with feedback lowpass filter.
 *  - ConvolutionReverb: algorithmic stereo impulse response generator + ConvolverNode with predelay.
 */

import { dbToGain } from "./effects.js";

const DIVISION_BEATS = {
  "1/1": 4,
  "1/2": 2,
  "1/4": 1,
  "1/4D": 1.5,
  "1/8": 0.5,
  "1/8D": 0.75,
  "1/8T": 1 / 3,
  "1/16": 0.25,
  "1/16D": 0.375
};

/**
 * Convert a tempo (BPM) and musical note division into delay time in seconds.
 * @param {number} bpm
 * @param {string} division
 * @returns {number}
 */
export function divisionToSeconds(bpm, division = "1/8") {
  const safeBpm = Math.max(40, Math.min(240, Number(bpm) || 120));
  const beats = DIVISION_BEATS[division] || 0.5;
  const sec = (60 / safeBpm) * beats;
  return Math.max(0.01, Math.min(2.0, sec));
}

/**
 * Stereo / Ping-Pong Delay with tempo sync, feedback lowpass filtering, and dry/wet mix.
 */
export class StereoDelay {
  /**
   * @param {BaseAudioContext} ctx
   * @param {object} [opts]
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.bypass = Boolean(opts.bypass ?? false);
    this.timeSec = typeof opts.timeSec === "number" ? opts.timeSec : 0.375;
    this.sync = Boolean(opts.sync ?? true);
    this.bpm = typeof opts.bpm === "number" ? opts.bpm : 120;
    this.division = opts.division || "1/8D";
    this.feedback = typeof opts.feedback === "number" ? opts.feedback : 0.38;
    this.filterFreq = typeof opts.filterFreq === "number" ? opts.filterFreq : 4200;
    this.pingPong = Boolean(opts.pingPong ?? true);
    this.mix = typeof opts.mix === "number" ? opts.mix : 0.3;

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();

    this.splitter = ctx.createChannelSplitter(2);
    this.merger = ctx.createChannelMerger(2);

    this.delayL = ctx.createDelay(2.1);
    this.delayR = ctx.createDelay(2.1);
    this.filterL = ctx.createBiquadFilter();
    this.filterR = ctx.createBiquadFilter();
    this.filterL.type = "lowpass";
    this.filterR.type = "lowpass";

    // Input routing gains (for ping-pong, sum stereo into L delay)
    this.inLtoL = ctx.createGain();
    this.inRtoR = ctx.createGain();
    this.inRtoL = ctx.createGain();

    // Feedback matrix (parallel L->L, R->R vs ping-pong L->R, R->L)
    this.fbLL = ctx.createGain();
    this.fbRR = ctx.createGain();
    this.fbLR = ctx.createGain();
    this.fbRL = ctx.createGain();

    // Dry path
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    // Wet path
    this.input.connect(this.splitter);
    this.splitter.connect(this.inLtoL, 0);
    this.splitter.connect(this.inRtoR, 1);
    this.splitter.connect(this.inRtoL, 1);

    this.inLtoL.connect(this.delayL);
    this.inRtoL.connect(this.delayL);
    this.inRtoR.connect(this.delayR);

    this.delayL.connect(this.filterL);
    this.delayR.connect(this.filterR);

    this.filterL.connect(this.fbLL);
    this.filterL.connect(this.fbLR);
    this.filterR.connect(this.fbRR);
    this.filterR.connect(this.fbRL);

    this.fbLL.connect(this.delayL);
    this.fbRL.connect(this.delayL);
    this.fbRR.connect(this.delayR);
    this.fbLR.connect(this.delayR);

    this.filterL.connect(this.merger, 0, 0);
    this.filterR.connect(this.merger, 0, 1);
    this.merger.connect(this.wetGain);
    this.wetGain.connect(this.output);

    this._apply();
  }

  _effectiveTime() {
    return this.sync ? divisionToSeconds(this.bpm, this.division) : Math.max(0.01, Math.min(2.0, this.timeSec));
  }

  _apply() {
    const now = this.ctx.currentTime;
    const t = this._effectiveTime();
    const fb = Math.max(0, Math.min(0.92, this.feedback));
    const freq = Math.max(200, Math.min(18000, this.filterFreq));

    this.delayL.delayTime.setTargetAtTime(t, now, 0.015);
    this.delayR.delayTime.setTargetAtTime(this.pingPong ? t : Math.min(2.0, t * 1.02), now, 0.015);
    this.filterL.frequency.setTargetAtTime(freq, now, 0.015);
    this.filterR.frequency.setTargetAtTime(freq, now, 0.015);

    if (this.pingPong) {
      this.inLtoL.gain.setValueAtTime(0.7, now);
      this.inRtoL.gain.setValueAtTime(0.7, now);
      this.inRtoR.gain.setValueAtTime(0, now);
      this.fbLL.gain.setValueAtTime(0, now);
      this.fbRR.gain.setValueAtTime(0, now);
      this.fbLR.gain.setValueAtTime(fb, now);
      this.fbRL.gain.setValueAtTime(fb, now);
    } else {
      this.inLtoL.gain.setValueAtTime(1, now);
      this.inRtoL.gain.setValueAtTime(0, now);
      this.inRtoR.gain.setValueAtTime(1, now);
      this.fbLL.gain.setValueAtTime(fb, now);
      this.fbRR.gain.setValueAtTime(fb, now);
      this.fbLR.gain.setValueAtTime(0, now);
      this.fbRL.gain.setValueAtTime(0, now);
    }

    const wet = this.bypass ? 0 : Math.max(0, Math.min(1, this.mix));
    this.dryGain.gain.setValueAtTime(this.bypass ? 1 : 1 - wet * 0.5, now);
    this.wetGain.gain.setValueAtTime(wet, now);
  }

  setParams(params = {}) {
    if (typeof params.bypass === "boolean") this.bypass = params.bypass;
    if (typeof params.timeSec === "number") this.timeSec = Math.max(0.01, Math.min(2.0, params.timeSec));
    if (typeof params.sync === "boolean") this.sync = params.sync;
    if (typeof params.bpm === "number") this.bpm = Math.max(40, Math.min(240, params.bpm));
    if (typeof params.division === "string" && DIVISION_BEATS[params.division]) this.division = params.division;
    if (typeof params.feedback === "number") this.feedback = Math.max(0, Math.min(0.92, params.feedback));
    if (typeof params.filterFreq === "number") this.filterFreq = Math.max(200, Math.min(18000, params.filterFreq));
    if (typeof params.pingPong === "boolean") this.pingPong = params.pingPong;
    if (typeof params.mix === "number") this.mix = Math.max(0, Math.min(1, params.mix));
    this._apply();
  }

  getState() {
    return {
      bypass: this.bypass,
      timeSec: this.timeSec,
      sync: this.sync,
      bpm: this.bpm,
      division: this.division,
      feedback: this.feedback,
      filterFreq: this.filterFreq,
      pingPong: this.pingPong,
      mix: this.mix
    };
  }

  setState(state) {
    if (state) this.setParams(state);
  }
}

/**
 * Generate a stereo algorithmic reverb impulse response AudioBuffer.
 * Uses deterministic PRNG so offline renders and live playback match identically.
 * @param {BaseAudioContext} ctx
 * @param {{ size?: number, decay?: number, damping?: number }} [opts]
 * @returns {AudioBuffer}
 */
export function generateImpulseResponse(ctx, { size = 0.65, decay = 2.2, damping = 6500 } = {}) {
  const sr = ctx.sampleRate || 48000;
  const safeDecay = Math.max(0.25, Math.min(8.0, decay));
  const safeSize = Math.max(0.2, Math.min(1.0, size));
  const safeDamp = Math.max(800, Math.min(18000, damping));
  const length = Math.max(Math.floor(sr * 0.25), Math.floor(sr * safeDecay));
  const buffer = ctx.createBuffer(2, length, sr);

  // One-pole lowpass coefficient for high-frequency damping in the tail
  const alpha = Math.min(0.99, (2 * Math.PI * safeDamp) / (2 * Math.PI * safeDamp + sr));

  // Deterministic LCG PRNG for reproducible stereo decorrelation
  let seed = 0x51a7c3d1;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;

    // Early reflections cluster (scaled by room size)
    const earlyCount = 8;
    for (let r = 0; r < earlyCount; r++) {
      const ms = (8 + r * 9.5 + (ch ? 2.3 : 0)) * safeSize;
      const idx = Math.min(length - 1, Math.floor((ms / 1000) * sr));
      const amp = 0.45 * Math.pow(0.76, r) * (r % 2 === 0 ? 1 : -1);
      data[idx] += amp;
    }

    // Diffused late tail with exponential decay (-60 dB at t = decay) and progressive damping
    const decayRate = 6.907755 / safeDecay;
    let rmsSum = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const env = Math.exp(-decayRate * t);
      const fadeIn = Math.min(1, i / (sr * 0.015 * safeSize + 1));
      const noise = rand();
      // Gradually darken tail over time
      const dynamicAlpha = Math.max(0.03, alpha * (1 - 0.55 * (t / safeDecay)));
      lp += dynamicAlpha * (noise - lp);
      const sample = data[i] + lp * env * fadeIn * 0.55;
      data[i] = sample;
      rmsSum += sample * sample;
    }

    // Gentle RMS normalization so different sizes/decays stay at a consistent loudness
    const rms = Math.sqrt(rmsSum / length) || 1;
    const norm = Math.min(2.5, 0.14 / rms);
    for (let i = 0; i < length; i++) data[i] *= norm;
  }

  return buffer;
}

/**
 * Stereo Convolution Reverb with generated IR (size, decay, damping), predelay, and dry/wet mix.
 */
export class ConvolutionReverb {
  /**
   * @param {BaseAudioContext} ctx
   * @param {object} [opts]
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.bypass = Boolean(opts.bypass ?? false);
    this.size = typeof opts.size === "number" ? opts.size : 0.65;
    this.decay = typeof opts.decay === "number" ? opts.decay : 2.2;
    this.predelay = typeof opts.predelay === "number" ? opts.predelay : 0.020; // v1.3 PRISTINE (Rule 5.2: >= 20 ms)
    this.damping = typeof opts.damping === "number" ? opts.damping : 6500;
    this.mix = typeof opts.mix === "number" ? opts.mix : 0.25;

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.predelayNode = ctx.createDelay(0.25);
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = false;

    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    this.input.connect(this.predelayNode);
    this.predelayNode.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.output);

    this._irSignature = "";
    this._rebuildIrIfNeeded();
    this._apply();
    notifyReverbCreated(this); // v1.3 PLATFORM: lets the IR library attach custom/procedural IRs
    if (opts && opts.ir && reverbStateRestorer) reverbStateRestorer(this, opts); // v1.3 PLATFORM (offline inserts)
  }

  _rebuildIrIfNeeded() {
    if (customIrProvider) { // v1.3 PLATFORM
      const custom = customIrProvider(this);
      if (custom) {
        this._irSignature = "custom";
        this.convolver.buffer = custom;
        return;
      }
    }
    const sig = `${this.size.toFixed(2)}:${this.decay.toFixed(2)}:${Math.round(this.damping)}`;
    if (sig === this._irSignature) return;
    this._irSignature = sig;
    this.convolver.buffer = generateImpulseResponse(this.ctx, {
      size: this.size,
      decay: this.decay,
      damping: this.damping
    });
  }

  _apply() {
    const now = this.ctx.currentTime;
    this.predelayNode.delayTime.setTargetAtTime(Math.max(0, Math.min(0.2, this.predelay)), now, 0.01);
    const wet = this.bypass ? 0 : Math.max(0, Math.min(1, this.mix));
    this.dryGain.gain.setValueAtTime(this.bypass ? 1 : 1 - wet * 0.4, now);
    this.wetGain.gain.setValueAtTime(wet, now);
  }

  setParams(params = {}) {
    let irDirty = false;
    if (typeof params.bypass === "boolean") this.bypass = params.bypass;
    if (typeof params.size === "number") {
      const next = Math.max(0.2, Math.min(1.0, params.size));
      if (next !== this.size) { this.size = next; irDirty = true; }
    }
    if (typeof params.decay === "number") {
      const next = Math.max(0.25, Math.min(8.0, params.decay));
      if (next !== this.decay) { this.decay = next; irDirty = true; }
    }
    if (typeof params.damping === "number") {
      const next = Math.max(800, Math.min(18000, params.damping));
      if (next !== this.damping) { this.damping = next; irDirty = true; }
    }
    if (typeof params.predelay === "number") this.predelay = Math.max(0, Math.min(0.2, params.predelay));
    if (typeof params.mix === "number") this.mix = Math.max(0, Math.min(1, params.mix));
    if (irDirty) this._rebuildIrIfNeeded();
    this._apply();
  }

  getState() {
    const state = {
      bypass: this.bypass,
      size: this.size,
      decay: this.decay,
      predelay: this.predelay,
      damping: this.damping,
      mix: this.mix
    };
    if (reverbStateDecorator) reverbStateDecorator(this, state); // v1.3 PLATFORM
    return state;
  }

  setState(state) {
    if (state) this.setParams(state);
    if (state && reverbStateRestorer) reverbStateRestorer(this, state); // v1.3 PLATFORM
  }
}

// v1.3 PLATFORM: optional hooks installed by src/ir-manager.js (custom / procedural impulse responses).
let customIrProvider = null;
let reverbStateDecorator = null;
let reverbStateRestorer = null;
const reverbCreatedListeners = new Set();
export function setReverbIrHooks(hooks = {}) {
  customIrProvider = hooks.provider || null;
  reverbStateDecorator = hooks.decorate || null;
  reverbStateRestorer = hooks.restore || null;
}
export function onReverbCreated(fn) {
  reverbCreatedListeners.add(fn);
  return () => reverbCreatedListeners.delete(fn);
}
function notifyReverbCreated(reverb) {
  for (const fn of reverbCreatedListeners) {
    try { fn(reverb); } catch (err) { console.warn("AetherMix: reverb hook failed", err); }
  }
}
export function rebuildReverbIr(reverb) {
  reverb._irSignature = "";
  reverb._rebuildIrIfNeeded();
}

/**
 * Simple return bus wrapper around an effect (100% wet) with return gain in dB and bypass.
 */
export class AuxReturnBus {
  /**
   * @param {BaseAudioContext} ctx
   * @param {StereoDelay | ConvolutionReverb} effect
   * @param {number} [returnDb=-6]
   */
  constructor(ctx, effect, returnDb = -6) {
    this.ctx = ctx;
    this.effect = effect;
    this.returnDb = returnDb;
    this.bypass = false;

    this.input = ctx.createGain();
    this.returnGain = ctx.createGain();
    this.output = ctx.createGain();

    // Ensure effect is 100% wet on an aux return bus
    this.effect.setParams({ mix: 1.0 });

    this.input.connect(this.effect.input);
    this.effect.output.connect(this.returnGain);
    this.returnGain.connect(this.output);
    this._apply();
  }

  _apply() {
    const now = this.ctx.currentTime;
    const g = this.bypass ? 0 : dbToGain(this.returnDb);
    this.returnGain.gain.setTargetAtTime(g, now, 0.01);
  }

  setReturnDb(db) {
    this.returnDb = Math.max(-48, Math.min(6, db));
    this._apply();
  }

  setBypass(bypass) {
    this.bypass = Boolean(bypass);
    this._apply();
  }

  getState() {
    return {
      returnDb: this.returnDb,
      bypass: this.bypass,
      effect: this.effect.getState()
    };
  }

  setState(state) {
    if (!state) return;
    if (typeof state.returnDb === "number") this.returnDb = state.returnDb;
    if (typeof state.bypass === "boolean") this.bypass = state.bypass;
    if (state.effect) this.effect.setState({ ...state.effect, mix: 1.0 });
    this._apply();
  }
}
