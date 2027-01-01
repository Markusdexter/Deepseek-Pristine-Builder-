import { SubHarmonicEnhancerKernel, SUBSYNTH_DEFAULTS } from "./sub-enhancer-v18.js";
import { StereoFieldKernel, STEREOFIELD_DEFAULTS } from "./stereo-field-v18.js";
import { ChebyshevShaperKernel, CHEBYSHAPER_DEFAULTS, HilbertWidenerKernel, HILBERTWIDE_DEFAULTS } from "./cheby-hilbert-v19.js";
import { Sub80ParallelKernel, SUB80BUS_DEFAULTS } from "../analysis/bark-psychoacoustics.js";
import { HarmonicNotchKernel, HARMNOTCH_DEFAULTS } from "./harmonic-notch-v20.js";
import { StemBusLimiterKernel, STEMBUSLIM_DEFAULTS } from "./stem-bus-limiter-v22.js";
import { MidSideDynImagerKernel, MSDYNIMAGER_DEFAULTS } from "./ms-dyn-imager-v23.js";
import { MultibandLimiterKernel, MBLIMITER_DEFAULTS } from "./multiband-limiter-v25.js";
import { ConsoleBusKernel, CONSOLEBUS_DEFAULTS } from "./console-bus-v18.js";
import { BinauralCrossfeedKernel, CROSSFEED_DEFAULTS } from "./crossfeed-v18.js";
import { RealtimeSpectralProcessorKernel, SPECPROC_DEFAULTS } from "./realtime-stft-v17.js";
import { LinearPhaseFirEqKernel, LINPHASEEQ_DEFAULTS } from "./linear-phase-eq-v17.js";
/**
 * AetherMix Pro v1.3 — Mastering / mixing processor kernels.
 *
 *   ClipperKernel          oversampled soft/hard clipper with adjustable knee
 *   DeEsserKernel          split-band de-esser with band-pass side-chain detector + listen
 *   TransientShaperKernel  differential (fast/slow) envelope transient designer
 *   ExciterKernel          multiband harmonic exciter (tube / tape curves on two high bands)
 *   TapeKernel             tape / tube saturation with hysteresis-like memory, wow & flutter
 *   MidSideKernel          3-band mid/side width, mid/side gains, mono-maker
 *   GlueCompressorKernel   glue bus compressor / upward compressor, side-chain HPF, parallel mix
 *
 * Every kernel exposes:
 *   setParams(patch)  validate + store parameters (numbers are smoothed internally)
 *   getParams()       plain serialisable parameter object
 *   process(channels, n)  in-place processing of 1 or 2 Float32Array channels
 *   reset()           clear all state
 *   latencySamples    constant latency at the base sample rate
 *   meter             { grDb } or processor-specific readings for the UI
 *
 * No allocations happen inside process().
 */

import {
  Biquad,
  DcBlocker,
  EnvelopeFollower,
  FractionalDelay,
  IntegerDelay,
  LR2Crossover,
  LR4Crossover,
  OnePoleSmoother,
  Oversampler,
  algebraicCurve,
  clamp,
  clipTransfer,
  dbToGain,
  flushDenormal,
  gainToDb,
  sanitize,
  tapeCurve,
  tubeCurve
} from "./kernels.js";
import { FdnReverbKernel, FDN_DEFAULTS } from "./fdn-reverb.js";
import { MultibandSidechainKernel, SIDECHAIN_SOURCES } from "./multiband-sidechain.js";
import { TptSvf, LinearPhaseFir, TiltEqKernel } from "./algorithms-v14.js";
import { UpwardExpanderKernel } from "./spectral-delivery-v14.js";
import { WavefolderKernel, WAVEFOLDER_DEFAULTS, ChorusFlangerKernel, CHORUS_DEFAULTS } from "./modulation-wavefolder.js";
import { HaasWidenerKernel, HAAS_DEFAULTS, AllpassPhaseRotatorKernel, PHASEROT_DEFAULTS } from "./spatial-spectral-v15.js";
import { SchroederReverbKernel, MoorerReverbKernel } from "./reverbs-alignment-v15.js";


const MAX_BLOCK = 128;

function num(v, fallback) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function bool(v, fallback) {
  return typeof v === "boolean" ? v : fallback;
}

function pick(v, allowed, fallback) {
  return allowed.includes(v) ? v : fallback;
}

/** Base class: bypass crossfade and channel bookkeeping shared by all kernels. */
class KernelBase {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.bypass = false;
    this.latencySamples = 0;
    this.meter = { grDb: 0 };
    this._bypassMix = new OnePoleSmoother(sampleRate, 8, 0); // 0 = active, 1 = bypassed
    this._dryL = new Float64Array(MAX_BLOCK);
    this._dryR = new Float64Array(MAX_BLOCK);
    this._bypassDelayL = new IntegerDelay(256);
    this._bypassDelayR = new IntegerDelay(256);
  }

  setBypass(b) {
    this.bypass = Boolean(b);
    this._bypassMix.setTarget(this.bypass ? 1 : 0);
  }

  /** Jump the bypass crossfade to its target (used when a processor starts bypassed). */
  snapBypass() {
    this._bypassMix.snap(this.bypass ? 1 : 0);
    this.snapParameters();
  }

  /** Jump all parameter smoothers to their targets (initial state, no ramp-in). */
  snapParameters() {
    for (const key of Object.keys(this)) {
      const v = this[key];
      if (v instanceof OnePoleSmoother && v !== this._bypassMix) v.snap(v.target);
    }
  }

  /**
   * Process with bypass crossfade and latency-aligned dry signal.
   * Subclasses implement processActive(channels, n).
   */
  process(channels, n) {
    const nCh = Math.min(2, channels.length);
    if (nCh === 0) return;
    const len = Math.min(n, MAX_BLOCK, channels[0].length);
    // Sanitise input and keep the dry copy.
    for (let c = 0; c < nCh; c++) {
      const ch = channels[c];
      const dry = c === 0 ? this._dryL : this._dryR;
      const dl = c === 0 ? this._bypassDelayL : this._bypassDelayR;
      for (let i = 0; i < len; i++) {
        const x = sanitize(ch[i]);
        ch[i] = x;
        dry[i] = dl.process(x);
      }
    }
    this.processActive(channels, len, nCh);
    if (this.bypass || !this._bypassMix.settled(1e-5) || this._bypassMix.current > 0) {
      for (let i = 0; i < len; i++) {
        const b = this._bypassMix.next();
        for (let c = 0; c < nCh; c++) {
          const dry = c === 0 ? this._dryL : this._dryR;
          channels[c][i] = channels[c][i] * (1 - b) + dry[i] * b;
        }
      }
    }
  }

  _setLatency(samples) {
    this.latencySamples = samples;
    this._bypassDelayL.setDelay(samples);
    this._bypassDelayR.setDelay(samples);
  }
}

/* ================================================================== *
 * Clipper
 * ================================================================== */

export const CLIPPER_DEFAULTS = Object.freeze({
  bypass: false, mode: "soft", driveDb: 0, ceilingDb: -0.3, knee: 0.5,
  oversample: 4, mix: 1, outputDb: 0
});

