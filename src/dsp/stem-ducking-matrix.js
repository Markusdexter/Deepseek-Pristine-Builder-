/**
 * AetherMix Pro v2.4 (V24-2) — Stem-Aware Bus Glue & Sidechain Ducking Matrix
 * Routes detector stems (kick, vocal, snare, etc.) to target buses with an auditionable
 * sidechain filter (HP/LP/BP) and soft-knee envelope-following ducking / bus glue.
 */

function biquadCoeffs(type, freqHz, q, sr) {
  const f = Math.max(20, Math.min(sr * 0.45, Number(freqHz) || 200));
  const Q = Math.max(0.25, Math.min(12, Number(q) || 0.707));
  const w0 = (2 * Math.PI * f) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (type === "hp") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === "lp") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === "bp") {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * Filter a mono sidechain detector key signal.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {{ type?: "off"|"hp"|"lp"|"bp", freqHz?: number, q?: number }} [opts]
 * @returns {Float32Array}
 */
export function filterSidechainKey(samples, sampleRate = 48000, opts = {}) {
  const type = opts.type || "off";
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (type === "off") return Float32Array.from(samples);
  const c = biquadCoeffs(type, opts.freqHz ?? 200, opts.q ?? 0.707, sampleRate);
  const out = new Float32Array(samples.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    out[i] = y;
  }
  return out;
}

/**
 * Apply one sidechain ducking / bus-glue route from keySamples onto targetSamples.
 * @param {Float32Array} targetSamples
 * @param {Float32Array} keySamples
 * @param {number} [sampleRate=48000]
 * @param {object} [opts]
 */
export function processDuckingRoute(targetSamples, keySamples, sampleRate = 48000, opts = {}) {
  const n = targetSamples ? targetSamples.length : 0;
  if (n === 0) return { output: new Float32Array(0), sidechainKey: new Float32Array(0), maxGrDb: 0 };

  const scKey = filterSidechainKey(keySamples || new Float32Array(n), sampleRate, {
    type: opts.scFilterType || "off",
    freqHz: opts.scFilterFreqHz ?? 200,
    q: opts.scFilterQ ?? 0.707
  });

  if (opts.auditionSidechain) {
    return { output: Float32Array.from(scKey.subarray(0, n)), sidechainKey: scKey, maxGrDb: 0 };
  }

  const thresholdDb = typeof opts.thresholdDb === "number" ? opts.thresholdDb : -18;
  const ratio = Math.max(1, Number(opts.ratio) || 4);
  const depthDb = Math.max(0, Math.min(36, typeof opts.depthDb === "number" ? opts.depthDb : 12));
  const attackMs = Math.max(0.1, Number(opts.attackMs) || 5);
  const releaseMs = Math.max(5, Number(opts.releaseMs) || 80);
  const makeupGain = Math.pow(10, (Number(opts.makeupDb) || 0) / 20);

  const aCoeff = Math.exp(-1 / ((attackMs * 0.001) * sampleRate));
  const rCoeff = Math.exp(-1 / ((releaseMs * 0.001) * sampleRate));
  const out = new Float32Array(n);
  let env = 0;
  let maxGrDb = 0;

  for (let i = 0; i < n; i++) {
    const k = i < scKey.length ? Math.abs(scKey[i]) : 0;
    env = k > env ? aCoeff * env + (1 - aCoeff) * k : rCoeff * env + (1 - rCoeff) * k;
    const envDb = env > 1e-7 ? 20 * Math.log10(env) : -140;
    let grDb = 0;
    if (envDb > thresholdDb) {
      grDb = Math.min(depthDb, (envDb - thresholdDb) * (1 - 1 / ratio));
    }
    if (grDb > maxGrDb) maxGrDb = grDb;
    const g = Math.pow(10, -grDb / 20) * makeupGain;
    out[i] = targetSamples[i] * g;
  }

  return { output: out, sidechainKey: scKey, maxGrDb: Number(maxGrDb.toFixed(2)) };
}

/**
 * Multi-route Stem-Aware Bus Glue & Sidechain Ducking Matrix controller.
 */
export class StemDuckingMatrix {
  constructor() {
    this._routes = [];
    this._nextId = 1;
  }

  addRoute(cfg = {}) {
    const sourceId = String(cfg.sourceId || "").trim();
    const targetId = String(cfg.targetId || "").trim();
    if (!sourceId || !targetId) throw new RangeError("Both sourceId and targetId are required.");
    if (sourceId === targetId) throw new RangeError("Self-loop sidechain routing is not permitted.");
    const route = {
      id: "sc-" + this._nextId++,
      sourceId,
      targetId,
      thresholdDb: typeof cfg.thresholdDb === "number" ? cfg.thresholdDb : -18,
      ratio: Math.max(1, Number(cfg.ratio) || 4),
      attackMs: Math.max(0.1, Number(cfg.attackMs) || 5),
      releaseMs: Math.max(5, Number(cfg.releaseMs) || 80),
      depthDb: Math.max(0, Math.min(36, typeof cfg.depthDb === "number" ? cfg.depthDb : 12)),
      scFilterType: cfg.scFilterType || "off",
      scFilterFreqHz: Number(cfg.scFilterFreqHz) || 200,
      scFilterQ: Number(cfg.scFilterQ) || 0.707,
      auditionSidechain: Boolean(cfg.auditionSidechain),
      enabled: cfg.enabled !== false
    };
    this._routes.push(route);
    return route;
  }

  removeRoute(id) {
    this._routes = this._routes.filter((r) => r.id !== id);
  }

  listRoutes() {
    return this._routes.map((r) => ({ ...r }));
  }

  processStemBuffers(stemBuffers, sampleRate = 48000) {
    const outputs = {};
    for (const [k, v] of Object.entries(stemBuffers || {})) {
      outputs[k] = Float32Array.from(v);
    }
    const gainReductionDbByRoute = {};
    for (const r of this._routes) {
      if (!r.enabled) continue;
      const keyBuf = stemBuffers[r.sourceId];
      const tgtBuf = outputs[r.targetId];
      if (!keyBuf || !tgtBuf) continue;
      const res = processDuckingRoute(tgtBuf, keyBuf, sampleRate, r);
      outputs[r.targetId] = res.output;
      gainReductionDbByRoute[r.id] = res.maxGrDb;
    }
    return { outputs, gainReductionDbByRoute };
  }
}
