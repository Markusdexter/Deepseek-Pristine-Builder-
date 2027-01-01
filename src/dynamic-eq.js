/**
 * AetherMix Pro v1.3 — Interactive & Dynamic EQ engine integration.
 *
 * Upgrades every ParametricEQ instance the engine creates (master EQ and per-track EQ inserts,
 * live and offline) into a v1.3 EQ:
 *   - arbitrary band count (add / remove), bell, low/high shelf, low/high cut at 12/24/48 dB/oct,
 *     notch and band-pass, per-band bypass and solo audition,
 *   - dynamic bands (threshold, ratio, attack, release, signed range),
 *   - processing by an AudioWorklet running EqDspCore, with a ScriptProcessorNode fallback that
 *     runs the same core on the main thread.
 *
 * The original ParametricEQ keeps its public API (bandConfigs, setBand, setBypass, getState,
 * setState, getFrequencyResponseDb), so presets, sessions, undo/redo, the assistant and
 * reference matching keep working unchanged. Older sessions load because missing v1.3 fields
 * are filled with defaults.
 *
 * The audio-engine calls eqRuntime.attach() when it creates an EQ and awaits
 * eqRuntime.prepareContext() before an offline render starts, so the worklet is in place
 * before rendering (dynamic EQ therefore renders into exports).
 */

import { ParametricEQ } from "./effects.js";
import {
  EqDspCore,
  normalizeBand,
  eqResponseDb,
  bandResponseDb,
  MAX_EQ_BANDS
} from "./eq-dsp.js";

const modulePromises = new WeakMap();