export class ClipperKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...CLIPPER_DEFAULTS };
    // One up/down pair per channel and factor (filter histories are per channel).
    this.os = {
      2: [new Oversampler(2, 16), new Oversampler(2, 16)],
      4: [new Oversampler(4, 16), new Oversampler(4, 16)]
    };
    this._up = new Float64Array(MAX_BLOCK * 4);
    this._down = new Float64Array(MAX_BLOCK);
    this._driveArr = new Float64Array(MAX_BLOCK * 4);
    this._ceilArr = new Float64Array(MAX_BLOCK * 4);
    this._drive = new OnePoleSmoother(sampleRate, 15, 1);
    this._ceiling = new OnePoleSmoother(sampleRate, 15, dbToGain(this.p.ceilingDb));
    this._mix = new OnePoleSmoother(sampleRate, 15, 1);
    this._out = new OnePoleSmoother(sampleRate, 15, 1);
    this._clipped = 0;
    this._applyLatency();
  }

  _applyLatency() {
    const os = this.p.oversample === 1 ? null : this.os[this.p.oversample][0];
    this._setLatency(os ? os.latencySamples : 0);
  }

  setParams(patch = {}) {
    const p = this.p;
    const prevOs = p.oversample;
    p.mode = pick(patch.mode, ["soft", "hard"], p.mode);
    p.driveDb = clamp(num(patch.driveDb, p.driveDb), -12, 24);
    p.ceilingDb = clamp(num(patch.ceilingDb, p.ceilingDb), -24, 0);
    p.knee = clamp(num(patch.knee, p.knee), 0, 1);
    const os = num(patch.oversample, p.oversample);
    p.oversample = os === 1 || os === 2 || os === 4 ? os : p.oversample;
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    p.outputDb = clamp(num(patch.outputDb, p.outputDb), -24, 12);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this._drive.setTarget(dbToGain(p.driveDb));
    this._ceiling.setTarget(dbToGain(p.ceilingDb));
    this._mix.setTarget(p.mix);
    this._out.setTarget(dbToGain(p.outputDb));
    if (p.oversample !== prevOs) {
      this._applyLatency();
      this.reset();
    }
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    for (const key of [2, 4]) for (const o of this.os[key]) o.reset();
  }

  processActive(channels, n, nCh) {
    const p = this.p;
    const osPair = p.oversample === 1 ? null : this.os[p.oversample];
    const hard = p.mode === "hard";
    let clippedPeak = 0;
    // Smoothers advance once per (oversampled) instant and are cached so both channels
    // see identical drive / ceiling trajectories.
    const dArr = this._driveArr, cArr = this._ceilArr;
    const L = osPair ? osPair[0].factor : 1;
    for (let i = 0; i < n * L; i++) {
      dArr[i] = this._drive.next();
      cArr[i] = this._ceiling.next();
    }
    for (let c = 0; c < nCh; c++) {
      const ch = channels[c];
      const os = osPair ? osPair[c] : null;
      if (os) {
        os.upsample(ch, n, this._up);
        const m = n * L;
        for (let i = 0; i < m; i++) {
          const x = this._up[i] * dArr[i];
          const y = clipTransfer(x, cArr[i], p.knee, hard);
          const red = Math.abs(x) - Math.abs(y);
          if (red > clippedPeak) clippedPeak = red;
          this._up[i] = y;
        }
        os.downsample(this._up, n, this._down);
        // Clamp post-decimation Gibbs overshoot to the ceiling so the wet signal strictly obeys ceilingDb.
        for (let i = 0; i < n; i++) {
          const cLim = cArr[i * L];
          const v = this._down[i];
          ch[i] = v > cLim ? cLim : v < -cLim ? -cLim : v;
        }
      } else {
        for (let i = 0; i < n; i++) {
          const x = ch[i] * dArr[i];
          const y = clipTransfer(x, cArr[i], p.knee, hard);
          const red = Math.abs(x) - Math.abs(y);
          if (red > clippedPeak) clippedPeak = red;
          ch[i] = y;
        }
      }
    }
    // Mix / output (dry path is latency-aligned with the oversampled wet path).
    const dryL = this._dryL, dryR = this._dryR;
    for (let i = 0; i < n; i++) {
      const mix = this._mix.next();
      const out = this._out.next();
      for (let c = 0; c < nCh; c++) {
        const dry = c === 0 ? dryL[i] : dryR[i];
        channels[c][i] = (dry * (1 - mix) + channels[c][i] * mix) * out;
      }
    }
    this._clipped = clippedPeak;
    this.meter.grDb = clippedPeak > 0 ? -20 * Math.log10(1 + clippedPeak) : 0;
  }
}

/* ================================================================== *
 * De-esser
 * ================================================================== */

export const DEESSER_DEFAULTS = Object.freeze({
  bypass: false, frequency: 6500, bandwidth: 1.2, thresholdDb: -30, ratio: 4,
  rangeDb: 12, attackMs: 0.5, releaseMs: 60, mode: "split", listen: false, mix: 1
});

export class DeEsserKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...DEESSER_DEFAULTS };
    this.det = [new Biquad(sampleRate), new Biquad(sampleRate)];
    this.split = [new LR2Crossover(sampleRate, this.p.frequency), new LR2Crossover(sampleRate, this.p.frequency)];
    this.env = new EnvelopeFollower(sampleRate, this.p.attackMs, this.p.releaseMs);
    this._thr = new OnePoleSmoother(sampleRate, 10, this.p.thresholdDb);
    this._mix = new OnePoleSmoother(sampleRate, 10, 1);
    this._gain = 1;
    this._setFilters();
  }

  _setFilters() {
    const p = this.p;
    for (let c = 0; c < 2; c++) {
      this.det[c].set("bandpass", p.frequency, p.bandwidth);
      this.split[c].setFrequency(p.frequency * 0.7);
    }
  }

  setParams(patch = {}) {
    const p = this.p;
    const pf = p.frequency, pb = p.bandwidth;
    p.frequency = clamp(num(patch.frequency, p.frequency), 2000, 16000);
    p.bandwidth = clamp(num(patch.bandwidth, p.bandwidth), 0.3, 4);
    p.thresholdDb = clamp(num(patch.thresholdDb, p.thresholdDb), -60, 0);
    p.ratio = clamp(num(patch.ratio, p.ratio), 1, 20);
    p.rangeDb = clamp(num(patch.rangeDb, p.rangeDb), 0, 24);
    p.attackMs = clamp(num(patch.attackMs, p.attackMs), 0.05, 50);
    p.releaseMs = clamp(num(patch.releaseMs, p.releaseMs), 5, 500);
    p.mode = pick(patch.mode, ["split", "wideband"], p.mode);
    p.listen = bool(patch.listen, p.listen);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.frequency !== pf || p.bandwidth !== pb) this._setFilters();
    this.env.setTimes(p.attackMs, p.releaseMs);
    this._thr.setTarget(p.thresholdDb);
    this._mix.setTarget(p.mix);
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    for (let c = 0; c < 2; c++) { this.det[c].reset(); this.split[c].reset(); }
    this.env.reset();
    this._gain = 1;
  }

  /** Static gain computer: returns gain reduction in dB (>= 0) for a detector level in dB. */
  static gainReductionDb(levelDb, thresholdDb, ratio, rangeDb) {
    const over = levelDb - thresholdDb;
    if (over <= 0) return 0;
    return Math.min(rangeDb, over * (1 - 1 / ratio));
  }

  processActive(channels, n, nCh) {
    const p = this.p;
    let maxGr = 0;
    const split = p.mode === "split";
    for (let i = 0; i < n; i++) {
      // Side-chain band-pass detector, stereo-linked (max of channels).
      let det = 0;
      for (let c = 0; c < nCh; c++) {
        const d = this.det[c].process(channels[c][i]);
        this._listenTmp = d;
        if (c === 0) this._lisL = d; else this._lisR = d;
        const a = Math.abs(d);
        if (a > det) det = a;
      }
      const env = this.env.process(det);
      const thr = this._thr.next();
      const gr = DeEsserKernel.gainReductionDb(gainToDb(env), thr, p.ratio, p.rangeDb);
      if (gr > maxGr) maxGr = gr;
      const g = dbToGain(-gr);
      const mix = this._mix.next();
      for (let c = 0; c < nCh; c++) {
        const x = channels[c][i];
        let y;
        if (split) {
          const lo = this.split[c].low(x);
          const hi = this.split[c].high(x);
          // LR2: low - high == input (all-pass), so g = 1 is transparent.
          y = lo - hi * g;
        } else {
          y = x * g;
        }
        if (p.listen) y = c === 0 ? this._lisL : (nCh > 1 ? this._lisR : this._lisL);
        else y = x * (1 - mix) + y * mix;
        channels[c][i] = y;
      }
    }
    this.meter.grDb = -maxGr;
  }
}

