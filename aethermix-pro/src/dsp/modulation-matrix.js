/**
 * AetherMix Pro v2.5 (V25-4) — Tempo-Synced LFO & Envelope Follower Modulation Matrix
 * Routes tempo-synced LFOs (sine/triangle/saw/square/S&H) and audio envelope followers
 * to any insert or master parameter with bipolar depth & strict range clamping.
 */

const DIVISION_BEATS = Object.freeze({
  "1/16": 0.25,
  "1/8T": 1 / 3,
  "1/8": 0.5,
  "1/8D": 0.75,
  "1/4": 1,
  "1/4D": 1.5,
  "1/2": 2,
  "1bar": 4,
  "2bars": 8,
  "4bars": 16
});

/** Convert BPM + rhythmic division into frequency in Hz. */
export function divisionToHz(bpm = 120, division = "1/4") {
  const safeBpm = Math.max(20, Math.min(300, Number(bpm) || 120));
  const beats = DIVISION_BEATS[division] || 1;
  return (safeBpm / 60) / beats;
}

/** Evaluate normalized LFO waveform in [-1, +1] for phase in [0, 1). */
export function evaluateLfo(waveform = "sine", phase = 0) {
  const p = ((phase % 1) + 1) % 1;
  switch (waveform) {
    case "triangle": return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
    case "saw": return 2 * p - 1;
    case "square": return p < 0.5 ? 1 : -1;
    case "sh": {
      const step = Math.floor(p * 8);
      const hash = Math.sin(step * 12.9898 + 78.233) * 43758.5453;
      return (hash - Math.floor(hash)) * 2 - 1;
    }
    case "sine":
    default:
      return Math.sin(2 * Math.PI * p);
  }
}

export class EnvelopeFollower {
  constructor(sampleRate = 48000, opts = {}) {
    this.sampleRate = sampleRate || 48000;
    this.attackMs = Math.max(0.5, Number(opts.attackMs) || 5);
    this.releaseMs = Math.max(5, Number(opts.releaseMs) || 80);
    this.sensitivity = Math.max(0.1, Number(opts.sensitivity) || 1.0);
    this.env = 0;
  }

  processBlock(samples) {
    if (!samples || samples.length === 0) return this.env;
    const aC = Math.exp(-1 / ((this.attackMs * 0.001) * this.sampleRate));
    const rC = Math.exp(-1 / ((this.releaseMs * 0.001) * this.sampleRate));
    let e = this.env;
    for (let i = 0; i < samples.length; i++) {
      const v = Math.min(1, Math.abs(samples[i]) * this.sensitivity);
      e = v > e ? aC * e + (1 - aC) * v : rC * e + (1 - rC) * v;
    }
    this.env = e;
    return e;
  }

  reset() { this.env = 0; }
}

export class ModulationMatrix {
  constructor({ bpm = 120, sampleRate = 48000 } = {}) {
    this.bpm = bpm;
    this.sampleRate = sampleRate;
    this.lfos = {
      lfo1: { waveform: "sine", division: "1/4", phaseOffset: 0 },
      lfo2: { waveform: "triangle", division: "1bar", phaseOffset: 0 }
    };
    this.env1 = new EnvelopeFollower(sampleRate);
    this._routes = [];
    this._nextId = 1;
  }

  configureLfo(id, cfg) {
    if (!this.lfos[id]) throw new RangeError("Unknown LFO: " + id);
    this.lfos[id] = { ...this.lfos[id], ...cfg };
  }

  addRoute(cfg) {
    if (!cfg || !cfg.source || !cfg.targetPath) throw new RangeError("Route requires source and targetPath.");
    const r = {
      id: "mod-" + this._nextId++,
      source: String(cfg.source),
      targetPath: String(cfg.targetPath),
      baseValue: Number(cfg.baseValue) || 0,
      min: typeof cfg.min === "number" ? cfg.min : -Infinity,
      max: typeof cfg.max === "number" ? cfg.max : Infinity,
      depth: Math.max(-1, Math.min(1, typeof cfg.depth === "number" ? cfg.depth : 0.25)),
      enabled: cfg.enabled !== false
    };
    this._routes.push(r);
    return r;
  }

  removeRoute(id) {
    this._routes = this._routes.filter((r) => r.id !== id);
  }

  listRoutes() {
    return this._routes.map((r) => ({ ...r }));
  }

  evaluate(timeSec = 0, audioSamples = null, bpmOverride = null) {
    const bpm = bpmOverride || this.bpm;
    const sources = {};
    for (const [id, lfo] of Object.entries(this.lfos)) {
      const hz = divisionToHz(bpm, lfo.division);
      sources[id] = evaluateLfo(lfo.waveform, timeSec * hz + (lfo.phaseOffset || 0));
    }
    sources.env1 = audioSamples ? this.env1.processBlock(audioSamples) : this.env1.env;

    const targets = {};
    for (const r of this._routes) {
      if (!r.enabled) continue;
      const mod = sources[r.source] ?? 0;
      const span = Number.isFinite(r.max - r.min) ? (r.max - r.min) : 1;
      const raw = r.baseValue + r.depth * mod * span;
      targets[r.targetPath] = Number(Math.max(r.min, Math.min(r.max, raw)).toFixed(4));
    }
    return { sources, targets };
  }
}
