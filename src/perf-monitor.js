/**
 * AetherMix Pro — Performance Monitor (v1.3 platform)
 *
 *  - DSP/CPU load meter: prefers AudioContext.renderCapacity (Chrome 115+), falls back to the
 *    render-quantum timing worklet (src/worklets/cpu-meter-processor.js), then to "n/a".
 *  - Frame pacing stats for the visualizer loop (FPS, hidden-tab throttling awareness).
 *  - Latency / buffer preference (latencyHint) applied on the next page load, plus live
 *    baseLatency / outputLatency readout.
 */

export const LATENCY_HINTS = ["interactive", "balanced", "playback"];
const LATENCY_KEY = "aethermix.latencyHint";

export function getStoredLatencyHint() {
  try {
    const v = localStorage.getItem(LATENCY_KEY);
    return LATENCY_HINTS.includes(v) ? v : "interactive";
  } catch {
    return "interactive";
  }
}

export function storeLatencyHint(hint) {
  if (!LATENCY_HINTS.includes(hint)) return false;
  try { localStorage.setItem(LATENCY_KEY, hint); return true; } catch { return false; }
}

export class PerfMonitor {
  /** @param {import("./audio-engine.js").AudioEngine} engine */
  constructor(engine) {
    this.engine = engine;
    this.source = "none";
    this.load = 0; // 0..1 average render load
    this.peakLoad = 0;
    this.underruns = 0;
    this.workletNode = null;
    this.updatedAt = 0;
    this.frames = 0;
    this.fps = 0;
    this._fpsWindowStart = 0;
    this._fpsFrames = 0;
    this._started = false;
  }

  /** Lazily attach the load measurement (called once the context exists). */
  async start() {
    if (this._started) return this.source;
    const ctx = this.engine.ctx;
    if (!ctx) return this.source;
    this._started = true;

    if (ctx.renderCapacity && typeof ctx.renderCapacity.start === "function") {
      try {
        ctx.renderCapacity.addEventListener("update", (ev) => {
          this.load = Math.max(0, Math.min(1, ev.averageLoad || 0));
          this.peakLoad = Math.max(this.peakLoad, ev.peakLoad || 0);
          this.underruns = ev.underrunRatio ? Math.round(ev.underrunRatio * 1000) / 10 : this.underruns;
          this.updatedAt = performance.now();
        });
        ctx.renderCapacity.start({ updateInterval: 0.5 });
        this.source = "renderCapacity";
        return this.source;
      } catch (err) {
        console.warn("AetherMix: renderCapacity unavailable, trying timing worklet.", err);
      }
    }

    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      try {
        const url = new URL("./worklets/cpu-meter-processor.js", import.meta.url);
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, "aethermix-cpu-meter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        node.port.onmessage = (ev) => {
          const d = ev.data;
          if (!d || d.type !== "cpu") return;
          // Busy fraction of the meter callback (calibration spin included), smoothed.
          const busy = Math.max(0, (d.callbackMs || 0) / d.quantumMs);
          // Scheduling lateness: healthy delivery ~= nominal quantum period.
          const lateness = Math.max(0, d.avgPeriodMs / d.quantumMs - 1);
          const inst = Math.min(1, Math.max(busy, lateness));
          this.load = this.updatedAt ? this.load * 0.6 + inst * 0.4 : inst;
          this.rawLoad = inst;
          this.clock = d.clock;
          this.peakLoad = Math.max(this.peakLoad * 0.98, this.load);
          this.updatedAt = performance.now();
        };
        // Tap the monitor bus; route through a muted gain so the meter never changes the sound.
        const mute = ctx.createGain();
        mute.gain.value = 0;
        (this.engine.monitorBus || this.engine.masterGain || ctx.destination).connect(node);
        node.connect(mute);
        mute.connect(ctx.destination);
        this.workletNode = node;
        this.source = "worklet-timing";
        return this.source;
      } catch (err) {
        console.warn("AetherMix: CPU timing worklet unavailable.", err);
      }
    }
    this.source = "unavailable";
    return this.source;
  }

  /** Count visualizer frames; call once per animation frame. */
  tickFrame(now = performance.now()) {
    this.frames++;
    this._fpsFrames++;
    if (!this._fpsWindowStart) this._fpsWindowStart = now;
    const elapsed = now - this._fpsWindowStart;
    if (elapsed >= 1000) {
      this.fps = (this._fpsFrames * 1000) / elapsed;
      this._fpsFrames = 0;
      this._fpsWindowStart = now;
    }
  }

  getLatencyInfo() {
    const ctx = this.engine.ctx;
    return {
      hint: getStoredLatencyHint(),
      sampleRate: ctx ? ctx.sampleRate : 0,
      baseLatencyMs: ctx && Number.isFinite(ctx.baseLatency) ? ctx.baseLatency * 1000 : null,
      outputLatencyMs: ctx && Number.isFinite(ctx.outputLatency) ? ctx.outputLatency * 1000 : null,
      state: ctx ? ctx.state : "none"
    };
  }

  snapshot() {
    return {
      source: this.source,
      load: this.load,
      peakLoad: this.peakLoad,
      underruns: this.underruns,
      fps: this.fps,
      updatedAt: this.updatedAt,
      hidden: typeof document !== "undefined" ? document.hidden : false,
      ...this.getLatencyInfo()
    };
  }
}

/**
 * Throttle requestAnimationFrame callbacks while the tab is hidden. Browsers already pause rAF in
 * background tabs; this additionally coalesces callbacks so that when the tab becomes visible the
 * visualizers resume with a single frame instead of a burst, and exposes counters for diagnostics.
 * Returns an uninstall function.
 */
export function installHiddenTabThrottle() {
  if (typeof window === "undefined" || window.__aethermixRafPatched) return () => {};
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const pending = new Map();
  let nextId = 1;
  window.__aethermixRafPatched = true;
  window.__aethermixRafStats = { deferred: 0, resumed: 0 };

  window.requestAnimationFrame = (cb) => {
    if (typeof document !== "undefined" && document.hidden) {
      const id = -(nextId++);
      pending.set(id, cb);
      window.__aethermixRafStats.deferred++;
      return id;
    }
    return nativeRaf(cb);
  };
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  window.cancelAnimationFrame = (id) => {
    if (id < 0) { pending.delete(id); return; }
    nativeCancel(id);
  };
  const onVis = () => {
    if (document.hidden || pending.size === 0) return;
    const cbs = Array.from(pending.values());
    pending.clear();
    window.__aethermixRafStats.resumed += cbs.length;
    nativeRaf((t) => { for (const cb of cbs) cb(t); });
  };
  document.addEventListener("visibilitychange", onVis);
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.requestAnimationFrame = nativeRaf;
    window.cancelAnimationFrame = nativeCancel;
    window.__aethermixRafPatched = false;
  };
}