/* ================================================================== *
 * Transient shaper
 * ================================================================== */

export const TRANSIENT_DEFAULTS = Object.freeze({
  bypass: false, attack: 0, sustain: 0, speed: "fast", outputDb: 0, mix: 1
});

export class TransientShaperKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...TRANSIENT_DEFAULTS };
    this.fast = new EnvelopeFollower(sampleRate, 0.1, 25);
    this.slow = new EnvelopeFollower(sampleRate, 15, 250);
    this.susFast = new EnvelopeFollower(sampleRate, 5, 60);
    this.susSlow = new EnvelopeFollower(sampleRate, 40, 600);
    this._gainSmooth = 1;
    this._atk = new OnePoleSmoother(sampleRate, 20, 0);
    this._sus = new OnePoleSmoother(sampleRate, 20, 0);
    this._out = new OnePoleSmoother(sampleRate, 15, 1);
    this._mix = new OnePoleSmoother(sampleRate, 15, 1);
  }

  setParams(patch = {}) {
    const p = this.p;
    p.attack = clamp(num(patch.attack, p.attack), -1, 1);
    p.sustain = clamp(num(patch.sustain, p.sustain), -1, 1);
    p.speed = pick(patch.speed, ["fast", "slow"], p.speed);
    p.outputDb = clamp(num(patch.outputDb, p.outputDb), -24, 12);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.speed === "slow") {
      this.fast.setTimes(1, 60);
      this.slow.setTimes(30, 400);
    } else {
      this.fast.setTimes(0.1, 25);
      this.slow.setTimes(15, 250);
    }
    this._atk.setTarget(p.attack);
    this._sus.setTarget(p.sustain);
    this._out.setTarget(dbToGain(p.outputDb));
    this._mix.setTarget(p.mix);
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    this.fast.reset(); this.slow.reset(); this.susFast.reset(); this.susSlow.reset();
    this._gainSmooth = 1;
  }

  processActive(channels, n, nCh) {
    let maxChange = 0;
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let c = 0; c < nCh; c++) {
        const a = Math.abs(channels[c][i]);
        if (a > peak) peak = a;
      }
      const ef = this.fast.process(peak);
      const es = this.slow.process(peak);
      const sf = this.susFast.process(peak);
      const ss = this.susSlow.process(peak);
      // Normalised differential envelopes in roughly -1..1.
      const attackDiff = (ef - es) / (ef + es + 1e-6);
      const sustainDiff = (ss - sf) / (ss + sf + 1e-6);
      const atk = this._atk.next();
      const sus = this._sus.next();
      // Up to +/- 15 dB on attacks, +/- 12 dB on sustain.
      const gainDb = atk * attackDiff * 15 * (attackDiff > 0 ? 1 : 0.5) + sus * sustainDiff * 12;
      const target = dbToGain(clamp(gainDb, -24, 18));
      this._gainSmooth = flushDenormal(target + (this._gainSmooth - target) * 0.6);
      const g = this._gainSmooth * this._out.next();
      const mix = this._mix.next();
      const change = Math.abs(gainToDb(this._gainSmooth));
      if (change > maxChange) maxChange = change;
      for (let c = 0; c < nCh; c++) {
        const x = channels[c][i];
        channels[c][i] = x * (1 - mix) + x * g * mix;
      }
    }
    this.meter.grDb = maxChange;
  }
}

/* ================================================================== *
 * Harmonic exciter
 * ================================================================== */

export const EXCITER_DEFAULTS = Object.freeze({
  bypass: false, frequency: 3000, splitRatio: 2.6, drive: 0.4, amount: 0.5,
  curve: "tube", tone: 0, mix: 1
});

export class ExciterKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...EXCITER_DEFAULTS };
    const f1 = this.p.frequency;
    const f2 = Math.min(sampleRate * 0.45, f1 * this.p.splitRatio);
    this.xo1 = [new LR4Crossover(sampleRate, f1), new LR4Crossover(sampleRate, f1)];
    this.xo2 = [new LR4Crossover(sampleRate, f2), new LR4Crossover(sampleRate, f2)];
    this.dc = [new DcBlocker(sampleRate, 20), new DcBlocker(sampleRate, 20)];
    this.toneShelf = [new Biquad(sampleRate), new Biquad(sampleRate)];
    this._drive = new OnePoleSmoother(sampleRate, 20, this.p.drive);
    this._amount = new OnePoleSmoother(sampleRate, 20, this.p.amount);
    this._mix = new OnePoleSmoother(sampleRate, 15, 1);
    this._setTone();
  }

  _setTone() {
    for (let c = 0; c < 2; c++) this.toneShelf[c].set("highshelf", 9000, 0.707, this.p.tone);
  }

  _setCrossovers() {
    const f1 = this.p.frequency;
    const f2 = Math.min(this.sampleRate * 0.45, f1 * this.p.splitRatio);
    for (let c = 0; c < 2; c++) {
      this.xo1[c].setFrequency(f1);
      this.xo2[c].setFrequency(f2);
    }
  }

  setParams(patch = {}) {
    const p = this.p;
    const pf = p.frequency, pr = p.splitRatio, pt = p.tone;
    p.frequency = clamp(num(patch.frequency, p.frequency), 800, 12000);
    p.splitRatio = clamp(num(patch.splitRatio, p.splitRatio), 1.5, 6);
    p.drive = clamp(num(patch.drive, p.drive), 0, 1);
    p.amount = clamp(num(patch.amount, p.amount), 0, 1);
    p.curve = pick(patch.curve, ["tube", "tape", "bright"], p.curve);
    p.tone = clamp(num(patch.tone, p.tone), -12, 12);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.frequency !== pf || p.splitRatio !== pr) this._setCrossovers();
    if (p.tone !== pt) this._setTone();
    this._drive.setTarget(p.drive);
    this._amount.setTarget(p.amount);
    this._mix.setTarget(p.mix);
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    for (let c = 0; c < 2; c++) {
      this.xo1[c].reset(); this.xo2[c].reset(); this.dc[c].reset(); this.toneShelf[c].reset();
    }
  }

  _shape(x, drive) {
    switch (this.p.curve) {
      case "tape": return tapeCurve(x, drive);
      case "bright": return algebraicCurve(x, drive * 1.5);
      default: return tubeCurve(x, drive, 0.25);
    }
  }

  processActive(channels, n, nCh) {
    for (let i = 0; i < n; i++) {
      const drive = this._drive.next();
      const amount = this._amount.next();
      const mix = this._mix.next();
      for (let c = 0; c < nCh; c++) {
        const x = channels[c][i];
        const low = this.xo1[c].low(x);
        const high = this.xo1[c].high(x);
        const presence = this.xo2[c].low(high);
        const air = this.xo2[c].high(high);
        // Generate harmonics per high band; keep only the added harmonics (shaped - original)
        // so the exciter adds "air" without simply distorting the fundamental content.
        const hp = this._shape(presence * (1 + drive * 2), drive) - presence;
        const ha = this._shape(air * (1 + drive * 3), Math.min(1, drive * 1.3)) - air;
        let harm = this.dc[c].process(hp * 0.8 + ha * 1.2) * amount * 0.6;
        harm = this.toneShelf[c].process(harm);
        const wet = low + high + harm;
        channels[c][i] = x * (1 - mix) + wet * mix;
      }
    }
  }
}

