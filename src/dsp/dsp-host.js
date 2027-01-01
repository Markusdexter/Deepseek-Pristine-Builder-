/**
 * AetherMix Pro v1.3 — DSP insert host, fallbacks and master DSP rack.
 *
 * DspInsert wraps one mastering processor (clipper, de-esser, transient shaper, exciter,
 * tape/tube, mid/side utility, glue/upward compressor) behind the insert-processor API used
 * by the track insert chains: input, output, setParams, setBypass, getState, setState.
 *
 *  - When the "aethermix-dsp" worklet module is loaded in the context, the insert runs the
 *    real-time-safe kernel on the audio thread.
 *  - Otherwise (or until the module finishes loading) a native-node fallback built from
 *    WaveShaper, Biquad, DynamicsCompressor, Delay and gain nodes is used, and the insert
 *    swaps to the worklet transparently once it is available.
 *  - OfflineAudioContext renders load the module first (see prepareDspContext), so exports
 *    and stems use exactly the same DSP as live playback.
 *
 * MasterDspRack holds the optional master stages in fixed order and is spliced between the
 * stereo imager and the true-peak limiter, so the clipper always sits before the limiter.
 */

import {
  DSP_INSERT_TYPES,
  DSP_LABELS,
  createKernel,
  defaultsFor
} from "./processors.js";
import { clipTransfer, dbToGain } from "./kernels.js";

export { DSP_INSERT_TYPES, DSP_LABELS };

const modulePromises = new WeakMap();
const loadedContexts = new WeakSet();
const pendingInserts = new WeakMap(); // ctx -> Set<DspInsert | MasterStage>

/** True when type is one of the v1.3 DSP insert types. */
export function isDspInsertType(type) {
  return DSP_INSERT_TYPES.includes(type);
}

/** Whether the DSP worklet module is loaded in this context. */
export function isDspWorkletLoaded(ctx) {
  return loadedContexts.has(ctx);
}

/**
 * Load the DSP worklet module into a context (once per context).
 * @param {BaseAudioContext} ctx
 * @returns {Promise<boolean>}
 */
export function loadDspWorklet(ctx) {
  if (!ctx || !ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return Promise.resolve(false);
  if (modulePromises.has(ctx)) return modulePromises.get(ctx);
  const url = new URL("../worklets/dsp-processor.js", import.meta.url);
  const p = ctx.audioWorklet.addModule(url)
    .then(() => {
      loadedContexts.add(ctx);
      const set = pendingInserts.get(ctx);
      if (set) {
        for (const ins of [...set]) ins._upgradeToWorklet();
        set.clear();
      }
      return true;
    })
    .catch((err) => {
      console.warn("AetherMix: DSP worklet failed to load, using native fallbacks.", err);
      return false;
    });
  modulePromises.set(ctx, p);
  return p;
}

/**
 * Ensure the DSP module is loaded before an offline graph is built.
 * Resolves quickly (module loads are cached per context).
 */
export function prepareDspContext(ctx) {
  return loadDspWorklet(ctx);
}

function trackPending(ctx, obj) {
  let set = pendingInserts.get(ctx);
  if (!set) {
    set = new Set();
    pendingInserts.set(ctx, set);
  }
  set.add(obj);
}

function untrackPending(ctx, obj) {
  const set = pendingInserts.get(ctx);
  if (set) set.delete(obj);
}

/* ------------------------------------------------------------------ *
 * Native fallbacks
 * ------------------------------------------------------------------ */

function makeCurve(fn, n = 4096) {
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = fn(x);
  }
  return curve;
}

/** Dry/wet mixer helper around a wet chain. */
class FallbackBase {
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.nodes = [];
  }

  _mix(wetOut, dryFrom, mix) {
    const dry = this.ctx.createGain();
    const wet = this.ctx.createGain();
    dry.gain.value = 1 - mix;
    wet.gain.value = mix;
    dryFrom.connect(dry);
    dry.connect(this.output);
    wetOut.connect(wet);
    wet.connect(this.output);
    this.dryGain = dry;
    this.wetGain = wet;
  }

  _setMix(mix) {
    if (!this.dryGain) return;
    const now = this.ctx.currentTime;
    this.dryGain.gain.setTargetAtTime(1 - mix, now, 0.01);
    this.wetGain.gain.setTargetAtTime(mix, now, 0.01);
  }

  dispose() {
    try { this.input.disconnect(); } catch {}
    for (const n of this.nodes) { try { n.disconnect(); } catch {} }
    try { this.output.disconnect(); } catch {}
  }
}

