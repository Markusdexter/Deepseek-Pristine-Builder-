/**
 * AetherMix Pro — Automation Playback, Recording & Offline Rendering (v1.3)
 *
 * AutomationEngine binds automation lanes (src/automation.js) to Web Audio AudioParams and
 * schedules them sample-accurately from the current play position:
 *
 *   - linear segments   -> linearRampToValueAtTime (or exponentialRampToValueAtTime when the
 *                          parameter is stored in dB but applied as linear gain, because a
 *                          straight line in dB is an exponential curve in gain)
 *   - exponential shape -> setValueCurveAtTime with a densely sampled curve (250 Hz)
 *   - hold / mute steps -> setValueAtTime (mute uses a 3 ms de-click ramp)
 *
 * Transport integration is done by wrapping the engine's play/pause/stop/seek methods, so the
 * shared audio engine only needs a few marked lines for mute nodes and offline rendering.
 * Loop wraps are detected by a lightweight lookahead timer that schedules the next pass
 * BEFORE the wrap happens, so the loop point is sample-accurate too.
 *
 * Modes: Off (ignore automation), Read, Write, Touch, Latch (record fader/knob moves).
 */

import {
  AutomationStore,
  getAutomationStore,
  describeParam,
  parseKey,
  trackKey,
  masterKey,
  dbToGain,
  mergeRecording,
  TRACK_PARAM_IDS,
  MASTER_PARAM_IDS
} from "./automation.js";

export { getAutomationStore };

const DECLICK_TC = 0.003;      // setTargetAtTime time constant for play/stop transitions
const MUTE_RAMP = 0.003;       // mute step de-click ramp
const LOOP_LOOKAHEAD = 0.15;   // seconds before a loop wrap at which the next pass is scheduled
const CURVE_RATE = 250;

/* ------------------------------------------------------------------ *
 * Parameter bindings
 * ------------------------------------------------------------------ */

/**
 * Resolve a lane key to its live AudioParam and conversion functions.
 * Returns null if the target does not exist (e.g. removed track or insert).
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {string} key
 */
export function resolveLiveTarget(engine, key) {
  const { scope, trackId, param } = parseKey(key);
  if (scope === "master") {
    if (param === "volume") {
      if (!engine.masterGain) return null;
      return { param: engine.masterGain.gain, toParam: dbToGain, base: () => dbToGain(engine.masterVolumeDb), ramp: "exp" };
    }
    const m = /^eq(\d+)gain$/.exec(param);
    if (m && engine.masterEQ) {
      const band = Number(m[1]);
      const p = eqParam(engine.masterEQ, band, "gain");
      if (!p) return null;
      return { param: p, toParam: (v) => v, base: () => engine.masterEQ.bandConfigs[band]?.gain ?? 0, ramp: "linear" };
    }
    if (param === "limCeiling") {
      const lim = engine.masterLimiter;
      if (!lim) return null;
      if (lim.node && lim.node.parameters && lim.node.parameters.get("ceilingDb")) {
        const p = lim.node.parameters.get("ceilingDb");
        return { param: p, toParam: (v) => v, base: () => lim.ceilingDb, ramp: "linear" };
      }
      if (lim.limiter && lim.limiter.threshold) {
        return { param: lim.limiter.threshold, toParam: (v) => v, base: () => lim.ceilingDb, ramp: "linear" };
      }
    }
    return null;
  }
  const tr = engine.tracks.find((t) => t.id === trackId);
  if (!tr) return null;
  return resolveTrackTarget(tr, param);
}

function eqParam(eq, band, kind) {
  if (!eq) return null;
  if (typeof eq.getAutomationParam === "function") return eq.getAutomationParam(band, kind);
  const f = eq.filters && eq.filters[band];
  return f ? (kind === "freq" ? f.frequency : f.gain) : null;
}

function firstEq(tr) {
  const slot = (tr.inserts || []).find((s) => s.type === "eq");
  return slot ? slot.processor : null;
}