/* ================================================================== *
 * Tape / tube saturation
 * ================================================================== */

export const TAPE_DEFAULTS = Object.freeze({
  bypass: false, mode: "tape", drive: 0.3, bias: 0.1, hysteresis: 0.35, warmth: 0.3,
  wow: 0, flutter: 0, wowRate: 0.6, toneHz: 16000, mix: 1, outputDb: 0
});

export class TapeKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...TAPE_DEFAULTS };
    this.memory = [0, 0];
    this.dc = [new DcBlocker(sampleRate, 10), new DcBlocker(sampleRate, 10)];
    this.tone = [new Biquad(sampleRate), new Biquad(sampleRate)];
    this.headBump = [new Biquad(sampleRate), new Biquad(sampleRate)];
    this.delays = [
      new FractionalDelay(Math.ceil(sampleRate * 0.02)),
      new FractionalDelay(Math.ceil(sampleRate * 0.02))
    ];
    this.baseDelay = Math.round(sampleRate * 0.004);
    this._setLatency(this.baseDelay);
    this.phaseWow = 0;
    this.phaseFlutter = 0;
    this.flutterNoise = [0, 0];
    this.rng = 22222;
    this._drive = new OnePoleSmoother(sampleRate, 20, this.p.drive);
    this._mix = new OnePoleSmoother(sampleRate, 15, 1);
    this._out = new OnePoleSmoother(sampleRate, 15, 1);
    this._mod = new OnePoleSmoother(sampleRate, 50, 0);
    this._setTone();
    // Memory coefficient: ~1.5 kHz lag for the hysteresis-like state.
    this.memCoeff = Math.exp((-2 * Math.PI * 1500) / sampleRate);
  }

  _setTone() {
    for (let c = 0; c < 2; c++) {
      this.tone[c].set("lowpass", this.p.toneHz, 0.707);
      this.headBump[c].set("peaking", 70, 0.9, this.p.warmth * 4);
    }
  }

  setParams(patch = {}) {
    const p = this.p;
    const pt = p.toneHz, pw = p.warmth;
    p.mode = pick(patch.mode, ["tape", "tube"], p.mode);
    p.drive = clamp(num(patch.drive, p.drive), 0, 1);
    p.bias = clamp(num(patch.bias, p.bias), -0.5, 0.5);
    p.hysteresis = clamp(num(patch.hysteresis, p.hysteresis), 0, 1);
    p.warmth = clamp(num(patch.warmth, p.warmth), 0, 1);
    p.wow = clamp(num(patch.wow, p.wow), 0, 1);
    p.flutter = clamp(num(patch.flutter, p.flutter), 0, 1);
    p.wowRate = clamp(num(patch.wowRate, p.wowRate), 0.1, 3);
    p.toneHz = clamp(num(patch.toneHz, p.toneHz), 2000, 20000);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    p.outputDb = clamp(num(patch.outputDb, p.outputDb), -24, 12);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.toneHz !== pt || p.warmth !== pw) this._setTone();
    this._drive.setTarget(p.drive);
    this._mix.setTarget(p.mix);
    this._out.setTarget(dbToGain(p.outputDb));
    this._mod.setTarget(p.wow > 0 || p.flutter > 0 ? 1 : 0);
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    this.memory[0] = 0; this.memory[1] = 0;
    for (let c = 0; c < 2; c++) {
      this.dc[c].reset(); this.tone[c].reset(); this.headBump[c].reset(); this.delays[c].reset();
    }
  }

  _rand() {
    // xorshift32 -> -1..1
    let x = this.rng;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x | 0;
    return ((x >>> 0) / 2147483648) - 1;
  }

  processActive(channels, n, nCh) {
    const p = this.p;
    const sr = this.sampleRate;
    const wowInc = (2 * Math.PI * p.wowRate) / sr;
    const flutterInc = (2 * Math.PI * 9.5) / sr;
    const wowDepth = p.wow * sr * 0.0012;     // up to 1.2 ms
    const flutterDepth = p.flutter * sr * 0.00018; // up to 0.18 ms
    for (let i = 0; i < n; i++) {
      this.phaseWow += wowInc;
      if (this.phaseWow > 2 * Math.PI) this.phaseWow -= 2 * Math.PI;
      this.phaseFlutter += flutterInc;
      if (this.phaseFlutter > 2 * Math.PI) this.phaseFlutter -= 2 * Math.PI;
      this.flutterNoise[0] = flushDenormal(this.flutterNoise[0] * 0.995 + this._rand() * 0.05);
      const modDepth = this._mod.next();
      const mod = modDepth * (
        Math.sin(this.phaseWow) * wowDepth +
        (Math.sin(this.phaseFlutter) * 0.7 + this.flutterNoise[0] * 3) * flutterDepth
      );
      const drive = this._drive.next();
      const mix = this._mix.next();
      const out = this._out.next();
      for (let c = 0; c < nCh; c++) {
        let x = channels[c][i];
        // Wow / flutter: modulated fractional delay around the base delay (always engaged so
        // the latency stays constant; depth 0 means a fixed delay).
        x = this.delays[c].process(x, this.baseDelay + mod);
        // Hysteresis-like memory: the nonlinearity sees input plus a term proportional to the
        // difference between the input and a lagged copy, which makes the curve depend on the
        // direction of travel (a simple rate-dependent loop).
        const m = this.memory[c] + (1 - this.memCoeff) * (x - this.memory[c]);
        this.memory[c] = flushDenormal(m);
        const hyst = p.hysteresis * 0.8 * (x - m);
        const xin = x + hyst;
        let y;
        if (p.mode === "tube") {
          y = tubeCurve(xin * (1 + drive), drive, p.bias + 0.1);
        } else {
          // Tape: gentle compression with slight asymmetry from bias.
          const k = 1 + drive * 6;
          const b = p.bias * 0.6;
          y = (Math.tanh(k * (xin + b)) - Math.tanh(k * b)) / (Math.tanh(k) * (1 + drive * 0.0));
          y /= 1 + drive * 0.0;
        }
        y = this.dc[c].process(y);
        y = this.tone[c].process(y);
        if (p.mode === "tape") y = this.headBump[c].process(y);
        // Dry path is delayed by the base delay so the mix stays phase aligned.
        const dry = c === 0 ? this._dryL[i] : this._dryR[i];
        channels[c][i] = (dry * (1 - mix) + y * mix) * out;
      }
    }
  }
}

/* ================================================================== *
 * Mid/side utility with per-band width
 * ================================================================== */

export const MIDSIDE_DEFAULTS = Object.freeze({
  bypass: false, midGainDb: 0, sideGainDb: 0, widthLow: 1, widthMid: 1, widthHigh: 1,
  lowX: 200, highX: 3000, monoBelowHz: 0, swap: false, monitor: "stereo"
});