class ClipperFallback extends FallbackBase {
  constructor(ctx, p) {
    super(ctx);
    this.pre = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.post = ctx.createGain();
    this.nodes.push(this.pre, this.shaper, this.post);
    this.input.connect(this.pre);
    this.pre.connect(this.shaper);
    this.shaper.connect(this.post);
    this._mix(this.post, this.input, 1);
    this.update(p);
  }

  update(p) {
    this.pre.gain.value = dbToGain(p.driveDb);
    const ceil = dbToGain(p.ceilingDb);
    // WaveShaper maps [-1, 1]; pre-scale so the ceiling lands inside the curve domain.
    this.shaper.curve = makeCurve((x) => clipTransfer(x, ceil, p.knee, p.mode === "hard"));
    this.shaper.oversample = p.oversample >= 4 ? "4x" : p.oversample === 2 ? "2x" : "none";
    this.post.gain.value = dbToGain(p.outputDb);
    this._setMix(p.mix);
  }
}

class SaturationFallback extends FallbackBase {
  /** Used for tape/tube and exciter fallbacks. */
  constructor(ctx, p, kind) {
    super(ctx);
    this.kind = kind;
    this.pre = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "4x";
    this.tone = ctx.createBiquadFilter();
    this.nodes.push(this.pre, this.shaper, this.tone);
    this.input.connect(this.pre);
    this.pre.connect(this.shaper);
    this.shaper.connect(this.tone);
    this._mix(this.tone, this.input, 1);
    this.update(p);
  }

  update(p) {
    if (this.kind === "exciter") {
      this.tone.type = "highpass";
      this.tone.frequency.value = p.frequency;
      const drive = p.drive;
      this.pre.gain.value = 1;
      this.shaper.curve = makeCurve((x) => {
        const k = 1 + drive * 8;
        const shaped = Math.tanh(k * x) / Math.tanh(k);
        return x * (1 - p.amount) + shaped * p.amount;
      });
      this._setMix(p.mix);
    } else {
      this.tone.type = "lowpass";
      this.tone.frequency.value = p.toneHz;
      const drive = p.drive;
      this.pre.gain.value = 1 + drive * 2;
      const bias = p.mode === "tube" ? 0.15 + p.bias * 0.3 : p.bias * 0.3;
      this.shaper.curve = makeCurve((x) => {
        const k = 1 + drive * 6;
        return (Math.tanh(k * (x + bias)) - Math.tanh(k * bias)) / (Math.tanh(k * (1 + bias)) - Math.tanh(k * bias));
      });
      this.post = this.post || null;
      this._setMix(p.mix);
    }
  }
}

class CompressorFallback extends FallbackBase {
  /** Glue / upward fallback: DynamicsCompressor for glue; upward mode passes through. */
  constructor(ctx, p, kind) {
    super(ctx);
    this.kind = kind;
    this.comp = ctx.createDynamicsCompressor();
    this.hpf = ctx.createBiquadFilter();
    this.hpf.type = "highpass";
    this.makeup = ctx.createGain();
    this.nodes.push(this.comp, this.hpf, this.makeup);
    if (kind === "deesser") {
      // Split-band approximation: high band through the compressor, low band untouched.
      this.low = ctx.createBiquadFilter();
      this.low.type = "lowpass";
      this.high = ctx.createBiquadFilter();
      this.high.type = "highpass";
      this.sum = ctx.createGain();
      this.nodes.push(this.low, this.high, this.sum);
      this.input.connect(this.low);
      this.low.connect(this.sum);
      this.input.connect(this.high);
      this.high.connect(this.comp);
      this.comp.connect(this.sum);
      this.sum.connect(this.makeup);
    } else {
      this.input.connect(this.comp);
      this.comp.connect(this.makeup);
    }
    this._mix(this.makeup, this.input, 1);
    this.update(p);
  }

  update(p) {
    const c = this.comp;
    if (this.kind === "deesser") {
      this.low.frequency.value = p.frequency * 0.7;
      this.high.frequency.value = p.frequency * 0.7;
      c.threshold.value = p.thresholdDb;
      c.ratio.value = p.listen ? 1 : Math.max(1, p.ratio);
      c.attack.value = Math.max(0.0001, p.attackMs / 1000);
      c.release.value = p.releaseMs / 1000;
      c.knee.value = 3;
      this._setMix(p.mix);
      return;
    }
    const upward = p.mode === "upward";
    c.threshold.value = upward ? 0 : p.thresholdDb;
    c.ratio.value = upward ? 1 : p.ratio;
    c.attack.value = p.attackMs / 1000;
    c.release.value = p.releaseMs / 1000;
    c.knee.value = p.kneeDb;
    this.makeup.gain.value = dbToGain(p.makeupDb);
    this._setMix(p.mix);
  }
}