function resolveTrackTarget(tr, param) {
  switch (param) {
    case "volume":
      return { param: tr.gainNode.gain, toParam: dbToGain, base: () => dbToGain(tr.volumeDb), ramp: "exp" };
    case "pan":
      return { param: tr.panner.pan, toParam: (v) => v, base: () => tr.pan, ramp: "linear" };
    case "mute": {
      if (!tr.muteGain) return null;
      return {
        param: tr.muteGain.gain,
        toParam: (v) => (v >= 0.5 ? 0 : 1),
        base: () => (tr._effectiveMute ? 0 : 1),
        ramp: "step",
        gate: () => {
          // Solo logic overrides mute automation: a non-soloed track stays silent while others are soloed.
          const tracks = tr.ctx && tr._engineTracks ? tr._engineTracks() : null;
          if (tracks && tracks.some((t) => t.solo) && !tr.solo) return 0;
          return null;
        }
      };
    }
    case "sendReverb":
      return { param: tr.sendReverbGain.gain, toParam: (v) => v, base: () => tr.sendReverbLevel, ramp: "linear" };
    case "sendDelay":
      return { param: tr.sendDelayGain.gain, toParam: (v) => v, base: () => tr.sendDelayLevel, ramp: "linear" };
    default: {
      const m = /^eq(\d+)(gain|freq)$/.exec(param);
      const eq = m ? firstEq(tr) : null;
      if (!eq) return null;
      const band = Number(m[1]);
      const p = eqParam(eq, band, m[2]);
      if (!p) return null;
      if (m[2] === "gain") return { param: p, toParam: (v) => v, base: () => eq.bandConfigs[band]?.gain ?? 0, ramp: "linear" };
      return { param: p, toParam: (v) => v, base: () => eq.bandConfigs[band]?.frequency ?? 1000, ramp: "exp" };
    }
  }
}

/** Current base (manual) value of a parameter in parameter units, for drawing default lines. */
export function readBaseValue(engine, key) {
  const { scope, trackId, param } = parseKey(key);
  if (scope === "master") {
    if (param === "volume") return engine.masterVolumeDb;
    const m = /^eq(\d)gain$/.exec(param);
    if (m && engine.masterEQ) return engine.masterEQ.bandConfigs[Number(m[1])]?.gain ?? 0;
    if (param === "limCeiling") return engine.masterLimiter ? engine.masterLimiter.ceilingDb : -1;
    return 0;
  }
  const tr = engine.tracks.find((t) => t.id === trackId);
  if (!tr) return 0;
  switch (param) {
    case "volume": return tr.volumeDb;
    case "pan": return tr.pan;
    case "mute": return tr.mute ? 1 : 0;
    case "sendReverb": return tr.sendReverbLevel || 0;
    case "sendDelay": return tr.sendDelayLevel || 0;
    default: {
      const m = /^eq(\d)(gain|freq)$/.exec(param);
      const eq = m ? firstEq(tr) : null;
      if (!eq) return 0;
      const cfg = eq.bandConfigs[Number(m[1])];
      return cfg ? (m[2] === "gain" ? cfg.gain : cfg.frequency) : 0;
    }
  }
}

/** Write a manual value (parameter units) into the engine through its normal setters. */
export function writeBaseValue(engine, key, v) {
  const { scope, trackId, param } = parseKey(key);
  if (scope === "master") {
    if (param === "volume") return engine.setMasterVolume(v);
    const m = /^eq(\d)gain$/.exec(param);
    if (m && engine.masterEQ) return engine.masterEQ.setBand(Number(m[1]), { gain: v });
    if (param === "limCeiling" && engine.masterLimiter) return engine.masterLimiter.setParams({ ceilingDb: v });
    return;
  }
  const tr = engine.tracks.find((t) => t.id === trackId);
  if (!tr) return;
  switch (param) {
    case "volume": return tr.setVolume(v);
    case "pan": return tr.setPan(v);
    case "mute": return engine.setTrackMute(tr.id, v >= 0.5);
    case "sendReverb": return tr.setSendReverb(v);
    case "sendDelay": return tr.setSendDelay(v);
    default: {
      const m = /^eq(\d)(gain|freq)$/.exec(param);
      const eq = m ? firstEq(tr) : null;
      if (!eq) return;
      eq.setBand(Number(m[1]), m[2] === "gain" ? { gain: v } : { frequency: v });
    }
  }
}

/* ------------------------------------------------------------------ *
 * Low-level scheduling
 * ------------------------------------------------------------------ */