export class MidSideKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...MIDSIDE_DEFAULTS };
    this.mX1 = [new LR4Crossover(sampleRate, this.p.lowX), new LR4Crossover(sampleRate, this.p.highX)];
    this.sX1 = [new LR4Crossover(sampleRate, this.p.lowX), new LR4Crossover(sampleRate, this.p.highX)];
    this.monoLp = [new LR4Crossover(sampleRate, 120), new LR4Crossover(sampleRate, 120)];
    this._wLow = new OnePoleSmoother(sampleRate, 20, 1);
    this._wMid = new OnePoleSmoother(sampleRate, 20, 1);
    this._wHigh = new OnePoleSmoother(sampleRate, 20, 1);
    this._mid = new OnePoleSmoother(sampleRate, 20, 1);
    this._side = new OnePoleSmoother(sampleRate, 20, 1);
  }

  setParams(patch = {}) {
    const p = this.p;
    const pl = p.lowX, ph = p.highX, pm = p.monoBelowHz;
    p.midGainDb = clamp(num(patch.midGainDb, p.midGainDb), -24, 12);
    p.sideGainDb = clamp(num(patch.sideGainDb, p.sideGainDb), -24, 12);
    p.widthLow = clamp(num(patch.widthLow, p.widthLow), 0, 2);
    p.widthMid = clamp(num(patch.widthMid, p.widthMid), 0, 2);
    p.widthHigh = clamp(num(patch.widthHigh, p.widthHigh), 0, 2);
    p.lowX = clamp(num(patch.lowX, p.lowX), 40, 1000);
    p.highX = clamp(num(patch.highX, p.highX), 500, 12000);
    if (p.highX < p.lowX * 1.5) p.highX = Math.min(12000, p.lowX * 1.5);
    p.monoBelowHz = clamp(num(patch.monoBelowHz, p.monoBelowHz), 0, 500);
    p.swap = bool(patch.swap, p.swap);
    p.monitor = pick(patch.monitor, ["stereo", "mid", "side"], p.monitor);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.lowX !== pl || p.highX !== ph) {
      for (let k = 0; k < 2; k++) {
        this.mX1[k].setFrequency(k === 0 ? p.lowX : p.highX);
        this.sX1[k].setFrequency(k === 0 ? p.lowX : p.highX);
      }
    }
    if (p.monoBelowHz !== pm && p.monoBelowHz > 0) {
      this.monoLp[0].setFrequency(p.monoBelowHz);
      this.monoLp[1].setFrequency(p.monoBelowHz);
    }
    this._wLow.setTarget(p.widthLow);
    this._wMid.setTarget(p.widthMid);
    this._wHigh.setTarget(p.widthHigh);
    this._mid.setTarget(dbToGain(p.midGainDb));
    this._side.setTarget(dbToGain(p.sideGainDb));
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    for (let k = 0; k < 2; k++) {
      this.mX1[k].reset(); this.sX1[k].reset(); this.monoLp[k].reset();
    }
  }

  processActive(channels, n, nCh) {
    if (nCh < 2) return; // mono input: nothing to do
    const p = this.p;
    const L = channels[0], R = channels[1];
    for (let i = 0; i < n; i++) {
      let l = L[i], r = R[i];
      if (p.swap) { const t = l; l = r; r = t; }
      let m = (l + r) * 0.5;
      let s = (l - r) * 0.5;

      // Mid bands (kept for phase-consistent recombination)
      const mLow = this.mX1[0].low(m);
      const mRest = this.mX1[0].high(m);
      const mMid = this.mX1[1].low(mRest);
      const mHigh = this.mX1[1].high(mRest);
      m = mLow + mMid + mHigh;

      // Side bands with independent widths
      const sLow = this.sX1[0].low(s);
      const sRest = this.sX1[0].high(s);
      const sMid = this.sX1[1].low(sRest);
      const sHigh = this.sX1[1].high(sRest);
      s = sLow * this._wLow.next() + sMid * this._wMid.next() + sHigh * this._wHigh.next();

      if (p.monoBelowHz > 0) {
        // Mono maker: remove side content below the chosen frequency (LR4 high-pass on side).
        this.monoLp[0].low(s);
        s = this.monoLp[0].high(s);
      }

      m *= this._mid.next();
      s *= this._side.next();

      if (p.monitor === "mid") { L[i] = m; R[i] = m; }
      else if (p.monitor === "side") { L[i] = s; R[i] = -s; }
      else { L[i] = m + s; R[i] = m - s; }
    }
  }
}

/* ================================================================== *
 * Glue / upward compressor
 * ================================================================== */

export const GLUE_DEFAULTS = Object.freeze({
  bypass: false, mode: "glue", thresholdDb: -18, ratio: 2, rangeDb: 12, attackMs: 10,
  releaseMs: 200, kneeDb: 6, scHpfHz: 90, makeupDb: 0, mix: 1, detector: "rms"
});

export class GlueCompressorKernel extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...GLUE_DEFAULTS };
    this.scHpf = [new Biquad(sampleRate), new Biquad(sampleRate)];
    this.env = new EnvelopeFollower(sampleRate, this.p.attackMs, this.p.releaseMs);
    this.rmsState = 0;
    this.rmsCoeff = Math.exp(-1 / (0.01 * sampleRate));
    this._thr = new OnePoleSmoother(sampleRate, 15, this.p.thresholdDb);
    this._makeup = new OnePoleSmoother(sampleRate, 15, 1);
    this._mix = new OnePoleSmoother(sampleRate, 15, 1);
    this._setHpf();
  }

  _setHpf() {
    for (let c = 0; c < 2; c++) {
      if (this.p.scHpfHz <= 20) this.scHpf[c].set("peaking", 1000, 1, 0); // neutral
      else this.scHpf[c].set("highpass", this.p.scHpfHz, 0.707);
    }
  }

  setParams(patch = {}) {
    const p = this.p;
    const ph = p.scHpfHz;
    p.mode = pick(patch.mode, ["glue", "upward"], p.mode);
    p.thresholdDb = clamp(num(patch.thresholdDb, p.thresholdDb), -60, 0);
    p.ratio = clamp(num(patch.ratio, p.ratio), 1, 20);
    p.rangeDb = clamp(num(patch.rangeDb, p.rangeDb), 0, 24);
    p.attackMs = clamp(num(patch.attackMs, p.attackMs), 0.1, 300);
    p.releaseMs = clamp(num(patch.releaseMs, p.releaseMs), 10, 2000);
    p.kneeDb = clamp(num(patch.kneeDb, p.kneeDb), 0, 24);
    p.scHpfHz = clamp(num(patch.scHpfHz, p.scHpfHz), 20, 500);
    p.makeupDb = clamp(num(patch.makeupDb, p.makeupDb), -12, 24);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    p.detector = pick(patch.detector, ["rms", "peak"], p.detector);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    if (p.scHpfHz !== ph) this._setHpf();
    this.env.setTimes(p.attackMs, p.releaseMs);
    this._thr.setTarget(p.thresholdDb);
    this._makeup.setTarget(dbToGain(p.makeupDb));
    this._mix.setTarget(p.mix);
  }

  getParams() {
    return { ...this.p, bypass: this.bypass };
  }

  reset() {
    this.scHpf[0].reset(); this.scHpf[1].reset();
    this.env.reset();
    this.rmsState = 0;
  }

  /**
   * Soft-knee gain computer.
   * Downward (glue): output change = -(over) * (1 - 1/ratio) above threshold.
   * Upward: below threshold, gain increases by (under) * (1 - 1/ratio), limited by range.
   * Returns gain change in dB (negative = reduction, positive = upward boost).
   */
  static computeGainDb(levelDb, thresholdDb, ratio, kneeDb, mode, rangeDb) {
    const slope = 1 - 1 / ratio;
    const x = levelDb - thresholdDb;
    if (mode === "upward") {
      // Only act on signals above the noise floor (-80 dB) so silence is not lifted.
      if (levelDb < -80) return 0;
      let under;
      if (kneeDb > 0 && x > -kneeDb / 2 && x < kneeDb / 2) {
        const t = kneeDb / 2 - x;
        under = (t * t) / (2 * kneeDb);
      } else if (x <= 0) {
        under = -x;
      } else {
        under = 0;
      }
      return Math.min(rangeDb, under * slope);
    }
    let over;
    if (kneeDb > 0 && Math.abs(x) <= kneeDb / 2) {
      const t = x + kneeDb / 2;
      over = (t * t) / (2 * kneeDb);
    } else if (x > 0) {
      over = x;
    } else {
      over = 0;
    }
    return -Math.min(rangeDb > 0 ? rangeDb : 60, over * slope);
  }

  processActive(channels, n, nCh) {
    const p = this.p;
    let maxGr = 0;
    for (let i = 0; i < n; i++) {
      // Side-chain: HPF then stereo-linked detector.
      let sc = 0;
      let sq = 0;
      for (let c = 0; c < nCh; c++) {
        const d = this.scHpf[c].process(channels[c][i]);
        if (p.detector === "peak") {
          const a = Math.abs(d);
          if (a > sc) sc = a;
        } else {
          sq += d * d;
        }
      }
      if (p.detector === "rms") {
        this.rmsState = flushDenormal(sq / nCh + (this.rmsState - sq / nCh) * this.rmsCoeff);
        sc = Math.sqrt(this.rmsState);
      }
      const env = this.env.process(sc);
      const thr = this._thr.next();
      const gdb = GlueCompressorKernel.computeGainDb(gainToDb(env), thr, p.ratio, p.kneeDb, p.mode, p.rangeDb);
      if (Math.abs(gdb) > Math.abs(maxGr)) maxGr = gdb;
      const g = dbToGain(gdb) * this._makeup.next();
      const mix = this._mix.next();
      for (let c = 0; c < nCh; c++) {
        const x = channels[c][i];
        // Parallel compression: dry/wet blend after makeup.
        channels[c][i] = x * (1 - mix) + x * g * mix;
      }
    }
    this.meter.grDb = maxGr;
  }
}