class MidSideFallback extends FallbackBase {
  constructor(ctx, p) {
    super(ctx);
    this.split = ctx.createChannelSplitter(2);
    this.merge = ctx.createChannelMerger(2);
    // M = (L+R)/2, S = (L-R)/2 via gains
    this.ll = ctx.createGain(); this.rl = ctx.createGain();
    this.lr = ctx.createGain(); this.rr = ctx.createGain();
    this.mid = ctx.createGain(); this.side = ctx.createGain();
    this.mL = ctx.createGain(); this.mR = ctx.createGain();
    this.sL = ctx.createGain(); this.sR = ctx.createGain();
    this.nodes.push(this.split, this.merge, this.ll, this.rl, this.lr, this.rr, this.mid, this.side, this.mL, this.mR, this.sL, this.sR);
    this.input.connect(this.split);
    this.split.connect(this.ll, 0); this.ll.gain.value = 0.5;
    this.split.connect(this.rl, 1); this.rl.gain.value = 0.5;
    this.split.connect(this.lr, 0); this.lr.gain.value = 0.5;
    this.split.connect(this.rr, 1); this.rr.gain.value = -0.5;
    this.ll.connect(this.mid); this.rl.connect(this.mid);
    this.lr.connect(this.side); this.rr.connect(this.side);
    this.mid.connect(this.mL); this.mL.gain.value = 1;
    this.mid.connect(this.mR); this.mR.gain.value = 1;
    this.side.connect(this.sL); this.sL.gain.value = 1;
    this.side.connect(this.sR); this.sR.gain.value = -1;
    this.mL.connect(this.merge, 0, 0); this.sL.connect(this.merge, 0, 0);
    this.mR.connect(this.merge, 0, 1); this.sR.connect(this.merge, 0, 1);
    this.merge.connect(this.output);
    this.update(p);
  }

  update(p) {
    const avgWidth = (p.widthLow + p.widthMid + p.widthHigh) / 3;
    this.mid.gain.value = dbToGain(p.midGainDb);
    this.side.gain.value = dbToGain(p.sideGainDb) * avgWidth;
  }
}

class PassthroughFallback extends FallbackBase {
  constructor(ctx) {
    super(ctx);
    this.input.connect(this.output);
  }
  update() {}
}

class TiltFallback {
  constructor(ctx, params) {
    this.input = ctx.createGain();
    this.ls = ctx.createBiquadFilter(); this.ls.type = "lowshelf";
    this.hs = ctx.createBiquadFilter(); this.hs.type = "highshelf";
    this.output = ctx.createGain();
    this.input.connect(this.ls); this.ls.connect(this.hs); this.hs.connect(this.output);
    this.update(params);
  }
  update(p) {
    const pivot = p.pivotHz || 1000;
    const half = (p.tiltDb || 0) * 0.5;
    this.ls.frequency.value = pivot; this.ls.gain.value = -half;
    this.hs.frequency.value = pivot; this.hs.gain.value = +half;
  }
  dispose() { try { this.input.disconnect(); this.ls.disconnect(); this.hs.disconnect(); } catch {} }
}

class SvfFallback {
  constructor(ctx, params) {
    this.input = ctx.createGain();
    this.filt = ctx.createBiquadFilter();
    this.output = ctx.createGain();
    this.input.connect(this.filt); this.filt.connect(this.output);
    this.update(params);
  }
  update(p) {
    const map = { lp: "lowpass", hp: "highpass", bp: "bandpass", notch: "notch", linphase_lp: "lowpass", linphase_hp: "highpass" };
    this.filt.type = map[p.mode] || "lowpass";
    this.filt.frequency.value = p.cutoffHz || 2000;
    this.filt.Q.value = p.q || 0.707;
  }
  dispose() { try { this.input.disconnect(); this.filt.disconnect(); } catch {} }
}

