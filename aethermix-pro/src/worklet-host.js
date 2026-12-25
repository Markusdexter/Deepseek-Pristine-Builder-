/**
 * AetherMix Pro — AudioWorklet Host
 *
 * Loads the limiter and meter worklets into a BaseAudioContext and provides node wrappers
 * whose public API mirrors the existing TruePeakLimiter (input/output, setParams,
 * getState/setState, getGainReduction), so the engine can swap implementations
 * transparently and fall back to the DynamicsCompressor-based limiter when
 * AudioWorklet is unavailable or fails to load.
 */

import { TruePeakLimiter } from "./effects.js";

const modulePromises = new WeakMap();

/**
 * Load both worklet modules into a context (once per context).
 * @param {BaseAudioContext} ctx
 * @returns {Promise<boolean>} true if loaded
 */
export function loadWorkletModules(ctx) {
  if (!ctx || !ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return Promise.resolve(false);
  if (modulePromises.has(ctx)) return modulePromises.get(ctx);
  const lim = new URL("./worklets/limiter-processor.js", import.meta.url);
  const met = new URL("./worklets/meter-processor.js", import.meta.url);
  const p = Promise.all([ctx.audioWorklet.addModule(lim), ctx.audioWorklet.addModule(met)])
    .then(() => true)
    .catch((err) => {
      console.warn("AetherMix: AudioWorklet modules failed to load, using fallback DSP.", err);
      return false;
    });
  modulePromises.set(ctx, p);
  return p;
}

/**
 * Lookahead brickwall limiter backed by the AudioWorklet.
 * API-compatible with TruePeakLimiter.
 */
export class WorkletLookaheadLimiter {
  /**
   * @param {BaseAudioContext} ctx
   * @param {{ lookaheadMs?: number }} [opts]
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.kind = "worklet-lookahead";
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;

    this.driveDb = 0;
    this.ceilingDb = -1.0;
    this.release = 0.08;
    this._gr = 0;

    this.node = new AudioWorkletNode(ctx, "aethermix-lookahead-limiter", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: { lookaheadMs: opts.lookaheadMs || 3.0 }
    });
    this.node.port.onmessage = (e) => {
      if (e.data && e.data.type === "gr") this._gr = e.data.grDb;
    };
    this.latencyMs = opts.lookaheadMs || 3.0;
    this._applyParams();
    this.input.connect(this.node);
    this.node.connect(this.output);
  }

  _setParam(name, value) {
    const p = this.node.parameters.get(name);
    if (p) p.setTargetAtTime(value, this.ctx.currentTime, 0.005);
  }

  _applyParams() {
    this._setParam("driveDb", this.driveDb);
    this._setParam("ceilingDb", this.ceilingDb);
    this._setParam("releaseMs", this.release * 1000);
    this._setParam("bypass", this.bypass ? 1 : 0);
  }

  setParams({ driveDb, ceilingDb, release, bypass }) {
    if (typeof driveDb === "number") this.driveDb = Math.max(-12, Math.min(18, driveDb));
    if (typeof ceilingDb === "number") this.ceilingDb = Math.max(-6, Math.min(-0.1, ceilingDb));
    if (typeof release === "number") this.release = Math.max(0.01, Math.min(1.0, release));
    if (typeof bypass === "boolean") this.bypass = bypass;
    this._applyParams();
  }

  getGainReduction() {
    return this.bypass ? 0 : this._gr;
  }

  getState() {
    return { bypass: this.bypass, driveDb: this.driveDb, ceilingDb: this.ceilingDb, release: this.release };
  }

  setState(state) {
    if (state) this.setParams(state);
  }

  dispose() {
    try { this.input.disconnect(); } catch {}
    try { this.node.disconnect(); } catch {}
    try { this.node.port.close(); } catch {}
  }
}

/**
 * Create the best available limiter for a context.
 * @returns {Promise<WorkletLookaheadLimiter | TruePeakLimiter>}
 */
export async function createLimiter(ctx) {
  const ok = await loadWorkletModules(ctx);
  if (ok) {
    try {
      return new WorkletLookaheadLimiter(ctx);
    } catch (err) {
      console.warn("AetherMix: could not create worklet limiter, falling back.", err);
    }
  }
  const fallback = new TruePeakLimiter(ctx);
  fallback.kind = "dynamics-fallback";
  return fallback;
}

/**
 * Live BS.1770 meter node host. Connect the signal to "tap"; the node has no audible output.
 */
export class WorkletMeter {
  constructor(ctx) {
    this.ctx = ctx;
    this.node = new AudioWorkletNode(ctx, "aethermix-bs1770-meter", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit"
    });
    this.tap = this.node;
    this.latest = null;
    this.node.port.onmessage = (e) => {
      if (e.data && e.data.type === "meter") this.latest = e.data;
    };
    // Keep the node pulled by the graph without producing sound.
    this._silent = ctx.createGain();
    this._silent.gain.value = 0;
    this.node.connect(this._silent);
    this._silent.connect(ctx.destination);
  }

  reset() {
    this.node.port.postMessage({ type: "reset" });
    this.latest = null;
  }

  /** @returns {object|null} latest meter frame */
  read() {
    return this.latest;
  }
}

/**
 * Replace an engine limiter instance in-place, preserving state and connections.
 * Chain position: imager.output -> limiter.input ; limiter.output -> masterGain.
 */
export function swapLimiter(engine, newLimiter) {
  const old = engine.masterLimiter;
  if (!old || old === newLimiter) return;
  const state = old.getState();
  newLimiter.setState(state);
  try { engine.masterImager.output.disconnect(old.input); } catch {}
  try { old.output.disconnect(engine.masterGain); } catch {}
  try { old.input.disconnect(); } catch {}
  try { old.output.disconnect(); } catch {}
  engine.masterImager.output.connect(newLimiter.input);
  newLimiter.output.connect(engine.masterGain);
  if (typeof old.dispose === "function") old.dispose();
  engine.masterLimiter = newLimiter;
}