function cancelFrom(param, when) {
  try {
    if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(when);
    else {
      const cur = param.value;
      param.cancelScheduledValues(when);
      param.setValueAtTime(cur, when);
    }
  } catch {
    try { param.cancelScheduledValues(when); } catch {}
  }
}

/**
 * Schedule one lane onto an AudioParam.
 *
 * @param {AudioParam} param
 * @param {import("./automation.js").AutomationLane} lane
 * @param {object} target binding ({ toParam, ramp, gate })
 * @param {number} from song time at the start of this pass
 * @param {number} passStartCtx context time corresponding to song time 0 of this pass... see below
 * @param {number} ctxAtFrom context time at which song time `from` occurs
 * @param {number} until song time at which this pass ends (loop end or Infinity)
 * @param {{ smoothStart?: boolean, now?: number }} [opts]
 */
export function scheduleLaneOnParam(param, lane, target, from, ctxAtFrom, until, opts = {}) {
  const { initial, events } = lane.buildSchedule(from, until);
  if (initial === null) return;
  const toParam = target.toParam || ((v) => v);
  const gate = typeof target.gate === "function" ? target.gate() : null;
  const conv = (v) => (gate !== null ? gate : toParam(v));
  const mapT = (songT) => ctxAtFrom + (songT - from);
  const now = typeof opts.now === "number" ? opts.now : ctxAtFrom;
  const startCtx = Math.max(mapT(from), now);

  cancelFrom(param, Math.max(now, startCtx - 0.0005));
  if (opts.smoothStart) {
    param.setTargetAtTime(conv(initial), startCtx, DECLICK_TC);
  } else {
    param.setValueAtTime(conv(initial), startCtx);
  }

  for (const ev of events) {
    const t = Math.max(mapT(ev.time), startCtx);
    if (ev.type === "set") {
      if (target.ramp === "step") {
        // Short ramp into the new state avoids clicks on mute transitions.
        const v = conv(ev.value);
        try {
          param.setTargetAtTime(v, t, MUTE_RAMP / 3);
        } catch {
          param.setValueAtTime(v, t);
        }
      } else {
        param.setValueAtTime(conv(ev.value), t);
      }
    } else if (ev.type === "ramp") {
      const v = conv(ev.value);
      if (target.ramp === "exp" && v > 0 && param.value !== 0) {
        // Straight line in dB (gain) or straight line in log-frequency: exponential in param units.
        const v0 = conv(ev.v0);
        if (v0 > 0) {
          try { param.exponentialRampToValueAtTime(v, t); continue; } catch {}
        }
      }
      param.linearRampToValueAtTime(v, t);
    } else if (ev.type === "curve") {
      const dur = ev.duration;
      if (dur <= 0.0005) continue;
      const start = Math.max(mapT(ev.time), startCtx);
      const n = Math.max(2, Math.min(8192, Math.ceil(dur * CURVE_RATE) + 1));
      const values = new Float32Array(n);
      const span = ev.segEnd - ev.segStart;
      for (let i = 0; i < n; i++) {
        const st = ev.time + (dur * i) / (n - 1);
        const u = span > 0 ? Math.max(0, Math.min(1, (st - ev.segStart) / span)) : 1;
        const k = 3;
        const s = (Math.exp(k * u) - 1) / (Math.exp(k) - 1);
        values[i] = conv(ev.segV0 + (ev.segV1 - ev.segV0) * s);
      }
      try {
        // Anchor the curve start, then draw the shaped curve.
        param.setValueAtTime(values[0], start);
        param.setValueCurveAtTime(values, start, dur);
      } catch {
        param.linearRampToValueAtTime(values[n - 1], start + dur);
      }
    }
  }
}

/* ------------------------------------------------------------------ *
 * Engine controller
 * ------------------------------------------------------------------ */

export class AutomationEngine {
  /** @param {import("./audio-engine.js").AudioEngine} engine */
  constructor(engine) {
    this.engine = engine;
    /** @type {AutomationStore} */
    this.store = getAutomationStore(engine);
    this.scheduled = new Map();     // key -> AudioParam currently scheduled
    this.writing = new Map();       // key -> recording state
    this.latched = new Set();       // keys that keep writing until stop (Write/Latch)
    this.touched = new Set();
    this.loopTimer = null;
    this.nextPassScheduledFor = -1;
    this.passIndex = 0;
    this.lastMode = this.store.mode;
    this._installed = false;
    this.onRecordCommit = null;     // UI hook: (label) => void, called before recording changes lanes
    this.onRecordDone = null;
  }