/* ================================================================== *
 * v1.5 Wired Kernels: FDN Reverb, Multiband Sidechain, TPT SVF /
 * Linear-Phase FIR, Tilt EQ, Upward Expander
 * ================================================================== */

export const FDN_REVERB_DEFAULTS = Object.freeze({
  bypass: false, predelayMs: 24, decaySec: 0.4, dampingHz: 6500,
  diffusion: 70, size: 1.0, wet: 0.35, dry: 1.0
});

export class FdnReverbProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...FDN_REVERB_DEFAULTS };
    this.core = new FdnReverbKernel(sampleRate);
    this.core.setParams({ ...this.p, bypass: false });
    this.core.snapSmoothing();
  }
  setParams(patch = {}) {
    const p = this.p;
    p.predelayMs = clamp(num(patch.predelayMs, p.predelayMs), 0, 200);
    p.decaySec = clamp(num(patch.decaySec, p.decaySec), 0.2, 12.0);
    p.dampingHz = clamp(num(patch.dampingHz, p.dampingHz), 800, 18000);
    p.diffusion = clamp(num(patch.diffusion, p.diffusion), 0, 100);
    p.size = clamp(num(patch.size, p.size), 0.5, 2.0);
    p.wet = clamp(num(patch.wet, p.wet), 0, 1.5);
    p.dry = clamp(num(patch.dry, p.dry), 0, 1.5);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) {
    this.core.process(channels, n);
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0; i < n; i++) {
        if (Math.abs(ch[i]) < 1e-10) ch[i] = 0;
      }
    }
    this.meter.grDb = 0;
  }
}

export const MBSIDECHAIN_DEFAULTS = Object.freeze({
  bypass: false, lowCrossoverHz: 150, highCrossoverHz: 3000,
  sidechainSource: SIDECHAIN_SOURCES.BAND, mode: "downward",
  lowThreshDb: -16, midThreshDb: -18, highThreshDb: -20,
  ratio: 2.5, kneeDb: 6, attackMs: 10, releaseMs: 100, scHpfHz: 0, makeupDb: 0,
  mix: 1.0, phaseComp: true
});

export class MultibandSidechainProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...MBSIDECHAIN_DEFAULTS };
    this.core = new MultibandSidechainKernel(sampleRate);
    this._sync();
  }
  _sync() {
    const p = this.p;
    const base = {
      ratio: p.ratio, kneeDb: p.kneeDb, attackMs: p.attackMs, releaseMs: p.releaseMs,
      sidechainSource: p.sidechainSource, sidechainHpfHz: p.scHpfHz,
      mode: p.mode, makeupDb: p.makeupDb
    };
    this.core.setParams({
      bypass: false,
      lowCrossoverHz: p.lowCrossoverHz,
      highCrossoverHz: p.highCrossoverHz,
      mix: p.mix,
      phaseComp: p.phaseComp,
      bands: [
        { ...base, thresholdDb: p.lowThreshDb },
        { ...base, thresholdDb: p.midThreshDb },
        { ...base, thresholdDb: p.highThreshDb },
      ]
    });
  }
  setParams(patch = {}) {
    const p = this.p;
    p.lowCrossoverHz = clamp(num(patch.lowCrossoverHz, p.lowCrossoverHz), 50, 800);
    p.highCrossoverHz = clamp(num(patch.highCrossoverHz, p.highCrossoverHz), Math.max(p.lowCrossoverHz * 1.5, 600), 10000);
    p.sidechainSource = pick(patch.sidechainSource, [SIDECHAIN_SOURCES.BAND, SIDECHAIN_SOURCES.WIDE, SIDECHAIN_SOURCES.EXT], p.sidechainSource);
    p.mode = pick(patch.mode, ["downward", "upward"], p.mode);
    p.lowThreshDb = clamp(num(patch.lowThreshDb, p.lowThreshDb), -48, 0);
    p.midThreshDb = clamp(num(patch.midThreshDb, p.midThreshDb), -48, 0);
    p.highThreshDb = clamp(num(patch.highThreshDb, p.highThreshDb), -48, 0);
    p.ratio = clamp(num(patch.ratio, p.ratio), 1, 16);
    p.kneeDb = clamp(num(patch.kneeDb, p.kneeDb), 0, 18);
    p.attackMs = clamp(num(patch.attackMs, p.attackMs), 0.5, 100);
    p.releaseMs = clamp(num(patch.releaseMs, p.releaseMs), 10, 1000);
    p.scHpfHz = clamp(num(patch.scHpfHz, p.scHpfHz), 0, 400);
    p.makeupDb = clamp(num(patch.makeupDb, p.makeupDb), -12, 12);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.phaseComp === "boolean") p.phaseComp = patch.phaseComp;
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this._sync();
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) {
    this.core.process(channels, n);
    const grs = this.core.getBandGainReductionDb();
    let maxAbs = 0, worst = 0;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(grs[i]) > maxAbs) { maxAbs = Math.abs(grs[i]); worst = grs[i]; }
    }
    this.meter.grDb = worst;
  }
}

export const TPTSVF_DEFAULTS = Object.freeze({
  bypass: false, mode: "lp", cutoffHz: 2000, q: 0.707, mix: 1.0
});