class MultibandFallback {
  constructor(ctx, params) {
    this.input = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.makeup = ctx.createGain();
    this.output = ctx.createGain();
    this.input.connect(this.comp); this.comp.connect(this.makeup); this.makeup.connect(this.output);
    this.update(params);
  }
  update(p = {}) {
    const thr = Number.isFinite(p.midThreshDb) ? p.midThreshDb : -18;
    this.comp.threshold.value = Math.max(-100, Math.min(0, thr));
    this.comp.ratio.value = Math.max(1, Math.min(20, Number.isFinite(p.ratio) ? p.ratio : 2.5));
    this.comp.knee.value = Math.max(0, Math.min(40, Number.isFinite(p.kneeDb) ? p.kneeDb : 6));
    this.comp.attack.value = Math.max(0.001, Math.min(1, (Number.isFinite(p.attackMs) ? p.attackMs : 10) / 1000));
    this.comp.release.value = Math.max(0.01, Math.min(1, (Number.isFinite(p.releaseMs) ? p.releaseMs : 100) / 1000));
    this.makeup.gain.value = dbToGain(Number.isFinite(p.makeupDb) ? p.makeupDb : 0);
  }
  dispose() { try { this.input.disconnect(); this.comp.disconnect(); this.makeup.disconnect(); } catch {} }
}

function createFallback(ctx, type, params) {
  switch (type) {
    case "clipper": return new ClipperFallback(ctx, params);
    case "tape": return new SaturationFallback(ctx, params, "tape");
    case "exciter": return new SaturationFallback(ctx, params, "exciter");
    case "deesser": return new CompressorFallback(ctx, params, "deesser");
    case "glue": return new CompressorFallback(ctx, params, "glue");
    case "midside": return new MidSideFallback(ctx, params);
    case "tilteq": return new TiltFallback(ctx, params);
    case "tptsvf": return new SvfFallback(ctx, params);
    case "mbsidechain": return new MultibandFallback(ctx, params);
    default: return new PassthroughFallback(ctx);
  }
}

/* ------------------------------------------------------------------ *
 * Insert wrapper
 * ------------------------------------------------------------------ */

export class DspInsert {
  /**
   * @param {BaseAudioContext} ctx
   * @param {string} type
   * @param {object} [state]
   */
  constructor(ctx, type, state = null) {
    this.ctx = ctx;
    this.type = type;
    this.label = DSP_LABELS[type] || type;
    this.params = { ...defaultsFor(type), ...(state || {}) };
    this.bypass = Boolean(this.params.bypass);
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    // v1.8 M1: specproc & mbsidechain expose a secondary input for external sidechain keys.
    this.supportsSidechain = (type === "specproc" || type === "mbsidechain");
    this.sidechainInput = this.supportsSidechain ? ctx.createGain() : null;
    this.kind = "fallback";
    this.meter = { grDb: 0 };
    const initScratch = createKernel(this.type, this.ctx.sampleRate || 48000);
    initScratch.setParams({ ...this.params, bypass: this.bypass });
    this.latencySamples = this.bypass ? 0 : (initScratch.latencySamples || 0);
    this.node = null;
    this.fallback = null;
    this._disposed = false;

    if (isDspWorkletLoaded(ctx)) {
      this._upgradeToWorklet();
    } else {
      this._buildFallback();
      trackPending(ctx, this);
      loadDspWorklet(ctx);
    }
  }

  _buildFallback() {
    this.fallback = createFallback(this.ctx, this.type, this.params);
    this.input.connect(this.fallback.input);
    this.fallback.output.connect(this.output);
    this.kind = "fallback";
    this._applyBypassRouting();
  }

  _upgradeToWorklet() {
    if (this._disposed || this.kind === "worklet") return;
    try {
      const node = new AudioWorkletNode(this.ctx, "aethermix-dsp", {
        numberOfInputs: this.supportsSidechain ? 2 : 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: "explicit",
        processorOptions: { type: this.type, params: { ...this.params, bypass: this.bypass } }
      });
      node.port.onmessage = (e) => {
        if (e.data && e.data.type === "meter") {
          this.meter.grDb = e.data.grDb;
          this.latencySamples = e.data.latency || 0;
        }
      };
      if (this.fallback) {
        try { this.input.disconnect(this.fallback.input); } catch {}
        this.fallback.dispose();
        this.fallback = null;
      }
      try { this.input.disconnect(); } catch {}
      this.node = node;
      this.kind = "worklet";
      untrackPending(this.ctx, this);
      this._applyBypassRouting();
    } catch (err) {
      console.warn("AetherMix: DSP worklet node failed, keeping fallback.", err);
      if (!this.fallback) this._buildFallback();
    }
  }