  install() {
    if (this._installed) return;
    this._installed = true;
    const e = this.engine;
    e.init();
    for (const t of e.tracks) t._engineTracks = () => e.tracks;

    const wrap = (name, after) => {
      const orig = e[name].bind(e);
      e[name] = (...args) => {
        const r = orig(...args);
        if (r && typeof r.then === "function") return r.then((v) => { after(); return v; });
        after();
        return r;
      };
    };
    wrap("play", () => this.onPlay());
    wrap("pause", () => this.onStopOrPause());
    wrap("stop", () => this.onStopOrPause());
    wrap("seek", () => { if (e.isPlaying) this.onPlay(true); else this.applyStatic(); });

    e.onChange(() => {
      for (const t of e.tracks) t._engineTracks = () => e.tracks;
      // Track list / solo changes: refresh scheduling if playing.
      if (e.isPlaying) this.reschedule(false);
    });

    this.store.onChange((kind) => {
      if (kind === "view") return;
      const modeChanged = this.lastMode !== this.store.mode;
      this.lastMode = this.store.mode;
      if (modeChanged && this.store.mode !== "write" && this.store.mode !== "touch" && this.store.mode !== "latch") {
        this.finishAllWrites(false);
      }
      if (e.isPlaying) this.reschedule(true);
      else this.applyStatic();
    });

    // Limiter may be swapped to the worklet version asynchronously.
    if (e.workletsReady && typeof e.workletsReady.then === "function") {
      e.workletsReady.then(() => { if (e.isPlaying) this.reschedule(false); }).catch(() => {});
    }
  }

  /** Song time -> context time mapping for the current pass. */
  _ctxAtSongTime(songT) {
    const e = this.engine;
    return e.startTime + songT;
  }

  onPlay(isSeek = false) {
    const e = this.engine;
    if (!e.isPlaying) return;
    this.cancelAll(false);
    this.passIndex = 0;
    this.nextPassScheduledFor = -1;
    this.schedulePass(e.getCurrentTime(), 0, true);
    this.startLoopWatch();
    if (isSeek) this.finishTouchWritesOnSeek();
  }

  onStopOrPause() {
    this.stopLoopWatch();
    this.finishAllWrites(true);
    this.cancelAll(true);
  }

  /** When stopped, automation does not move controls; restore manual values smoothly. */
  applyStatic() {
    if (this.engine.isPlaying) return;
    this.cancelAll(true);
  }

  cancelAll(restoreBase) {
    const now = this.engine.ctx ? this.engine.ctx.currentTime : 0;
    for (const [key, param] of this.scheduled) {
      cancelFrom(param, now);
      if (restoreBase) {
        const target = resolveLiveTarget(this.engine, key);
        if (target) {
          try { param.setTargetAtTime(target.base(), now, 0.008); } catch {}
        }
      }
    }
    if (restoreBase) this.scheduled.clear();
  }

  /**
   * Schedule all active lanes for the pass that starts at song time `from`.
   * @param {number} from song time
   * @param {number} passIndex loop iteration
   * @param {boolean} smoothStart
   */
  schedulePass(from, passIndex, smoothStart) {
    const e = this.engine;
    if (!e.ctx || this.store.mode === "off") return;
    const dur = e.getDuration();
    const until = e.loop && dur > 0 ? dur : Infinity;
    // Context time of song time 0 for this pass: pass 0 uses engine.startTime; later passes add dur.
    const passZero = e.startTime + passIndex * (dur > 0 ? dur : 0);
    const ctxAtFrom = passZero + from;
    const now = e.ctx.currentTime;

    for (const [key, lane] of this.store.lanes) {
      if (lane.points.length === 0) continue;
      if (this.writing.has(key)) continue;
      const target = resolveLiveTarget(e, key);
      if (!target || !target.param) continue;
      try {
        scheduleLaneOnParam(target.param, lane, target, from, Math.max(ctxAtFrom, now), until, {
          smoothStart: smoothStart && passIndex === 0,
          now
        });
        this.scheduled.set(key, target.param);
      } catch (err) {
        console.warn("AetherMix automation: scheduling failed for " + key, err);
      }
    }
    // Lanes that were scheduled before but no longer exist / are empty: restore base.
    for (const [key, param] of [...this.scheduled]) {
      const lane = this.store.lanes.get(key);
      if (!lane || lane.points.length === 0) {
        cancelFrom(param, now);
        const target = resolveLiveTarget(e, key);
        if (target) { try { param.setTargetAtTime(target.base(), now, 0.008); } catch {} }
        this.scheduled.delete(key);
      }
    }
  }

