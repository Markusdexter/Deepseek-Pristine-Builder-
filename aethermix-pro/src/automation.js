/**
 * AetherMix Pro — Automation Model (v1.3)
 *
 * Pure, DOM-free and Web-Audio-free automation data model:
 *  - AutomationLane: sorted breakpoints { id, t, v, curve } where `curve` shapes the
 *    segment LEAVING the point ("linear" | "exponential" | "hold").
 *  - Interpolation at any time t for every curve type.
 *  - Schedule building from an arbitrary start offset (used by the sample-accurate player).
 *  - AutomationStore: all lanes of a session, keyed by stable parameter keys such as
 *    "track:trk_1:volume" or "master:eq2gain", plus automation mode and serialization.
 *  - Recording helpers (thinning + punch-in/out merge) for Write / Touch / Latch modes.
 *
 * Parameter keys
 *   track:<trackId>:volume | pan | mute | sendReverb | sendDelay
 *   track:<trackId>:eq<band>gain | eq<band>freq        (band = 0..2, first EQ insert)
 *   master:volume | master:eq<band>gain                (band = 0..5) | master:limCeiling
 */

export const CURVE_TYPES = ["linear", "exponential", "hold"];
export const AUTOMATION_MODES = ["off", "read", "write", "touch", "latch"];
export const AUTOMATION_VERSION = 1;

/** Curvature constant of the "exponential" segment shape (see shapeFraction). */
export const EXP_CURVE_K = 3;

let pointSeq = 1;
function newPointId() {
  return "ap_" + (pointSeq++).toString(36) + "_" + Math.random().toString(36).slice(2, 6);
}