export class TptSvfProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...TPTSVF_DEFAULTS };
    this.svfL = new TptSvf(sampleRate);
    this.svfR = new TptSvf(sampleRate);
    this.firL = null;
    this.firR = null;
    this._lastFirKey = "";
    this._mix = new OnePoleSmoother(sampleRate, 10, 1.0);
    this._sync();
  }
  _sync() {
    const p = this.p;
    const isLin = p.mode === "linphase_lp" || p.mode === "linphase_hp";
    if (isLin) {
      const key = p.mode + ":" + Math.round(p.cutoffHz);
      if (key !== this._lastFirKey) {
        this._lastFirKey = key;
        const type = p.mode === "linphase_hp" ? "highpass" : "lowpass";
        this.firL = new LinearPhaseFir(this.sampleRate, { type, cutoffHz: p.cutoffHz, taps: 129, beta: 8.0 });
        this.firR = new LinearPhaseFir(this.sampleRate, { type, cutoffHz: p.cutoffHz, taps: 129, beta: 8.0 });
      }
      this.latencySamples = this.firL.latencySamples;
    } else {
      this.svfL.setParams(p.cutoffHz, p.q);
      this.svfR.setParams(p.cutoffHz, p.q);
      this.latencySamples = 0;
    }
    this._bypassDelayL.setDelay(this.latencySamples);
    this._bypassDelayR.setDelay(this.latencySamples);
    this._mix.setTarget(p.mix);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.mode = pick(patch.mode, ["lp", "hp", "bp", "notch", "linphase_lp", "linphase_hp"], p.mode);
    p.cutoffHz = clamp(num(patch.cutoffHz, p.cutoffHz), 20, Math.min(20000, this.sampleRate * 0.48));
    p.q = clamp(num(patch.q, p.q), 0.1, 18);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this._sync();
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() {
    this.svfL.reset(); this.svfR.reset();
    if (this.firL) this.firL.reset();
    if (this.firR) this.firR.reset();
  }
  processActive(channels, n, nCh) {
    const mode = this.p.mode;
    const isLin = mode === "linphase_lp" || mode === "linphase_hp";
    const L = channels[0], R = nCh > 1 ? channels[1] : null;
    for (let i = 0; i < n; i++) {
      const mix = this._mix.next();
      const xL = L[i];
      const yL = isLin ? this.firL.processSample(xL) : this.svfL.processSample(xL)[mode];
      L[i] = xL * (1 - mix) + yL * mix;
      if (R) {
        const xR = R[i];
        const yR = isLin ? this.firR.processSample(xR) : this.svfR.processSample(xR)[mode];
        R[i] = xR * (1 - mix) + yR * mix;
      }
    }
    this.meter.grDb = 0;
  }
}

export const TILTEQ_PROC_DEFAULTS = Object.freeze({
  bypass: false, tiltDb: 0.0, pivotHz: 1000
});

export class TiltEqProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...TILTEQ_PROC_DEFAULTS };
    this.core = new TiltEqKernel(sampleRate);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.tiltDb = clamp(num(patch.tiltDb, p.tiltDb), -6, 6);
    p.pivotHz = clamp(num(patch.pivotHz, p.pivotHz), 200, 4000);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ bypass: false, tiltDb: p.tiltDb, pivotHz: p.pivotHz });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) {
    this.core.process(channels, n);
    this.meter.grDb = 0;
  }
}

export const EXPANDER_PROC_DEFAULTS = Object.freeze({
  bypass: false, thresholdDb: -36, ratio: 2.5, kneeDb: 6, attackMs: 2, releaseMs: 80, rangeDb: -36
});

export class UpwardExpanderProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...EXPANDER_PROC_DEFAULTS };
    this.core = new UpwardExpanderKernel(sampleRate);
    this.core.setParams({ ...this.p, bypass: false });
  }
  setParams(patch = {}) {
    const p = this.p;
    p.thresholdDb = clamp(num(patch.thresholdDb, p.thresholdDb), -72, 0);
    p.ratio = clamp(num(patch.ratio, p.ratio), 1, 10);
    p.kneeDb = clamp(num(patch.kneeDb, p.kneeDb), 0, 24);
    p.attackMs = clamp(num(patch.attackMs, p.attackMs), 0.2, 50);
    p.releaseMs = clamp(num(patch.releaseMs, p.releaseMs), 10, 1000);
    p.rangeDb = clamp(num(patch.rangeDb, p.rangeDb), -60, 0);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) {
    let preSq = 0, postSq = 0;
    const L = channels[0];
    for (let i = 0; i < n; i++) preSq += L[i] * L[i];
    this.core.process(channels, n);
    for (let i = 0; i < n; i++) postSq += L[i] * L[i];
    this.meter.grDb = preSq > 1e-18 ? clamp(10 * Math.log10((postSq + 1e-24) / preSq), -60, 0) : 0;
  }
}

export class WavefolderProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...WAVEFOLDER_DEFAULTS };
    this.core = new WavefolderKernel(sampleRate);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.shape = pick(patch.shape, ["sine", "triangle"], p.shape);
    p.drive = clamp(num(patch.drive, p.drive), 0.25, 8.0);
    p.symmetry = clamp(num(patch.symmetry, p.symmetry), -0.5, 0.5);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) { this.core.process(channels, n); this.meter.grDb = 0; }
}

export class ChorusFlangerProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...CHORUS_DEFAULTS };
    this.core = new ChorusFlangerKernel(sampleRate);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.mode = pick(patch.mode, ["chorus", "flanger"], p.mode);
    p.baseDelayMs = clamp(num(patch.baseDelayMs, p.baseDelayMs), 0.5, 45);
    p.depthMs = clamp(num(patch.depthMs, p.depthMs), 0, 20);
    p.rateHz = clamp(num(patch.rateHz, p.rateHz), 0.05, 8.0);
    p.feedback = clamp(num(patch.feedback, p.feedback), -0.9, 0.9);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) { this.core.process(channels, n); this.meter.grDb = 0; }
}

export class HaasWidenerProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...HAAS_DEFAULTS };
    this.core = new HaasWidenerKernel(sampleRate);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.delayMs = clamp(num(patch.delayMs, p.delayMs), 0, 30);
    p.channel = pick(patch.channel, ["L", "R"], p.channel);
    p.mix = clamp(num(patch.mix, p.mix), 0, 1);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) { this.core.process(channels, n); this.meter.grDb = 0; }
}

export class AllpassPhaseRotatorProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this.p = { ...PHASEROT_DEFAULTS };
    this.core = new AllpassPhaseRotatorKernel(sampleRate);
  }
  setParams(patch = {}) {
    const p = this.p;
    p.freqHz = clamp(num(patch.freqHz, p.freqHz), 40, 8000);
    p.q = clamp(num(patch.q, p.q), 0.2, 8.0);
    p.stages = clamp(Math.round(num(patch.stages, p.stages)), 1, 4);
    if (typeof patch.bypass === "boolean") this.setBypass(patch.bypass);
    this.core.setParams({ ...p, bypass: false });
  }
  getParams() { return { ...this.p, bypass: this.bypass }; }
  reset() { this.core.reset(); }
  processActive(channels, n) { this.core.process(channels, n); this.meter.grDb = 0; }
}


/* ================================================================== *
 * 17. Schroeder Reverb (Algo #44) & 18. Moorer Reverb (Algo #45)
 * ================================================================== */

export const SCHROEDER_DEFAULTS = Object.freeze({
  decay: 0.42,
  diffusion: 0.65,
  wet: 0.35,
  dry: 1.0,
  bypass: false,
});

export class SchroederReverbProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this._k = new SchroederReverbKernel(sampleRate);
    this.setParams(SCHROEDER_DEFAULTS);
  }
  setParams(p) {
    if (!p) return;
    if (p.bypass !== undefined) this.setBypass(p.bypass);
    this._k.setParams({ ...p, bypass: false });
  }
  getParams() {
    return { ...this._k.p, bypass: this.bypass };
  }
  processActive(channels, n) {
    this._k.process(channels, n);
  }
  reset() { this._k.reset(); }
}