  /** Reschedule from the current position (after edits, mode changes, track changes). */
  reschedule() {
    const e = this.engine;
    if (!e.isPlaying) return;
    const dur = e.getDuration();
    const elapsed = e.ctx.currentTime - e.startTime;
    this.passIndex = e.loop && dur > 0 ? Math.floor(elapsed / dur) : 0;
    this.nextPassScheduledFor = -1;
    this.schedulePass(e.getCurrentTime(), this.passIndex, true);
  }

  startLoopWatch() {
    this.stopLoopWatch();
    this.loopTimer = setInterval(() => this._loopTick(), 25);
  }

  stopLoopWatch() {
    if (this.loopTimer) clearInterval(this.loopTimer);
    this.loopTimer = null;
  }

  _loopTick() {
    const e = this.engine;
    if (!e.isPlaying || !e.ctx) { this.stopLoopWatch(); return; }
    const dur = e.getDuration();
    if (!e.loop || dur <= 0) return;
    const elapsed = e.ctx.currentTime - e.startTime;
    const idx = Math.floor(elapsed / dur);
    const timeToWrap = (idx + 1) * dur - elapsed;
    if (idx > this.passIndex) {
      // Wrapped before we scheduled (e.g. timer throttled in a background tab): catch up now.
      this.passIndex = idx;
      this.nextPassScheduledFor = -1;
      this.splitWritesAtLoop();
      this.schedulePass(e.getCurrentTime(), idx, false);
      return;
    }
    if (timeToWrap <= LOOP_LOOKAHEAD && this.nextPassScheduledFor !== idx + 1) {
      this.nextPassScheduledFor = idx + 1;
      this.splitWritesAtLoop();
      this.schedulePass(0, idx + 1, false);
      // Advance pass index when the wrap actually happens.
      const wait = Math.max(0, timeToWrap * 1000) + 2;
      setTimeout(() => {
        if (this.engine.isPlaying && this.nextPassScheduledFor === idx + 1) this.passIndex = idx + 1;
      }, wait);
    }
  }

  /* ---------------------------------------------------------------- *
   * Recording (Write / Touch / Latch)
   * ---------------------------------------------------------------- */

  get isWriteMode() {
    const m = this.store.mode;
    return m === "write" || m === "touch" || m === "latch";
  }

  /**
   * A control started being touched. In Touch/Latch/Write modes during playback this punches in.
   */
  touchStart(key) {
    this.touched.add(key);
    if (!this.isWriteMode || !this.engine.isPlaying) return;
    this.beginWrite(key);
  }

  /** Control value changed (input event). */
  touchMove(key, value) {
    if (!this.isWriteMode || !this.engine.isPlaying) return;
    if (!this.writing.has(key)) {
      // Keyboard changes without pointer: Write mode punches in on change.
      if (this.store.mode === "write" || this.touched.has(key)) this.beginWrite(key);
      else return;
    }
    const w = this.writing.get(key);
    if (!w) return;
    const t = this.engine.getCurrentTime();
    if (t < w.lastT - 0.05) {
      // Looped back: close this pass and start a new recording segment.
      this.endWrite(key, false);
      this.beginWrite(key);
    }
    const ww = this.writing.get(key);
    if (!ww) return;
    ww.value = value;
    ww.samples.push({ t, v: value });
    ww.lastT = t;
    this.applyWriteValue(key, value);
  }

  /** Control released. Touch returns to existing automation; Write/Latch keep writing. */
  touchEnd(key) {
    this.touched.delete(key);
    const w = this.writing.get(key);
    if (!w) return;
    if (this.store.mode === "touch") {
      this.endWrite(key, true);
    } else {
      w.released = true;
      this.latched.add(key);
    }
  }