  /**
   * Bypass is handled inside the kernel (latency-aligned crossfade). For fallbacks the
   * insert is rewired around the processing nodes.
   */
  _applyBypassRouting() {
    if (this.kind === "worklet" && this.node) {
      try { this.input.disconnect(); } catch {}
      this.input.connect(this.node, 0, 0);
      if (this.sidechainInput) { try { this.sidechainInput.disconnect(); } catch {} try { this.sidechainInput.connect(this.node, 0, 1); } catch {} }
      try { this.node.disconnect(this.output); } catch {}
      this.node.connect(this.output);
      this.node.port.postMessage({ type: "params", params: { ...this.params, bypass: this.bypass } });
      return;
    }
    if (this.fallback) {
      try { this.input.disconnect(); } catch {}
      try { this.fallback.output.disconnect(this.output); } catch {}
      if (this.bypass) {
        this.input.connect(this.output);
      } else {
        this.input.connect(this.fallback.input);
        this.fallback.output.connect(this.output);
      }
    }
  }

  _push() {
    if (this.kind === "worklet" && this.node) {
      this.node.port.postMessage({ type: "params", params: { ...this.params, bypass: this.bypass } });
    } else if (this.fallback) {
      this.fallback.update(this.params);
    }
  }

  setParams(patch = {}) {
    // Validate through a scratch kernel so stored state is always clamped and complete.
    const scratch = createKernel(this.type, this.ctx.sampleRate || 48000);
    scratch.setParams({ ...this.params, ...patch });
    const next = scratch.getParams();
    if (typeof patch.bypass === "boolean") this.bypass = patch.bypass;
    next.bypass = this.bypass;
    this.params = next;
    this.latencySamples = this.bypass ? 0 : (scratch.latencySamples || 0);
    this._push();
  }

  setBypass(bypass) {
    this.bypass = Boolean(bypass);
    this.params.bypass = this.bypass;
    if (this.bypass) {
      this.latencySamples = 0;
    } else {
      const scratch = createKernel(this.type, this.ctx.sampleRate || 48000);
      scratch.setParams({ ...this.params, bypass: false });
      this.latencySamples = scratch.latencySamples || 0;
    }
    this._applyBypassRouting();
  }

  getGainReduction() {
    return this.bypass ? 0 : this.meter.grDb;
  }

  getState() {
    return { ...this.params, bypass: this.bypass };
  }

  setState(state) {
    if (state) this.setParams(state);
  }

  dispose() {
    this._disposed = true;
    untrackPending(this.ctx, this);
    if (this.node) {
      try { this.node.port.postMessage({ type: "dispose" }); } catch {}
      try { this.node.disconnect(); } catch {}
    }
    if (this.fallback) this.fallback.dispose();
    try { this.input.disconnect(); } catch {}
    try { this.sidechainInput?.disconnect(); } catch {}
    try { this.output.disconnect(); } catch {}
  }
}

/* ------------------------------------------------------------------ *
 * Master rack
 * ------------------------------------------------------------------ */

/**
 * Master stage order. The clipper is last so it feeds the true-peak limiter directly.
 */
export const MASTER_DSP_ORDER = Object.freeze([
  "tilteq", "glue", "mbsidechain", "deesser", "transient", "tape", "exciter", "midside", "clipper"
]);

export const MASTER_DSP_DEFAULTS = Object.freeze({
  tilteq: { bypass: true, tiltDb: 0, pivotHz: 1000 },
  mbsidechain: { bypass: true, lowCrossoverHz: 150, highCrossoverHz: 3000, sidechainSource: "BAND", mode: "downward", lowThreshDb: -16, midThreshDb: -18, highThreshDb: -20, ratio: 2.5, kneeDb: 6, attackMs: 10, releaseMs: 100, scHpfHz: 0, makeupDb: 0, mix: 1.0, phaseComp: true },
  glue: { bypass: true, mode: "glue", thresholdDb: -16, ratio: 2, attackMs: 30, releaseMs: 300, kneeDb: 6, scHpfHz: 90, makeupDb: 0, mix: 1 },
  deesser: { bypass: true, frequency: 7000, thresholdDb: -32, ratio: 4, rangeDb: 8 },
  transient: { bypass: true, attack: 0, sustain: 0 },
  tape: { bypass: true, mode: "tape", drive: 0.2, mix: 0.5 },
  exciter: { bypass: true, frequency: 3500, drive: 0.3, amount: 0.3 },
  midside: { bypass: true, widthLow: 0.8, widthMid: 1, widthHigh: 1.1 },
  clipper: { bypass: true, mode: "soft", driveDb: 0, ceilingDb: -0.3, knee: 0.5, oversample: 4 }
});