export const MOORER_DEFAULTS = Object.freeze({
  predelayMs: 22,
  decay: 0.42,
  damping: 0.45,
  erMix: 0.45,
  wet: 0.35,
  dry: 1.0,
  bypass: false,
});

export class MoorerReverbProcessor extends KernelBase {
  constructor(sampleRate) {
    super(sampleRate);
    this._k = new MoorerReverbKernel(sampleRate);
    this.setParams(MOORER_DEFAULTS);
  }
  setParams(p) {
    if (!p) return;
    if (p.bypass !== undefined) this.setBypass(p.bypass);
    this._k.setParams({ ...p, bypass: false });
  }
  getParams() {
    return { ...this._k.p, bypass: this.bypass };
  }
  processActive(channels, n) {
    this._k.process(channels, n);
  }
  reset() { this._k.reset(); }
}

/* ================================================================== *
 * Registry
 * ================================================================== */

export const DSP_INSERT_TYPES = Object.freeze([
  "clipper", "deesser", "transient", "exciter", "tape", "midside", "glue",
  "fdnreverb", "mbsidechain", "tptsvf", "tilteq", "expander", "wavefolder", "chorus", "haas", "phaserot", "schroeder", "moorer", "linphaseeq", "specproc", "crossfeed", "consolebus", "subsynth", "stereofield", "chebyshaper", "hilbertwide", "sub80bus", "harmnotch", "stembuslim", "msdynimager"
]);

export const DSP_LABELS = Object.freeze({
  clipper: "Clipper",
  deesser: "De-Esser",
  transient: "Transient Shaper",
  exciter: "Harmonic Exciter",
  tape: "Tape / Tube",
  midside: "Mid/Side Utility",
  glue: "Glue / Upward Comp",
  fdnreverb: "FDN Reverb",
  mbsidechain: "Multiband Comp",
  tptsvf: "TPT SVF / LinPhase",
  tilteq: "Tilt EQ",
  expander: "Expander / Gate",
  wavefolder: "ADAA Wavefolder",
  chorus: "Chorus / Flanger",
  haas: "Haas Widener",
  phaserot: "Phase Rotator",
  schroeder: "Schroeder Reverb",
  moorer: "Moorer Reverb",
  linphaseeq: "Linear-Phase FIR EQ (#20)",
  specproc: "Live STFT Spectral Duck/Res (#91/#93)",
  crossfeed: "Binaural Headphone Crossfeed",
  consolebus: "Analog Console / Transformer Bus",
  subsynth: "Sub-Harmonic Bass Enhancer",
  stereofield: "Stereo Field & M/S Imager",
  chebyshaper: "Chebyshev Harmonic Shaper",
  hilbertwide: "Hilbert Mono-Safe Widener",
  sub80bus: "Sub-80 Hz Parallel Engine",
  harmnotch: "Harmonic Notch Filterbank",
  stembuslim: "Stem Bus True-Peak Limiter",
  msdynimager: "M/S Dynamic EQ & Band-Split Imager"
});

export function createKernel(type, sampleRate) {
  switch (type) {
    case "clipper": return new ClipperKernel(sampleRate);
    case "deesser": return new DeEsserKernel(sampleRate);
    case "transient": return new TransientShaperKernel(sampleRate);
    case "exciter": return new ExciterKernel(sampleRate);
    case "tape": return new TapeKernel(sampleRate);
    case "midside": return new MidSideKernel(sampleRate);
    case "glue": return new GlueCompressorKernel(sampleRate);
    case "fdnreverb": return new FdnReverbProcessor(sampleRate);
    case "mbsidechain": return new MultibandSidechainProcessor(sampleRate);
    case "tptsvf": return new TptSvfProcessor(sampleRate);
    case "tilteq": return new TiltEqProcessor(sampleRate);
    case "expander": return new UpwardExpanderProcessor(sampleRate);
    case "wavefolder": return new WavefolderProcessor(sampleRate);
    case "chorus": return new ChorusFlangerProcessor(sampleRate);
    case "haas": return new HaasWidenerProcessor(sampleRate);
    case "phaserot": return new AllpassPhaseRotatorProcessor(sampleRate);
    case "schroeder": return new SchroederReverbProcessor(sampleRate);
    case "moorer": return new MoorerReverbProcessor(sampleRate);
    case "linphaseeq": return new LinearPhaseFirEqKernel(sampleRate);
    case "specproc": return new RealtimeSpectralProcessorKernel(sampleRate);
    case "crossfeed": return new BinauralCrossfeedKernel(sampleRate);
    case "consolebus": return new ConsoleBusKernel(sampleRate);
    case "subsynth": return new SubHarmonicEnhancerKernel(sampleRate);
    case "stereofield": return new StereoFieldKernel(sampleRate);
    case "chebyshaper": return new ChebyshevShaperKernel(sampleRate);
    case "hilbertwide": return new HilbertWidenerKernel(sampleRate);
    case "sub80bus": return new Sub80ParallelKernel(sampleRate);
    case "harmnotch": return new HarmonicNotchKernel(sampleRate);
    case "stembuslim": return new StemBusLimiterKernel(sampleRate);
    case "msdynimager": return new MidSideDynImagerKernel(sampleRate);
    case "mblimiter": return new MultibandLimiterKernel(sampleRate);
    default: throw new Error("Unknown DSP processor type: " + type);
  }
}

export function defaultsFor(type) {
  switch (type) {
    case "clipper": return { ...CLIPPER_DEFAULTS };
    case "deesser": return { ...DEESSER_DEFAULTS };
    case "transient": return { ...TRANSIENT_DEFAULTS };
    case "exciter": return { ...EXCITER_DEFAULTS };
    case "tape": return { ...TAPE_DEFAULTS };
    case "midside": return { ...MIDSIDE_DEFAULTS };
    case "glue": return { ...GLUE_DEFAULTS };
    case "fdnreverb": return { ...FDN_REVERB_DEFAULTS };
    case "mbsidechain": return { ...MBSIDECHAIN_DEFAULTS };
    case "tptsvf": return { ...TPTSVF_DEFAULTS };
    case "tilteq": return { ...TILTEQ_PROC_DEFAULTS };
    case "expander": return { ...EXPANDER_PROC_DEFAULTS };
    case "wavefolder": return { ...WAVEFOLDER_DEFAULTS };
    case "chorus": return { ...CHORUS_DEFAULTS };
    case "haas": return { ...HAAS_DEFAULTS };
    case "phaserot": return { ...PHASEROT_DEFAULTS };
    case "schroeder": return { ...SCHROEDER_DEFAULTS };
    case "moorer": return { ...MOORER_DEFAULTS };
    case "linphaseeq": return { ...LINPHASEEQ_DEFAULTS };
    case "specproc": return { ...SPECPROC_DEFAULTS };
    case "crossfeed": return { ...CROSSFEED_DEFAULTS };
    case "consolebus": return { ...CONSOLEBUS_DEFAULTS };
    case "subsynth": return { ...SUBSYNTH_DEFAULTS };
    case "stereofield": return { ...STEREOFIELD_DEFAULTS };
    case "chebyshaper": return { ...CHEBYSHAPER_DEFAULTS };
    case "hilbertwide": return { ...HILBERTWIDE_DEFAULTS };
    case "sub80bus": return { ...SUB80BUS_DEFAULTS };
    case "harmnotch": return { ...HARMNOTCH_DEFAULTS };
    case "stembuslim": return { ...STEMBUSLIM_DEFAULTS };
    case "msdynimager": return { ...MSDYNIMAGER_DEFAULTS };
    case "mblimiter": return { ...MBLIMITER_DEFAULTS };
    default: return {};
  }
}