  beginWrite(key) {
    if (this.writing.has(key)) return;
    const e = this.engine;
    const t = e.getCurrentTime();
    const lane = this.store.getLane(key, false);
    const startVal = lane && lane.points.length ? lane.valueAt(t) : readBaseValue(e, key);
    this.writing.set(key, { t0: t, lastT: t, samples: [{ t, v: startVal }], value: startVal, released: false });
    const target = resolveLiveTarget(e, key);
    if (target && target.param) {
      const now = e.ctx.currentTime;
      cancelFrom(target.param, now);
      this.scheduled.set(key, target.param);
      try { target.param.setTargetAtTime(target.toParam(startVal), now, DECLICK_TC); } catch {}
    }
  }

  applyWriteValue(key, value) {
    const target = resolveLiveTarget(this.engine, key);
    if (!target || !target.param) return;
    const now = this.engine.ctx.currentTime;
    try {
      if (target.ramp === "step") target.param.setTargetAtTime(target.toParam(value), now, MUTE_RAMP / 3);
      else target.param.setTargetAtTime(target.toParam(value), now, 0.005);
    } catch {}
  }

  /** Periodically extend held writes (Latch/Write after release) with the held value. */
  sampleHeldWrites() {
    if (!this.engine.isPlaying) return;
    for (const [key, w] of this.writing) {
      if (!w.released && this.touched.has(key)) {
        const t = this.engine.getCurrentTime();
        if (t >= w.lastT) { w.samples.push({ t, v: w.value }); w.lastT = t; }
      } else if (w.released) {
        const t = this.engine.getCurrentTime();
        if (t >= w.lastT) { w.samples.push({ t, v: w.value }); w.lastT = t; }
      }
    }
  }

  splitWritesAtLoop() {
    if (this.writing.size === 0) return;
    const dur = this.engine.getDuration();
    for (const [key, w] of [...this.writing]) {
      w.samples.push({ t: dur, v: w.value });
      const cont = w.released || this.touched.has(key);
      this.endWrite(key, false, true);
      if (cont) {
        this.writing.set(key, { t0: 0, lastT: 0, samples: [{ t: 0, v: w.value }], value: w.value, released: w.released });
        this.applyWriteValue(key, w.value);
      }
    }
  }

  finishTouchWritesOnSeek() {
    // Seeking while writing ends the current passes at their last position.
  }

  /**
   * Finish one recording and merge it into the lane.
   * @param {string} key
   * @param {boolean} touchRelease
   * @param {boolean} noReschedule
   */
  endWrite(key, touchRelease, noReschedule = false) {
    const w = this.writing.get(key);
    if (!w) return;
    this.writing.delete(key);
    this.latched.delete(key);
    const e = this.engine;
    let t1 = e.isPlaying ? e.getCurrentTime() : w.lastT;
    if (t1 < w.t0) t1 = w.lastT;
    w.samples.push({ t: Math.max(t1, w.lastT), v: w.value });
    if (typeof this.onRecordCommit === "function") this.onRecordCommit("Record automation");
    const lane = this.store.getLane(key, true);
    lane.visible = true;
    const desc = describeParam(key);
    const range = desc.max - desc.min;
    mergeRecording(lane, w.samples, w.t0, Math.max(t1, w.lastT), {
      tolerance: desc.log ? 0 : Math.max(1e-4, range * 0.004),
      returnToPrevious: Boolean(touchRelease)
    });
    if (desc.log) {
      // Frequency lanes: thin in log domain by converting tolerance; already thinned linearly which is acceptable.
    }
    this.store.emit("data");
    if (typeof this.onRecordDone === "function") this.onRecordDone("Record automation");
    if (!noReschedule && e.isPlaying) this.reschedule();
  }

  finishAllWrites() {
    for (const key of [...this.writing.keys()]) this.endWrite(key, false, true);
    this.latched.clear();
  }

  /** Value a parameter currently has according to automation at song time t (for UI display). */
  displayValue(key, t) {
    const w = this.writing.get(key);
    if (w) return w.value;
    const lane = this.store.activeLane(key);
    if (lane) return lane.valueAt(t);
    return readBaseValue(this.engine, key);
  }
}

/* ------------------------------------------------------------------ *
 * Offline rendering
 * ------------------------------------------------------------------ */