/** Load the dynamic EQ worklet module into a context once. */
export function loadDynamicEqWorklet(ctx) {
  if (!ctx || !ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return Promise.resolve(false);
  if (modulePromises.has(ctx)) return modulePromises.get(ctx);
  const url = new URL("./worklets/dynamic-eq-processor.js", import.meta.url);
  const p = ctx.audioWorklet.addModule(url).then(() => true).catch((err) => {
    console.warn("AetherMix: dynamic EQ worklet failed to load, using ScriptProcessor fallback.", err);
    return false;
  });
  modulePromises.set(ctx, p);
  return p;
}

/** Registry + lifecycle for upgraded EQ instances. */
class EqRuntime {
  constructor() {
    /** @type {Map<BaseAudioContext, Set<ParametricEQ>>} */
    this.byContext = new Map();
    this.instances = new Set();
    this.listeners = new Set();
    this.kind = "pending";
  }

  onChange(fn) { this.listeners.add(fn); }
  _emit(eq) { for (const fn of this.listeners) { try { fn(eq); } catch (e) { console.error(e); } } }

  /**
   * Upgrade a ParametricEQ instance (idempotent).
   * @param {ParametricEQ} eq
   */
  attach(eq) {
    if (!eq || eq._v13) return eq;
    const up = new UpgradedEq(eq);
    eq._v13 = up;
    // v1.8 QA: removing an EQ insert must stop its dynamic-EQ AudioWorklet and drop registry references.
    if (typeof eq.dispose !== "function") {
      eq.dispose = () => {
        const node = up.node;
        if (node) {
          try { node.port.postMessage({ type: "dispose" }); } catch {}
          try { node.disconnect(); } catch {}
          up.node = null;
        }
        try { eq.input.disconnect(); } catch {}
        try { eq.output.disconnect(); } catch {}
        this.instances.delete(eq);
        const set = this.byContext.get(eq.ctx);
        if (set) { set.delete(eq); if (set.size === 0) this.byContext.delete(eq.ctx); }
      };
    }
    this.instances.add(eq);
    if (!this.byContext.has(eq.ctx)) this.byContext.set(eq.ctx, new Set());
    this.byContext.get(eq.ctx).add(eq);
    up.start();
    return eq;
  }

  /**
   * Ensure all upgraded EQs of a context have their processor connected.
   * Called before offline rendering starts.
   * @param {BaseAudioContext} ctx
   */
  async prepareContext(ctx) {
    const set = this.byContext.get(ctx);
    if (!set) return;
    await Promise.all([...set].map((eq) => eq._v13 && eq._v13.ready));
  }

  /** Describe which DSP backend an EQ uses. */
  backendOf(eq) {
    return eq && eq._v13 ? eq._v13.backend : "legacy";
  }
}

export const eqRuntime = new EqRuntime();

/**
 * Controller attached to one ParametricEQ instance. Owns the band model and the processor node.
 */
class UpgradedEq {
  constructor(eq) {
    this.eq = eq;
    this.ctx = eq.ctx;
    this.backend = "legacy";
    this.node = null;
    this.core = null; // fallback core
    this.dynDeltas = new Float32Array(eq.bandConfigs.length);
    this.detLevels = new Float32Array(eq.bandConfigs.length);
    this.bands = eq.bandConfigs.map((b, i) => normalizeBand(b, i));
    this.ready = null;
    this._installApi();
    this._syncBandConfigs();
  }

  /* ---------------- public API overrides ---------------- */

  _installApi() {
    const eq = this.eq;
    const up = this;

    eq.setBand = function (index, patch) {
      if (index < 0 || index >= up.bands.length || !patch) return;
      up.bands[index] = normalizeBand({ ...up.bands[index], ...patch, dyn: { ...up.bands[index].dyn, ...(patch.dyn || {}) } }, index);
      // Keep legacy callers' object identity semantics: bandConfigs entries are replaced in place.
      up._syncBandConfigs();
      up.pushConfig();
    };

    eq.setBypass = function (bypass) {
      eq.bypass = Boolean(bypass);
      up.pushConfig();
    };

    eq.getState = function () {
      return {
        bypass: eq.bypass,
        bands: up.bands.map((b) => ({ ...b, dyn: { ...b.dyn } })),
        v13: true
      };
    };

    eq.setState = function (state) {
      if (!state) return;
      if (Array.isArray(state.bands)) {
        up.bands = state.bands.slice(0, MAX_EQ_BANDS).map((b, i) => normalizeBand(b, i));
        up._syncBandConfigs();
      }
      if (typeof state.bypass === "boolean") eq.bypass = state.bypass;
      up.pushConfig();
    };

    eq.getFrequencyResponseDb = function (frequencies) {
      const out = new Float32Array(frequencies.length);
      const st = eq.getState();
      const sr = up.ctx.sampleRate;
      for (let i = 0; i < frequencies.length; i++) out[i] = eqResponseDb(st, frequencies[i], sr, up.dynDeltas);
      return out;
    };

    /** v1.3: add a band. Returns the new band index, or -1 if the limit is reached. */
    eq.addBand = function (band, index) {
      if (up.bands.length >= MAX_EQ_BANDS) return -1;
      const nb = normalizeBand(band || {}, up.bands.length);
      const at = typeof index === "number" ? Math.max(0, Math.min(up.bands.length, index)) : up.bands.length;
      up.bands.splice(at, 0, nb);
      up._syncBandConfigs();
      up.pushConfig();
      return at;
    };

    /** v1.3: remove a band by index. */
    eq.removeBand = function (index) {
      if (index < 0 || index >= up.bands.length) return false;
      up.bands.splice(index, 1);
      up._syncBandConfigs();
      up.pushConfig();
      return true;
    };

    /** v1.3: magnitude response (dB) of one band alone, using its current dynamic offset. */
    eq.getBandResponseDb = function (index, frequencies, useDynamic = true) {
      const out = new Float32Array(frequencies.length);
      const b = up.bands[index];
      if (!b) return out;
      const d = useDynamic && b.dyn.enabled ? (up.dynDeltas[index] || 0) : 0;
      for (let i = 0; i < frequencies.length; i++) out[i] = bandResponseDb(b, frequencies[i], up.ctx.sampleRate, b.gain + d);
      return out;
    };

    eq.getDynamicDeltas = function () { return up.dynDeltas; };
    eq.getDetectorLevels = function () { return up.detLevels; };
    eq.getEqBackend = function () { return up.backend; };

    /** v1.3 integration: expose AudioParam for automation lanes (worklet a-rate param or legacy biquad). */
    eq.getAutomationParam = function (band, kind) {
      if (up.backend === "worklet" && up.node && up.node.parameters) {
        return up.node.parameters.get((kind === "freq" ? "f" : "g") + band) || null;
      }
      const f = eq.filters && eq.filters[band];
      return f ? (kind === "freq" ? f.frequency : f.gain) : null;
    };
  }

  /** Mirror the v1.3 band model into eq.bandConfigs (legacy readers use name/type/frequency/gain/Q/enabled). */
  _syncBandConfigs() {
    const cfg = this.eq.bandConfigs;
    cfg.length = 0;
    this.bands.forEach((b) => cfg.push({ ...b, dyn: { ...b.dyn } }));
    if (this.dynDeltas.length !== this.bands.length) {
      const nd = new Float32Array(this.bands.length);
      const nl = new Float32Array(this.bands.length);
      for (let i = 0; i < Math.min(nd.length, this.dynDeltas.length); i++) { nd[i] = this.dynDeltas[i]; nl[i] = this.detLevels[i]; }
      this.dynDeltas = nd;
      this.detLevels = nl;
    }
  }

  currentState() {
    return { bypass: this.eq.bypass, bands: this.bands };
  }

  /** Keep worklet automation AudioParams synced with static band values when edited. */
  _syncWorkletParams() {
    if (this.backend !== "worklet" || !this.node || !this.node.parameters) return;
    for (let i = 0; i < this.bands.length && i < MAX_EQ_BANDS; i++) {
      const b = this.bands[i];
      const gp = this.node.parameters.get("g" + i);
      const fp = this.node.parameters.get("f" + i);
      if (gp) gp.value = b.gain;
      if (fp) fp.value = b.frequency;
    }
  }

  pushConfig() {
    const st = this.currentState();
    if (this.backend === "worklet" && this.node) {
      this._syncWorkletParams();
      this.node.port.postMessage({ type: "config", state: st });
    } else if (this.core) {
      this.core.setConfig(st);
    }
    eqRuntime._emit(this.eq);
  }

  /* ---------------- processor setup ---------------- */

  start() {
    this.ready = this._setup();
    return this.ready;
  }

  async _setup() {
    const ok = await loadDynamicEqWorklet(this.ctx);
    if (ok) {
      try {
        this.node = new AudioWorkletNode(this.ctx, "aethermix-dynamic-eq", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: "explicit",
          processorOptions: { state: this.currentState() }
        });
        this.node.port.onmessage = (e) => {
          const m = e.data;
          if (m && m.type === "dyn") this._storeDyn(m.deltas, m.levels);
        };
        this.backend = "worklet";
        this._syncWorkletParams();
        this._rewireToProcessor(this.node);
        eqRuntime.kind = "worklet";
        return true;
      } catch (err) {
        console.warn("AetherMix: could not create dynamic EQ worklet node, using fallback.", err);
      }
    }
    this._setupFallback();
    return false;
  }

  _storeDyn(deltas, levels) {
    if (!deltas) return;
    if (this.dynDeltas.length !== this.bands.length) {
      this.dynDeltas = new Float32Array(this.bands.length);
      this.detLevels = new Float32Array(this.bands.length);
    }
    for (let i = 0; i < this.bands.length; i++) {
      this.dynDeltas[i] = typeof deltas[i] === "number" ? deltas[i] : 0;
      this.detLevels[i] = levels && typeof levels[i] === "number" ? levels[i] : -120;
    }
  }

  /** Route eq.input -> processor -> eq.output, disconnecting the legacy biquad chain. */
  _rewireToProcessor(node) {
    const eq = this.eq;
    try { eq.input.disconnect(); } catch {}
    for (const f of eq.filters || []) { try { f.disconnect(); } catch {} }
    eq.input.connect(node);
    node.connect(eq.output);
  }

  /**
   * Fallback: ScriptProcessorNode running EqDspCore on the main thread.
   * Adds one buffer of latency but keeps dynamic EQ functional (and rendered offline).
   */
  _setupFallback() {
    const ctx = this.ctx;
    if (typeof ctx.createScriptProcessor !== "function") {
      this.backend = "legacy";
      return;
    }
    this.core = new EqDspCore(ctx.sampleRate, 2);
    this.core.setConfig(this.currentState());
    const sp = ctx.createScriptProcessor(1024, 2, 2);
    const ins = [new Float32Array(1024), new Float32Array(1024)];
    const outs = [new Float32Array(1024), new Float32Array(1024)];
    sp.onaudioprocess = (e) => {
      const ib = e.inputBuffer;
      const ob = e.outputBuffer;
      const n = ob.length;
      for (let ch = 0; ch < 2; ch++) {
        const src = ib.getChannelData(Math.min(ch, ib.numberOfChannels - 1));
        ins[ch].set(src.subarray(0, n));
      }
      this.core.process(ins, outs, n);
      for (let ch = 0; ch < ob.numberOfChannels; ch++) {
        ob.getChannelData(ch).set(outs[Math.min(ch, 1)].subarray(0, n));
      }
      this._storeDyn(this.core.getDynamicDeltas(), this.core.getDetectorLevels());
    };
    this.node = sp;
    this.backend = "script-processor";
    if (eqRuntime.kind !== "worklet") eqRuntime.kind = "script-processor";
    this._rewireToProcessor(sp);
  }
}

/** Convenience: current dynamic deltas for an EQ (zeros for legacy instances). */
export function getEqDynamicDeltas(eq) {
  return eq && typeof eq.getDynamicDeltas === "function" ? eq.getDynamicDeltas() : new Float32Array(0);
}

export { ParametricEQ };