export function dbToGain(db) {
  if (db <= -100) return 0;
  return Math.pow(10, db / 20);
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/* ------------------------------------------------------------------ *
 * Parameter descriptors
 * ------------------------------------------------------------------ */

const TRACK_PARAMS = {
  volume: { label: "Volume", min: -60, max: 12, unit: "dB", color: "#00d2ff", decimals: 1 },
  pan: { label: "Pan", min: -1, max: 1, unit: "", color: "#facc15", decimals: 2 },
  mute: { label: "Mute", min: 0, max: 1, unit: "", color: "#ff4d6d", decimals: 0, stepped: true },
  sendReverb: { label: "Aux 1 Send (Reverb)", min: 0, max: 1, unit: "", color: "#a855f7", decimals: 2 },
  sendDelay: { label: "Aux 2 Send (Delay)", min: 0, max: 1, unit: "", color: "#2ee59d", decimals: 2 }
};

const TRACK_EQ_NAMES = ["Low", "Mid", "High"];
const MASTER_EQ_NAMES = ["HPF", "Low Shelf", "Low Mid", "High Mid", "Presence", "Air Shelf"];

/** Ordered list of automatable parameter ids for a track. */
export const TRACK_PARAM_IDS = [
  "volume", "pan", "mute", "sendReverb", "sendDelay",
  "eq0gain", "eq1gain", "eq2gain", "eq0freq", "eq1freq", "eq2freq"
];
/** Ordered list of automatable master parameter ids. */
export const MASTER_PARAM_IDS = [
  "volume", "eq0gain", "eq1gain", "eq2gain", "eq3gain", "eq4gain", "eq5gain", "limCeiling"
];

export function trackKey(trackId, param) { return "track:" + trackId + ":" + param; }
export function masterKey(param) { return "master:" + param; }

/** Parse a lane key into { scope, trackId, param }. */
export function parseKey(key) {
  const parts = String(key).split(":");
  if (parts[0] === "master") return { scope: "master", trackId: null, param: parts[1] };
  return { scope: "track", trackId: parts[1], param: parts[2] };
}

/**
 * Describe a parameter: label, range, unit, display mapping (norm <-> value) and formatting.
 * @param {string} key
 */
export function describeParam(key) {
  const { scope, param } = parseKey(key);
  let d;
  const eqMatch = /^eq(\d)(gain|freq)$/.exec(param || "");
  if (eqMatch) {
    const band = Number(eqMatch[1]);
    const names = scope === "master" ? MASTER_EQ_NAMES : TRACK_EQ_NAMES;
    if (eqMatch[2] === "gain") {
      d = { label: (names[band] || "Band " + band) + " EQ Gain", min: -18, max: 18, unit: "dB", color: "#ff9f1c", decimals: 1 };
    } else {
      d = { label: (names[band] || "Band " + band) + " EQ Freq", min: 20, max: 20000, unit: "Hz", color: "#fb923c", decimals: 0, log: true };
    }
  } else if (scope === "master" && param === "limCeiling") {
    d = { label: "Limiter Ceiling", min: -6, max: -0.1, unit: "dBTP", color: "#ff4d6d", decimals: 1 };
  } else if (scope === "master" && param === "volume") {
    d = { label: "Master Volume", min: -60, max: 12, unit: "dB", color: "#00d2ff", decimals: 1 };
  } else {
    d = TRACK_PARAMS[param] || { label: param, min: 0, max: 1, unit: "", color: "#94a3b8", decimals: 2 };
  }
  const desc = { key, scope, param, ...d };
  desc.toNorm = (v) => {
    if (desc.log) {
      const lo = Math.log(desc.min), hi = Math.log(desc.max);
      return clamp((Math.log(clamp(v, desc.min, desc.max)) - lo) / (hi - lo), 0, 1);
    }
    return clamp((v - desc.min) / (desc.max - desc.min), 0, 1);
  };
  desc.fromNorm = (n) => {
    n = clamp(n, 0, 1);
    if (desc.log) return Math.exp(Math.log(desc.min) + n * (Math.log(desc.max) - Math.log(desc.min)));
    return desc.min + n * (desc.max - desc.min);
  };
  desc.format = (v) => {
    if (desc.stepped) return v >= 0.5 ? "Muted" : "Unmuted";
    if (desc.log) return v >= 1000 ? (v / 1000).toFixed(2) + " kHz" : Math.round(v) + " Hz";
    if (param === "pan") return Math.abs(v) < 0.005 ? "C" : (v < 0 ? "L" : "R") + Math.round(Math.abs(v) * 100);
    if (param === "sendReverb" || param === "sendDelay") return Math.round(v * 100) + "%";
    return v.toFixed(desc.decimals) + (desc.unit ? " " + desc.unit : "");
  };
  return desc;
}

/* ------------------------------------------------------------------ *
 * Curve shapes
 * ------------------------------------------------------------------ */

/**
 * Map a linear segment fraction u in [0,1] through the curve shape.
 *  - linear: u
 *  - exponential: normalised exponential (slow start, fast finish), k = EXP_CURVE_K
 *  - hold: 0 until the end of the segment (step at the next point)
 */
export function shapeFraction(curve, u) {
  u = clamp(u, 0, 1);
  if (curve === "hold") return u >= 1 ? 1 : 0;
  if (curve === "exponential") {
    const k = EXP_CURVE_K;
    return (Math.exp(k * u) - 1) / (Math.exp(k) - 1);
  }
  return u;
}

/** Normalise a curve name, defaulting to linear. */
export function normalizeCurve(curve) {
  return CURVE_TYPES.includes(curve) ? curve : "linear";
}

/* ------------------------------------------------------------------ *
 * Lane
 * ------------------------------------------------------------------ */

export class AutomationLane {
  /**
   * @param {string} key parameter key
   * @param {{ visible?: boolean, points?: any[] }} [opts]
   */
  constructor(key, opts = {}) {
    this.key = key;
    this.visible = Boolean(opts.visible);
    /** @type {Array<{ id: string, t: number, v: number, curve: string }>} */
    this.points = [];
    if (Array.isArray(opts.points)) this.setPoints(opts.points);
  }

  get length() { return this.points.length; }

  /** Replace all points (sanitised + sorted). */
  setPoints(points) {
    const desc = describeParam(this.key);
    this.points = (Array.isArray(points) ? points : [])
      .filter((p) => p && Number.isFinite(Number(p.t)) && Number.isFinite(Number(p.v)))
      .map((p) => ({
        id: typeof p.id === "string" && p.id ? p.id : newPointId(),
        t: Math.max(0, Number(p.t)),
        v: desc.stepped ? (Number(p.v) >= 0.5 ? 1 : 0) : clamp(Number(p.v), desc.min, desc.max),
        curve: desc.stepped ? "hold" : normalizeCurve(p.curve)
      }))
      .sort((a, b) => a.t - b.t);
    return this;
  }

  sort() { this.points.sort((a, b) => a.t - b.t); }

  findPoint(id) { return this.points.find((p) => p.id === id) || null; }

  indexOf(id) { return this.points.findIndex((p) => p.id === id); }

  /**
   * Add a breakpoint. If a point already exists within `tolerance` seconds it is replaced.
   * @returns {{ id: string, t: number, v: number, curve: string }}
   */
  addPoint(t, v, curve = null, tolerance = 1e-4) {
    const desc = describeParam(this.key);
    t = Math.max(0, Number(t) || 0);
    v = desc.stepped ? (Number(v) >= 0.5 ? 1 : 0) : clamp(Number(v), desc.min, desc.max);
    const existing = this.points.find((p) => Math.abs(p.t - t) <= tolerance);
    if (existing) {
      existing.v = v;
      if (curve) existing.curve = desc.stepped ? "hold" : normalizeCurve(curve);
      return existing;
    }
    // Inherit the curve of the segment we split so the shape is preserved.
    let inherited = "linear";
    for (const p of this.points) if (p.t < t) inherited = p.curve;
    const pt = { id: newPointId(), t, v, curve: desc.stepped ? "hold" : normalizeCurve(curve || inherited) };
    this.points.push(pt);
    this.sort();
    return pt;
  }

  removePoint(id) {
    const i = this.indexOf(id);
    if (i === -1) return false;
    this.points.splice(i, 1);
    return true;
  }

  removePoints(ids) {
    const set = new Set(ids);
    const before = this.points.length;
    this.points = this.points.filter((p) => !set.has(p.id));
    return before - this.points.length;
  }

  /**
   * Move a point to a new time/value. Points cannot cross their neighbours
   * (kept 1 ms apart) so the ordering stays stable while dragging.
   */
  movePoint(id, t, v) {
    const i = this.indexOf(id);
    if (i === -1) return null;
    const desc = describeParam(this.key);
    const p = this.points[i];
    const lo = i > 0 ? this.points[i - 1].t + 0.001 : 0;
    const hi = i < this.points.length - 1 ? this.points[i + 1].t - 0.001 : Infinity;
    p.t = clamp(Math.max(0, Number(t) || 0), Math.min(lo, hi), Math.max(lo, hi));
    p.v = desc.stepped ? (Number(v) >= 0.5 ? 1 : 0) : clamp(Number(v), desc.min, desc.max);
    return p;
  }

  setCurve(id, curve) {
    const p = this.findPoint(id);
    if (!p) return false;
    p.curve = describeParam(this.key).stepped ? "hold" : normalizeCurve(curve);
    return true;
  }

  /** Index of the segment containing time t: -1 before first point, n-1 after last. */
  segmentIndexAt(t) {
    const pts = this.points;
    if (pts.length === 0 || t < pts[0].t) return -1;
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pts[mid].t <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Interpolated lane value at time t (parameter units). Empty lane -> null.
   * @param {number} t seconds
   */
  valueAt(t) {
    const pts = this.points;
    if (pts.length === 0) return null;
    const i = this.segmentIndexAt(t);
    if (i === -1) return pts[0].v;
    if (i >= pts.length - 1) return pts[pts.length - 1].v;
    const a = pts[i], b = pts[i + 1];
    if (t === a.t) return a.v;
    const span = b.t - a.t;
    if (span <= 0) return b.v;
    const u = (t - a.t) / span;
    return a.v + (b.v - a.v) * shapeFraction(a.curve, u);
  }

  /**
   * Build the schedule needed to reproduce this lane on an AudioParam between song times
   * `from` and `to`. Times in the result are SONG times; the caller maps them to context time.
   *
   * Each event is one of:
   *   { type: "set",   time, value }                      step to value
   *   { type: "ramp",  time, value, shape: "linear" }     ramp from the previous event to (time, value)
   *   { type: "curve", time, duration, shape, v0, v1 }    shaped segment (sample with sampleSegment)
   *
   * @returns {{ initial: number|null, events: Array<object> }}
   */
  buildSchedule(from, to = Infinity) {
    const pts = this.points;
    const events = [];
    if (pts.length === 0) return { initial: null, events };
    from = Math.max(0, from);
    const initial = this.valueAt(from);
    const pushSegment = (a, b, startT) => {
      const endT = Math.min(b.t, to);
      if (endT <= startT) return;
      const full = b.t - a.t;
      const vStart = startT === a.t ? a.v : this.valueAt(startT);
      const vEnd = endT === b.t ? b.v : this.valueAt(endT);
      if (a.curve === "hold" || full <= 0) {
        if (endT === b.t) events.push({ type: "set", time: b.t, value: b.v });
        return;
      }
      if (a.curve === "exponential") {
        events.push({ type: "curve", time: startT, duration: endT - startT, shape: "exponential", v0: vStart, v1: vEnd, segStart: a.t, segEnd: b.t, segV0: a.v, segV1: b.v });
        return;
      }
      events.push({ type: "ramp", time: endT, value: vEnd, shape: "linear", from: startT, v0: vStart });
    };

    let i = this.segmentIndexAt(from);
    if (i === -1) {
      // Before the first point: hold the first value until it.
      if (pts[0].t < to && pts[0].t > from) events.push({ type: "set", time: pts[0].t, value: pts[0].v });
      i = 0;
      if (pts[0].t >= to) return { initial, events };
    }
    for (; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (a.t >= to) break;
      const startT = Math.max(from, a.t);
      if (b.t <= from) continue;
      pushSegment(a, b, startT);
    }
    return { initial, events };
  }

  toJSON() {
    return {
      key: this.key,
      visible: this.visible,
      points: this.points.map((p) => ({
        id: p.id,
        t: Math.round(p.t * 1e6) / 1e6,
        v: Math.round(p.v * 1e6) / 1e6,
        curve: p.curve
      }))
    };
  }

  static fromJSON(data) {
    if (!data || typeof data.key !== "string") return null;
    const lane = new AutomationLane(data.key, { visible: data.visible });
    lane.setPoints(data.points);
    return lane;
  }
}

/**
 * Sample a shaped segment for setValueCurveAtTime.
 * @param {{ shape: string, duration: number, time: number, segStart: number, segEnd: number, segV0: number, segV1: number }} ev
 * @param {(v: number) => number} toParam convert parameter units to AudioParam units
 * @param {number} [rate=250] samples per second
 */
export function sampleSegment(ev, toParam = (v) => v, rate = 250) {
  const n = Math.max(2, Math.min(8192, Math.ceil(ev.duration * rate) + 1));
  const out = new Float32Array(n);
  const span = ev.segEnd - ev.segStart;
  for (let i = 0; i < n; i++) {
    const t = ev.time + (ev.duration * i) / (n - 1);
    const u = span > 0 ? clamp((t - ev.segStart) / span, 0, 1) : 1;
    const v = ev.segV0 + (ev.segV1 - ev.segV0) * shapeFraction(ev.shape, u);
    out[i] = toParam(v);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Store
 * ------------------------------------------------------------------ */

export class AutomationStore {
  constructor() {
    /** @type {Map<string, AutomationLane>} */
    this.lanes = new Map();
    /** @type {"off"|"read"|"write"|"touch"|"latch"} */
    this.mode = "read";
    this.snap = false;
    this.snapDivision = 0.25;
    this._listeners = new Set();
    this._revision = 0;
  }

  get revision() { return this._revision; }

  onChange(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }

  /** Notify listeners. `kind` is "data" for audible changes or "view" for visibility-only changes. */
  emit(kind = "data") {
    this._revision++;
    for (const fn of this._listeners) {
      try { fn(kind); } catch (err) { console.error("Automation listener failed", err); }
    }
  }

  getLane(key, create = false) {
    let lane = this.lanes.get(key);
    if (!lane && create) {
      lane = new AutomationLane(key);
      this.lanes.set(key, lane);
    }
    return lane || null;
  }

  /** Lane that actually affects playback (has points and mode is not Off). */
  activeLane(key) {
    if (this.mode === "off") return null;
    const lane = this.lanes.get(key);
    return lane && lane.points.length > 0 ? lane : null;
  }

  hasAnyActive() {
    if (this.mode === "off") return false;
    for (const lane of this.lanes.values()) if (lane.points.length > 0) return true;
    return false;
  }

  removeLane(key) {
    const had = this.lanes.delete(key);
    if (had) this.emit("data");
    return had;
  }

  setMode(mode) {
    if (!AUTOMATION_MODES.includes(mode) || mode === this.mode) return false;
    this.mode = mode;
    this.emit("mode");
    return true;
  }

  /** Keys of lanes belonging to a track (existing lanes only). */
  keysForTrack(trackId) {
    const prefix = "track:" + trackId + ":";
    return [...this.lanes.keys()].filter((k) => k.startsWith(prefix));
  }

  visibleLanesForTrack(trackId) {
    return this.keysForTrack(trackId).map((k) => this.lanes.get(k)).filter((l) => l.visible);
  }

  visibleMasterLanes() {
    return [...this.lanes.values()].filter((l) => l.visible && l.key.startsWith("master:"));
  }

  clear() {
    this.lanes.clear();
    this.emit("data");
  }

  toJSON() {
    return {
      version: AUTOMATION_VERSION,
      mode: this.mode,
      snap: this.snap,
      snapDivision: this.snapDivision,
      lanes: [...this.lanes.values()].map((l) => l.toJSON())
    };
  }

  /**
   * Load serialized automation. `null`/`undefined` resets to defaults (older sessions).
   * @param {object|null} data
   * @param {{ keyMap?: (key: string) => string|null }} [opts] optional key remapping (import by name)
   */
  fromJSON(data, opts = {}) {
    this.lanes.clear();
    if (data && typeof data === "object") {
      this.mode = AUTOMATION_MODES.includes(data.mode) ? data.mode : "read";
      if (this.mode === "write" || this.mode === "touch" || this.mode === "latch") this.mode = "read";
      this.snap = Boolean(data.snap);
      if (Number.isFinite(data.snapDivision) && data.snapDivision > 0) this.snapDivision = data.snapDivision;
      for (const ld of Array.isArray(data.lanes) ? data.lanes : []) {
        const lane = AutomationLane.fromJSON(ld);
        if (!lane) continue;
        let key = lane.key;
        if (typeof opts.keyMap === "function") {
          key = opts.keyMap(key);
          if (!key) continue;
        }
        lane.key = key;
        this.lanes.set(key, lane);
      }
    } else {
      this.mode = "read";
      this.snap = false;
    }
    this.emit("data");
  }
}

/** Attach a store to an engine (idempotent). */
export function getAutomationStore(engine) {
  if (!engine.automation) engine.automation = new AutomationStore();
  return engine.automation;
}

/* ------------------------------------------------------------------ *
 * Recording helpers (Write / Touch / Latch)
 * ------------------------------------------------------------------ */

/**
 * Thin a recorded stream of { t, v } samples: keep a sample when it deviates from the
 * straight line between the last kept sample and the next one by more than `tolerance`.
 * (Ramer–Douglas–Peucker.)
 */
export function thinSamples(samples, tolerance = 0.01) {
  const pts = (samples || []).filter((s) => s && Number.isFinite(s.t) && Number.isFinite(s.v));
  if (pts.length <= 2) return pts.map((s) => ({ t: s.t, v: s.v }));
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const pa = pts[a], pb = pts[b];
    let maxD = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const span = pb.t - pa.t;
      const u = span > 0 ? (pts[i].t - pa.t) / span : 0;
      const d = Math.abs(pts[i].v - (pa.v + (pb.v - pa.v) * u));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]).map((s) => ({ t: s.t, v: s.v }));
}

/**
 * Merge recorded samples into a lane, replacing existing automation between the punch-in
 * time `t0` and punch-out time `t1`. The previous curve value just before t0 and just after
 * t1 is preserved with boundary points so audio outside the written range is unchanged.
 *
 * @param {AutomationLane} lane
 * @param {Array<{t:number, v:number}>} samples recorded samples (song time)
 * @param {number} t0 punch in
 * @param {number} t1 punch out
 * @param {{ tolerance?: number, returnToPrevious?: boolean }} [opts]
 *   returnToPrevious: Touch release — after t1 jump back to the pre-existing automation.
 */
export function mergeRecording(lane, samples, t0, t1, opts = {}) {
  const rec = thinSamples(
    (samples || []).filter((s) => s.t >= t0 - 1e-6 && s.t <= t1 + 1e-6).sort((a, b) => a.t - b.t),
    opts.tolerance ?? 0.01
  );
  if (rec.length === 0) return false;
  const hadPoints = lane.points.length > 0;
  const beforeVal = hadPoints ? lane.valueAt(Math.max(0, t0 - 1e-4)) : null;
  const afterVal = hadPoints ? lane.valueAt(t1 + 1e-4) : null;
  const hadBefore = hadPoints && lane.points.some((p) => p.t < t0 - 1e-4);
  const hadAfter = hadPoints && lane.points.some((p) => p.t > t1 + 1e-4);

  const kept = lane.points.filter((p) => p.t < t0 - 1e-4 || p.t > t1 + 1e-4);
  const added = [];
  if (hadBefore && beforeVal !== null) added.push({ t: Math.max(0, t0 - 1e-4), v: beforeVal, curve: "linear" });
  for (const s of rec) added.push({ t: s.t, v: s.v, curve: "linear" });
  if (opts.returnToPrevious && hadPoints && afterVal !== null) {
    added.push({ t: t1 + 0.01, v: afterVal, curve: "linear" });
  } else if (hadAfter && afterVal !== null) {
    // Hold the last written value until the next existing point keeps the old shape afterwards.
    added.push({ t: t1, v: rec[rec.length - 1].v, curve: "linear" });
  }
  lane.setPoints([...kept.map((p) => ({ ...p })), ...added]);
  return true;
}
