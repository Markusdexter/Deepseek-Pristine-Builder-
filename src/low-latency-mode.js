/**
 * AetherMix Pro v2.3 Milestone 2 (V23-2) — Zero-Latency / Low-Latency
 * Live Monitoring Mode Controller.
 */

const KNOWN_TYPE_LATENCY = Object.freeze({
  linphaseeq: 63,
  specproc: 512,
  clipper: 15,
});

function getInsertLatency(ins) {
  if (!ins) return 0;
  const p = ins.processor;
  if (p && Number.isFinite(p.latencySamples)) return p.latencySamples;
  if (typeof p?.getLatencySamples === "function") return p.getLatencySamples();
  return KNOWN_TYPE_LATENCY[ins.type] || 0;
}

function isInsertBypassed(ins) {
  const p = ins?.processor;
  if (!p) return false;
  if (typeof p.bypass === "boolean") return p.bypass;
  if (typeof p.getParams === "function") return Boolean(p.getParams()?.bypass);
  return false;
}

function setInsertBypass(ins, bypassed) {
  const p = ins?.processor;
  if (!p) return;
  if (typeof p.setBypass === "function") p.setBypass(Boolean(bypassed));
  else if (typeof p.setParams === "function") p.setParams({ bypass: Boolean(bypassed) });
  else p.bypass = Boolean(bypassed);
}

export class LowLatencyController {
  constructor(engine, opts = {}) {
    this.engine = engine;
    this.maxLatencySamples = Math.max(0, Math.round(Number(opts.maxLatencySamples ?? 16)));
    this.enabled = false;
    this._saved = []; // [{ trackId, insert, prevBypass, latencySamples }]
  }

  setThreshold(samples) {
    this.maxLatencySamples = Math.max(0, Math.round(Number(samples) || 0));
    if (this.enabled) {
      this.disable();
      return this.enable();
    }
    return this.getStatus();
  }

  enable() {
    if (this.enabled) return this.getStatus();
    this._saved = [];
    let savedLatencySamples = 0;
    for (const tr of this.engine?.tracks || []) {
      for (const ins of tr.inserts || []) {
        const lat = getInsertLatency(ins);
        const alreadyByp = isInsertBypassed(ins);
        if (lat > this.maxLatencySamples && !alreadyByp) {
          this._saved.push({ trackId: tr.id, insert: ins, type: ins.type, prevBypass: false, latencySamples: lat });
          setInsertBypass(ins, true);
          savedLatencySamples += lat;
        }
      }
    }
    this.enabled = true;
    const sr = this.engine?.ctx?.sampleRate || 48000;
    return {
      enabled: true,
      bypassedCount: this._saved.length,
      savedLatencySamples,
      savedMs: Number(((savedLatencySamples / sr) * 1000).toFixed(2)),
      items: this._saved.map((s) => ({ trackId: s.trackId, type: s.type, latencySamples: s.latencySamples })),
    };
  }

  disable() {
    if (!this.enabled) return this.getStatus();
    let restoredCount = 0;
    for (const entry of this._saved) {
      setInsertBypass(entry.insert, entry.prevBypass);
      restoredCount++;
    }
    this._saved = [];
    this.enabled = false;
    return { enabled: false, restoredCount, bypassedCount: 0, savedLatencySamples: 0, savedMs: 0 };
  }

  toggle() {
    return this.enabled ? this.disable() : this.enable();
  }

  getStatus() {
    const sr = this.engine?.ctx?.sampleRate || 48000;
    const savedLatencySamples = this._saved.reduce((s, e) => s + e.latencySamples, 0);
    return {
      enabled: this.enabled,
      maxLatencySamples: this.maxLatencySamples,
      bypassedCount: this._saved.length,
      savedLatencySamples,
      savedMs: Number(((savedLatencySamples / sr) * 1000).toFixed(2)),
    };
  }
}