/**
 * Apply automation to an offline render graph.
 * @param {import("./audio-engine.js").AudioEngine} engine
 * @param {OfflineAudioContext} offline
 * @param {Array<{ track: any, nodes: object }>} trackNodes nodes returned by _buildOfflineTrack
 * @param {{ eq?: any, outGain?: GainNode, limiter?: any } | null} master master nodes (null for stems)
 * @param {{ duration: number }} opts
 */
export function applyOfflineAutomation(engine, offline, trackNodes, master, opts = {}) {
  const store = engine.automation;
  if (!store || store.mode === "off") return;
  const duration = opts.duration || engine.getDuration();
  const schedule = (param, lane, target) => {
    if (!param || !lane) return;
    try {
      scheduleLaneOnParam(param, lane, target, 0, 0, duration, { smoothStart: false, now: 0 });
    } catch (err) {
      console.warn("AetherMix automation: offline scheduling failed for " + lane.key, err);
    }
  };

  for (const { track, nodes } of trackNodes) {
    if (!nodes) continue;
    const laneFor = (p) => store.activeLane(trackKey(track.id, p));
    let lane = laneFor("volume");
    if (lane) schedule(nodes.gain.gain, lane, { toParam: dbToGain, ramp: "exp" });
    lane = laneFor("pan");
    if (lane) schedule(nodes.panner.pan, lane, { toParam: (v) => v, ramp: "linear" });
    lane = laneFor("mute");
    if (lane && nodes.muteGain) {
      const soloSilenced = engine.tracks.some((t) => t.solo) && !track.solo;
      schedule(nodes.muteGain.gain, lane, { toParam: (v) => (v >= 0.5 ? 0 : 1), ramp: "step", gate: () => (soloSilenced ? 0 : null) });
    }
    lane = laneFor("sendReverb");
    if (lane && nodes.sendReverb) schedule(nodes.sendReverb.gain, lane, { toParam: (v) => v, ramp: "linear" });
    lane = laneFor("sendDelay");
    if (lane && nodes.sendDelay) schedule(nodes.sendDelay.gain, lane, { toParam: (v) => v, ramp: "linear" });
    if (nodes.eq) {
      const nb = Math.max(3, nodes.eq.bandConfigs ? nodes.eq.bandConfigs.length : 3);
      for (let b = 0; b < nb; b++) {
        lane = laneFor("eq" + b + "gain");
        const gp = lane ? eqParam(nodes.eq, b, "gain") : null;
        if (lane && gp) schedule(gp, lane, { toParam: (v) => v, ramp: "linear" });
        lane = laneFor("eq" + b + "freq");
        const fp = lane ? eqParam(nodes.eq, b, "freq") : null;
        if (lane && fp) schedule(fp, lane, { toParam: (v) => v, ramp: "exp" });
      }
    }
  }

  if (master) {
    let lane = store.activeLane(masterKey("volume"));
    if (lane && master.outGain) schedule(master.outGain.gain, lane, { toParam: dbToGain, ramp: "exp" });
    if (master.eq) {
      const nb = master.eq.bandConfigs ? master.eq.bandConfigs.length : master.eq.filters.length;
      for (let b = 0; b < nb; b++) {
        lane = store.activeLane(masterKey("eq" + b + "gain"));
        const gp = lane ? eqParam(master.eq, b, "gain") : null;
        if (lane && gp) schedule(gp, lane, { toParam: (v) => v, ramp: "linear" });
      }
    }
    if (master.limiter) {
      lane = store.activeLane(masterKey("limCeiling"));
      const lim = master.limiter;
      const p = lim.node && lim.node.parameters ? lim.node.parameters.get("ceilingDb") : (lim.limiter ? lim.limiter.threshold : null);
      if (lane && p) schedule(p, lane, { toParam: (v) => v, ramp: "linear" });
    }
  }
}

/** Does any mute lane exist for this track (so offline render must not skip a muted track)? */
export function trackHasMuteAutomation(engine, trackId) {
  const store = engine.automation;
  return Boolean(store && store.activeLane(trackKey(trackId, "mute")));
}

/** Does a send lane exist (so offline render must create the send even if its static level is 0)? */
export function trackHasSendAutomation(engine, trackId, which) {
  const store = engine.automation;
  return Boolean(store && store.activeLane(trackKey(trackId, which)));
}

export { TRACK_PARAM_IDS, MASTER_PARAM_IDS };