/**
 * Serial chain of optional master processors. Every stage exists but is bypassed by
 * default, so existing sessions and presets sound exactly as before.
 */
export class MasterDspRack {
  /**
   * @param {BaseAudioContext} ctx
   * @param {object|null} [initialState] stage states applied at construction, so offline
   *   renders start with the right settings (port messages are delivered asynchronously).
   */
  constructor(ctx, initialState = null) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.stages = {};
    let prev = this.input;
    for (const type of MASTER_DSP_ORDER) {
      const init = initialState && initialState[type] ? initialState[type] : {};
      const stage = new DspInsert(ctx, type, { ...MASTER_DSP_DEFAULTS[type], ...init });
      this.stages[type] = stage;
      prev.connect(stage.input);
      prev = stage.output;
    }
    prev.connect(this.output);
  }

  setStage(type, patch) {
    const st = this.stages[type];
    if (st) st.setParams(patch);
  }

  getStage(type) {
    return this.stages[type] || null;
  }

  getState() {
    const out = {};
    for (const type of MASTER_DSP_ORDER) out[type] = this.stages[type].getState();
    return out;
  }

  setState(state) {
    if (!state || typeof state !== "object") return;
    for (const type of MASTER_DSP_ORDER) {
      if (state[type]) this.stages[type].setParams(state[type]);
    }
  }

  /** Algo #89 — Total reported latency across active stages in samples. */
  getTotalLatencySamples() {
    let total = 0;
    for (const type of MASTER_DSP_ORDER) {
      const st = this.stages[type];
      if (!st || st.params?.bypass) continue;
      const lat = Number(st.latencySamples ?? st.meter?.latencySamples ?? 0);
      if (Number.isFinite(lat) && lat > 0) total += Math.round(lat);
    }
    return total;
  }

  /** Reset all stages to the bypassed defaults (used when loading older sessions). */
  resetToDefaults() {
    for (const type of MASTER_DSP_ORDER) {
      const st = this.stages[type];
      st.setParams({ ...defaultsFor(type), ...MASTER_DSP_DEFAULTS[type] });
    }
  }
}

/* ------------------------------------------------------------------ *
 * Live master-chain installation
 * ------------------------------------------------------------------ */

/**
 * Splice the master DSP rack between the stereo imager and the true-peak limiter.
 * The lookahead limiter is swapped in asynchronously during engine start-up and that swap
 * reconnects imager -> limiter directly, so the position is verified and repaired after the
 * swap (and cheaply whenever the engine notifies listeners).
 */
export async function installMasterDsp(engine) {
  engine.init();
  if (!engine.masterDsp) {
    engine.masterDsp = new MasterDspRack(engine.ctx);
    engine._dspImager = engine.masterImager;
  }
  repairMasterDspRouting(engine);
  if (engine.workletsReady) {
    try { await engine.workletsReady; } catch {}
  }
  repairMasterDspRouting(engine);
  loadDspWorklet(engine.ctx);
  if (!engine._dspRoutingHooked && typeof engine.onChange === "function") {
    engine._dspRoutingHooked = true;
    engine.onChange(() => repairMasterDspRouting(engine));
  }
  return engine.masterDsp;
}

/** Ensure imager -> rack -> limiter. Idempotent. */
export function repairMasterDspRouting(engine) {
  const rack = engine.masterDsp;
  if (!rack || !engine.masterImager || !engine.masterLimiter) return;
  const imager = engine.masterImager;
  const limiter = engine.masterLimiter;
  // Disconnect any direct imager -> limiter link left by the limiter swap.
  try { imager.output.disconnect(limiter.input); } catch {}
  try { imager.output.disconnect(rack.input); } catch {}
  imager.output.connect(rack.input);
  try { rack.output.disconnect(limiter.input); } catch {}
  rack.output.connect(limiter.input);
}

/**
 * Build an offline copy of the master rack with the live state.
 * @returns {MasterDspRack}
 */
export function createOfflineMasterDsp(ctx, engine) {
  const state = engine && engine.masterDsp ? engine.masterDsp.getState() : null;
  return new MasterDspRack(ctx, state);
}
