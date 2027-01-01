import { debugRegistry } from "./debug-registry.js";
/**
 * AetherMix Pro — Multi-Track Audio Engine & Offline Exporter (v1.2)
 * Manages Web Audio API AudioContext, multi-track routing, reorderable per-track insert chains,
 * shared Send/Return Aux buses (Reverb & Delay), master mastering chain, monitor bus (for A/B),
 * transport, synthesized demo stems, and OfflineAudioContext WAV / Stems / Compressed export.
 */

import {
  ParametricEQ,
  MultibandCompressor,
  TruePeakLimiter,
  StereoImager,
  Saturator,
  dbToGain,
  gainToDb
} from "./effects.js";
import { StereoDelay, ConvolutionReverb, AuxReturnBus } from "./fx-extra.js";
import { DspInsert, isDspInsertType, prepareDspContext, createOfflineMasterDsp } from "./dsp/dsp-host.js"; // v1.3 DSP
import { LUFSMeter } from "./metering.js";
import { loadWorkletModules, createLimiter, WorkletMeter, swapLimiter } from "./worklet-host.js";
// v1.3 AUTOMATION: offline automation rendering helpers
import { applyOfflineAutomation, trackHasMuteAutomation, trackHasSendAutomation } from "./automation-engine.js";
import { getAutomationStore } from "./automation.js";
import { snapshotClosedLoop, applyClosedLoopOffline } from "./closed-loop-live.js";
import { eqRuntime } from "./dynamic-eq.js"; // v1.3 EQ
import {
  encodeWavArrayBuffer,
  encodeWavBlob,
  normalizeAndVerifyBuffer,
  exportCompressedAudio
} from "./exporter.js";
// v1.3 MIXER: subgroup buses, VCA groups and per-track mixer workflow extension
import { installMixerEngine, ensureTrackMixerNodes, setOfflineInsertFactory, buildOfflineTrackMixer } from "./groups.js";
import { computeSessionPdcPlan, applyLivePdc } from "./pdc.js"; // v1.6 M3: Automatic PDC (#89 + BP-2)

export { encodeWavArrayBuffer, encodeWavBlob };

// v1.3 PLATFORM: latency/buffer preference chosen in the platform bar (applies on next load).
function readLatencyHintOption() {
  try {
    const hint = localStorage.getItem("aethermix.latencyHint");
    if (hint === "interactive" || hint === "balanced" || hint === "playback") return { latencyHint: hint };
  } catch {}
  return undefined;
}

const TRACK_COLORS = ["#00d2ff", "#ff9f1c", "#2ee59d", "#a855f7", "#ff4d6d", "#facc15"];

/**
 * Lightweight DynamicsCompressor wrapper with bypass + getState/setState for track insert chains.
 */
class TrackCompressorInsert {
  /**
   * @param {BaseAudioContext} ctx
   * @param {object} [opts]
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.bypass = Boolean(opts.bypass ?? true);
    this.threshold = typeof opts.threshold === "number" ? opts.threshold : -18;
    this.ratio = typeof opts.ratio === "number" ? opts.ratio : 3.0;
    this.attack = typeof opts.attack === "number" ? opts.attack : 0.01;
    this.release = typeof opts.release === "number" ? opts.release : 0.12;

    this.node = ctx.createDynamicsCompressor();
    this.input = this.node;
    this.output = this.node;
    this._apply();
  }

  _apply() {
    const now = this.ctx.currentTime;
    this.node.threshold.setValueAtTime(this.bypass ? 0 : this.threshold, now);
    this.node.ratio.setValueAtTime(this.bypass ? 1 : this.ratio, now);
    this.node.attack.setValueAtTime(this.attack, now);
    this.node.release.setValueAtTime(this.release, now);
  }

  setParams(params = {}) {
    if (typeof params.bypass === "boolean") this.bypass = params.bypass;
    if (typeof params.threshold === "number") this.threshold = params.threshold;
    if (typeof params.ratio === "number") this.ratio = params.ratio;
    if (typeof params.attack === "number") this.attack = params.attack;
    if (typeof params.release === "number") this.release = params.release;
    this._apply();
  }

  getState() {
    return {
      bypass: this.bypass,
      threshold: this.threshold,
      ratio: this.ratio,
      attack: this.attack,
      release: this.release
    };
  }

  setState(state) {
    if (state) this.setParams(state);
  }
}

/**
 * Instantiate an insert processor node for a given AudioContext (live or offline).
 * @param {BaseAudioContext} ctx
 * @param {"eq"|"compressor"|"saturator"|"delay"|"reverb"} type
 * @param {object} [state]
 */
function createInsertProcessor(ctx, type, state) {
  switch (type) {
    case "eq": {
      const eq = new ParametricEQ(ctx, [
        { name: "Low", type: "lowshelf", frequency: 100, gain: 0, Q: 0.707, enabled: true },
        { name: "Mid", type: "peaking", frequency: 1000, gain: 0, Q: 1.0, enabled: true },
        { name: "High", type: "highshelf", frequency: 8000, gain: 0, Q: 0.707, enabled: true }
      ]);
      eqRuntime.attach(eq); // v1.3 EQ: interactive + dynamic EQ upgrade (before setState so band counts restore exactly)
      if (state) eq.setState(state);
      return eq;
    }
    case "compressor": {
      const comp = new TrackCompressorInsert(ctx, state || {});
      return comp;
    }
    case "saturator": {
      const sat = new Saturator(ctx);
      sat.setParams(state || { bypass: false, drive: 0.25, mix: 0.5 });
      return sat;
    }
    case "delay": {
      return new StereoDelay(ctx, state || { bypass: false, sync: true, division: "1/8", feedback: 0.3, mix: 0.22 });
    }
    case "reverb": {
      return new ConvolutionReverb(ctx, state || { bypass: false, size: 0.55, decay: 1.8, predelay: 0.015, mix: 0.22 });
    }
    default:
      // v1.3 DSP: clipper, de-esser, transient shaper, exciter, tape/tube, M/S, glue/upward
      if (isDspInsertType(type)) return new DspInsert(ctx, type, state);
      throw new Error("Unknown insert type: " + type);
  }
}

/**
 * Represents a single audio track with a reorderable insert chain (EQ, Compressor, Saturator,
 * Delay, Reverb), post-fader Aux sends (Reverb & Delay), pan, fader gain, mute/solo, and peak meter.
 */
export class Track {
  /**
   * @param {AudioContext} ctx
   * @param {object} options
   * @param {string} options.id
   * @param {string} options.name
   * @param {AudioBuffer} options.buffer
   * @param {string} [options.color]
   */
  constructor(ctx, { id, name, buffer, color }) {
    this.ctx = ctx;
    this.id = id;
    this.name = name;
    this.buffer = buffer;
    this.color = color || TRACK_COLORS[0];

    this.volumeDb = 0;
    this.pan = 0;
    this.mute = false;
    this.solo = false;
    this._effectiveMute = false;
    this.compBypass = true;
    this.compThreshold = -18;
    this.compRatio = 3.0;
    this.sendReverbLevel = 0;
    this.sendDelayLevel = 0;
    this._insertSeq = 1;

    /** @type {AudioBufferSourceNode | null} */
    this.source = null;

    // Core routing nodes: input -> [inserts...] -> panner -> gainNode -> analyser -> output
    //                                                        |-> sendReverbGain
    //                                                        |-> sendDelayGain
    this.input = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.gainNode = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this._meterBuf = new Float32Array(this.analyser.fftSize);
    this.output = ctx.createGain();

    this.sendReverbGain = ctx.createGain();
    this.sendReverbGain.gain.value = 0;
    this.sendDelayGain = ctx.createGain();
    this.sendDelayGain.gain.value = 0;

    this.panner.connect(this.gainNode);
    // v1.3 AUTOMATION: dedicated post-fader mute gain so mute can be automated independently of volume
    this.muteGain = ctx.createGain();
    this.gainNode.connect(this.muteGain);
    this.muteGain.connect(this.analyser);
    // v1.6 M3: Automatic PDC DelayNode per track (0 s when aligned or PDC off)
    this._pdcDelay = typeof ctx.createDelay === "function" ? ctx.createDelay(1.0) : null;
    if (this._pdcDelay) {
      this._pdcDelay.delayTime.value = 0;
      this.analyser.connect(this._pdcDelay);
      this._pdcDelay.connect(this.output);
    } else {
      this.analyser.connect(this.output);
    }
    this.muteGain.connect(this.sendReverbGain);
    this.muteGain.connect(this.sendDelayGain);

    /** @type {Array<{ id: string, type: string, enabled: boolean, processor: any }>} */
    this.inserts = [];

    // Default inserts: 3-band EQ + Compressor (bypassed by default, matching v1.0/v1.1)
    const eqSlot = this.addInsert("eq", null, { skipRewire: true });
    const compSlot = this.addInsert("compressor", { bypass: true, threshold: -18, ratio: 3.0 }, { skipRewire: true });
    this.eq = eqSlot.processor;
    this._primaryComp = compSlot.processor;
    this.compressor = compSlot.processor.node;
    this._rewireInserts();
    ensureTrackMixerNodes(this); // v1.3 MIXER: trim/polarity input stage, stereo width, post-fader VCA node
  }

  /** Reconnect input -> insert[0] -> ... -> insert[n-1] -> panner cleanly. */
  _rewireInserts() {
    try { this.input.disconnect(); } catch {}
    for (const slot of this.inserts) {
      try { slot.processor.output.disconnect(); } catch {}
    }

    let prev = this.input;
    for (const slot of this.inserts) {
      prev.connect(slot.processor.input);
      prev = slot.processor.output;
    }
    prev.connect(this.panner);
  }

  /**
   * Add a new insert to the end of this track's insert chain.
   * @param {"eq"|"compressor"|"saturator"|"delay"|"reverb"} type
   * @param {object|null} [initialState]
   * @param {{ skipRewire?: boolean, id?: string, enabled?: boolean }} [opts]
   */
  addInsert(type, initialState = null, opts = {}) {
    const processor = createInsertProcessor(this.ctx, type, initialState);
    let id = opts.id;
    if (!id) {
      do {
        id = `ins_${this.id}_${this._insertSeq++}`;
      } while (this.inserts.some((slot) => slot.id === id));
    }
    const enabled = typeof opts.enabled === "boolean" ? opts.enabled : !(initialState && initialState.bypass);
    const slot = { id, type, enabled, processor };
    this._applySlotEnabled(slot, enabled);
    this.inserts.push(slot);
    debugRegistry.trackInsert(slot);
    if (!opts.skipRewire) this._rewireInserts();
    return slot;
  }

  removeInsert(insertId) {
    const idx = this.inserts.findIndex((s) => s.id === insertId);
    if (idx === -1) return false;
    const [removed] = this.inserts.splice(idx, 1);
    debugRegistry.untrackInsert(removed);
    try { removed.processor.input?.disconnect(); } catch {}
    try { removed.processor.output?.disconnect(); } catch {}
    try { if (typeof removed.processor.dispose === "function") removed.processor.dispose(); } catch {}
    this._rewireInserts();
    // Refresh or clear legacy references if primary EQ/comp were removed (prevents stale processor retention)
    const nextEq = this.inserts.find((s) => s.type === "eq");
    this.eq = nextEq ? nextEq.processor : null;
    const nextComp = this.inserts.find((s) => s.type === "compressor");
    this._primaryComp = nextComp ? nextComp.processor : null;
    this.compressor = nextComp ? nextComp.processor.node : null;
    return true;
  }

  moveInsert(fromIndex, toIndex) {
    if (
      fromIndex < 0 || fromIndex >= this.inserts.length ||
      toIndex < 0 || toIndex >= this.inserts.length ||
      fromIndex === toIndex
    ) return false;
    const [slot] = this.inserts.splice(fromIndex, 1);
    this.inserts.splice(toIndex, 0, slot);
    this._rewireInserts();
    return true;
  }

  _applySlotEnabled(slot, enabled) {
    slot.enabled = Boolean(enabled);
    const p = slot.processor;
    if (typeof p.setBypass === "function") {
      p.setBypass(!slot.enabled);
    } else if (typeof p.setParams === "function") {
      p.setParams({ bypass: !slot.enabled });
    }
    if (slot.processor === this._primaryComp) {
      this.compBypass = !slot.enabled;
    }
  }

  setInsertEnabled(insertId, enabled) {
    const slot = this.inserts.find((s) => s.id === insertId);
    if (!slot) return;
    this._applySlotEnabled(slot, enabled);
  }

  updateInsertParams(insertId, params) {
    const slot = this.inserts.find((s) => s.id === insertId);
    if (!slot) return;
    if (typeof slot.processor.setParams === "function") {
      slot.processor.setParams(params);
    } else if (typeof slot.processor.setState === "function") {
      slot.processor.setState(params);
    }
    if (slot.processor === this._primaryComp) {
      this.compBypass = slot.processor.bypass;
      this.compThreshold = slot.processor.threshold;
      this.compRatio = slot.processor.ratio;
    }
  }

  getInsertsState() {
    return this.inserts.map((slot) => ({
      id: slot.id,
      type: slot.type,
      enabled: slot.enabled,
      state: typeof slot.processor.getState === "function" ? slot.processor.getState() : {}
    }));
  }

  setInsertsState(states) {
    if (!Array.isArray(states)) return;
    // Disconnect and dispose existing inserts so AudioWorklets don't leak
    for (const slot of this.inserts) {
      try { slot.processor.input?.disconnect(); } catch {}
      try { slot.processor.output?.disconnect(); } catch {}
      try { if (typeof slot.processor.dispose === "function") slot.processor.dispose(); } catch {}
    }
    this.inserts = [];
    for (const s of states) {
      if (!s || !s.type) continue;
      let id = s.id;
      if (id && this.inserts.some((slot) => slot.id === id)) {
        // Repair duplicate ids saved by older versions while preserving all unique ids.
        const reserved = new Set([...states.map((x) => x && x.id), ...this.inserts.map((slot) => slot.id)]);
        do {
          id = `ins_${this.id}_${this._insertSeq++}`;
        } while (reserved.has(id));
      }
      this.addInsert(s.type, s.state || null, { skipRewire: true, id, enabled: s.enabled });
    }
    const eqSlot = this.inserts.find((s) => s.type === "eq");
    if (eqSlot) this.eq = eqSlot.processor;
    const compSlot = this.inserts.find((s) => s.type === "compressor");
    if (compSlot) {
      this._primaryComp = compSlot.processor;
      this.compressor = compSlot.processor.node;
      this.compBypass = compSlot.processor.bypass;
      this.compThreshold = compSlot.processor.threshold;
      this.compRatio = compSlot.processor.ratio;
    }
    this._rewireInserts();
  }

  setSendReverb(level) {
    this.sendReverbLevel = Math.max(0, Math.min(1, Number(level) || 0));
    this.sendReverbGain.gain.setTargetAtTime(this.sendReverbLevel, this.ctx.currentTime, 0.01);
  }

  setSendDelay(level) {
    this.sendDelayLevel = Math.max(0, Math.min(1, Number(level) || 0));
    this.sendDelayGain.gain.setTargetAtTime(this.sendDelayLevel, this.ctx.currentTime, 0.01);
  }

  /**
   * Start playback from an offset in seconds.
   * @param {number} offsetSec
   * @param {boolean} loop
   */
  start(offsetSec = 0, loop = false) {
    this.stop();
    if (!this.buffer || offsetSec >= this.buffer.duration) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = loop;
    src.connect(this.input);
    src.start(0, Math.max(0, offsetSec));
    this.source = src;
  }

  stop() {
    if (this.source) {
      try {
        this.source.stop();
        this.source.disconnect();
      } catch {}
      this.source = null;
    }
  }

  setVolume(db) {
    this.volumeDb = Math.max(-60, Math.min(12, db));
    this._applyGain();
  }

  setPan(pan) {
    this.pan = Math.max(-1, Math.min(1, pan));
    this.panner.pan.setValueAtTime(this.pan, this.ctx.currentTime);
  }

  setEffectiveMute(muted) {
    this._effectiveMute = Boolean(muted);
    this._applyGain();
  }

  setCompressor({ bypass, threshold, ratio }) {
    if (typeof bypass === "boolean") this.compBypass = bypass;
    if (typeof threshold === "number") this.compThreshold = threshold;
    if (typeof ratio === "number") this.compRatio = ratio;
    if (this._primaryComp) {
      this._primaryComp.setParams({
        bypass: this.compBypass,
        threshold: this.compThreshold,
        ratio: this.compRatio
      });
      const slot = this.inserts.find((s) => s.processor === this._primaryComp);
      if (slot) slot.enabled = !this.compBypass;
    }
  }

  _applyGain() {
    // v1.3 AUTOMATION: fader and mute are separate gain stages (same audible result as before)
    this.gainNode.gain.setTargetAtTime(dbToGain(this.volumeDb), this.ctx.currentTime, 0.01);
    if (this.muteGain) {
      this.muteGain.gain.setTargetAtTime(this._effectiveMute ? 0 : 1, this.ctx.currentTime, 0.005);
    }
  }

  /** @returns {number} Instantaneous peak level in dBFS */
  getPeakDb() {
    this.analyser.getFloatTimeDomainData(this._meterBuf);
    let peak = 0;
    for (let i = 0; i < this._meterBuf.length; i++) {
      const a = Math.abs(this._meterBuf[i]);
      if (a > peak) peak = a;
    }
    return gainToDb(peak);
  }

  disconnect() {
    this.stop();
    try { this.output.disconnect(); } catch {}
    try { this._pdcDelay?.disconnect(); } catch {}
    try { this.sendReverbGain.disconnect(); } catch {}
    try { this.sendDelayGain.disconnect(); } catch {}
  }

  dispose() {
    this.disconnect();
    for (const slot of this.inserts) {
      try { slot.processor.input?.disconnect(); } catch {}
      try { slot.processor.output?.disconnect(); } catch {}
      try { if (typeof slot.processor.dispose === "function") slot.processor.dispose(); } catch {}
    }
    this.inserts = [];
  }
}

/**
 * Main AetherMix Pro AudioEngine: manages AudioContext, tracks, send/return aux buses,
 * master chain, monitor bus (A/B metering), transport, demo stems, and offline export.
 */
export class AudioEngine {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {Track[]} */
    this.tracks = [];
    this.isPlaying = false;
    this.loop = true;
    this.startTime = 0;
    this.pauseOffset = 0;
    this.masterVolumeDb = 0;
    this._trackSeq = 1;
    this.pdcEnabled = true; // v1.6 M3: Automatic Plugin Delay Compensation (#89)

    // Master & aux bus instances (initialized in init())
    this.masterBus = null;
    this.reverbBus = null;
    this.delayBus = null;
    this.masterEQ = null;
    this.masterSaturator = null;
    this.masterMultiband = null;
    this.masterImager = null;
    this.masterLimiter = null;
    this.masterGain = null;
    this.mixMonitorGain = null;
    this.monitorBus = null;
    this.monitorSource = "A"; // "A" = mix, "B" = reference
    this.masterAnalyser = null;
    this.splitterL = null;
    this.analyserL = null;
    this.analyserR = null;
    this.lufsMeter = null;

    this._bufL = new Float32Array(2048);
    this._bufR = new Float32Array(2048);
    this._onChangeListeners = new Set();

    // AudioWorklet extensions (pass 2): lookahead limiter + audio-thread BS.1770 meter.
    /** @type {Promise<boolean> | null} resolves when worklets are loaded (or failed) */
    this.workletsReady = null;
    this.workletMeter = null;
    this.useWorkletLimiter = true;
    this.limiterKind = "dynamics-fallback";
    getAutomationStore(this); // v1.3 AUTOMATION: session automation lanes
    installMixerEngine(this); // v1.3 MIXER
  }

  /** Initialize AudioContext and wire the full master processing chain + aux buses + monitor bus. */
  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx(readLatencyHintOption()); // v1.3 PLATFORM: latencyHint preference

    this.masterBus = this.ctx.createGain();

    // Shared Send/Return Aux Buses -> masterBus
    this.reverbBus = new AuxReturnBus(
      this.ctx,
      new ConvolutionReverb(this.ctx, { size: 0.72, decay: 2.4, predelay: 0.02, damping: 6500, mix: 1.0 }),
      -6
    );
    this.delayBus = new AuxReturnBus(
      this.ctx,
      new StereoDelay(this.ctx, { sync: true, bpm: 120, division: "1/8D", feedback: 0.38, filterFreq: 3800, pingPong: true, mix: 1.0 }),
      -8
    );
    this.reverbBus.output.connect(this.masterBus);
    this.delayBus.output.connect(this.masterBus);

    this.masterEQ = new ParametricEQ(this.ctx);
    eqRuntime.attach(this.masterEQ); // v1.3 EQ
    this.masterSaturator = new Saturator(this.ctx);
    this.masterMultiband = new MultibandCompressor(this.ctx);
    this.masterImager = new StereoImager(this.ctx);
    this.masterLimiter = new TruePeakLimiter(this.ctx);
    this.masterGain = this.ctx.createGain();

    // Monitor bus allows switching between Mix (A) and Reference (B) BEFORE analysers & meters
    this.mixMonitorGain = this.ctx.createGain();
    this.monitorBus = this.ctx.createGain();

    // Spectrum analyser (mono-summed FFT)
    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 4096;

    // Stereo metering tap for L/R Peak, BS.1770 LUFS, LRA & Vectorscope
    this.splitterL = this.ctx.createChannelSplitter(2);
    this.analyserL = this.ctx.createAnalyser();
    this.analyserR = this.ctx.createAnalyser();
    this.analyserL.fftSize = 2048;
    this.analyserR.fftSize = 2048;

    // Wire Master Chain:
    // masterBus -> EQ -> Saturator -> Multiband -> StereoImager -> TruePeakLimiter -> masterGain -> mixMonitorGain -> monitorBus
    // monitorBus -> masterAnalyser -> destination, splitterL -> analyserL/R, workletMeter.tap
    this.masterBus.connect(this.masterEQ.input);
    this.masterEQ.output.connect(this.masterSaturator.input);
    this.masterSaturator.output.connect(this.masterMultiband.input);
    this.masterMultiband.output.connect(this.masterImager.input);
    this.masterImager.output.connect(this.masterLimiter.input);
    this.masterLimiter.output.connect(this.masterGain);
    this.masterGain.connect(this.mixMonitorGain);
    this.mixMonitorGain.connect(this.monitorBus);

    this.monitorBus.connect(this.masterAnalyser);
    this.monitorBus.connect(this.splitterL);
    this.splitterL.connect(this.analyserL, 0);
    this.splitterL.connect(this.analyserR, 1);
    this.masterAnalyser.connect(this.ctx.destination);

    this.lufsMeter = new LUFSMeter(this.ctx.sampleRate);

    // Upgrade to AudioWorklet DSP asynchronously (non-blocking; fallback stays active meanwhile).
    this.workletsReady = this._initWorklets();
  }

  /**
   * Load worklets and, when available, swap in the lookahead limiter and attach the
   * audio-thread loudness meter to the monitor bus.
   * @returns {Promise<boolean>}
   */
  async _initWorklets() {
    try {
      const ok = await loadWorkletModules(this.ctx);
      if (!ok) return false;
      if (this.useWorkletLimiter) {
        const lim = await createLimiter(this.ctx);
        if (lim.kind === "worklet-lookahead") {
          swapLimiter(this, lim);
          this.limiterKind = "worklet-lookahead";
        }
      }
      try {
        this.workletMeter = new WorkletMeter(this.ctx);
        this.monitorBus.connect(this.workletMeter.tap);
      } catch (err) {
        console.warn("AetherMix: worklet meter unavailable, using analyser-based metering.", err);
        this.workletMeter = null;
      }
      this._notify();
      return true;
    } catch (err) {
      console.warn("AetherMix: worklet init failed.", err);
      return false;
    }
  }

  async ensureRunning() {
    this.init();
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  onChange(fn) {
    this._onChangeListeners.add(fn);
  }

  getPdcPlan() {
    return computeSessionPdcPlan(this);
  }

  setPdcEnabled(enabled) {
    this.pdcEnabled = Boolean(enabled);
    applyLivePdc(this);
    this._notify();
  }

  _notify() {
    applyLivePdc(this);
    for (const fn of this._onChangeListeners) fn();
  }

  /** Connect a track's output and aux sends to the engine buses. */
  _connectTrackToBuses(track) {
    try { track.output.connect(this.masterBus); } catch {}
    if (this.reverbBus) {
      try { track.sendReverbGain.connect(this.reverbBus.input); } catch {}
    }
    if (this.delayBus) {
      try { track.sendDelayGain.connect(this.delayBus.input); } catch {}
    }
  }

  /**
   * Decode an uploaded audio File and add it as a new Track.
   * @param {File} file
   * @returns {Promise<Track>}
   */
  async loadAudioFile(file) {
    this.init();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer);
    const name = file.name.replace(/.[^/.]+$/, "");
    return this.addTrack(name, audioBuffer);
  }

  /**
   * Add a Track from an AudioBuffer and connect it to the master and aux buses.
   * @param {string} name
   * @param {AudioBuffer} buffer
   * @param {{ id?: string, color?: string }} [opts]
   * @returns {Track}
   */
  addTrack(name, buffer, opts = {}) {
    this.init();
    const id = opts.id || `trk_${this._trackSeq++}`;
    const color = opts.color || TRACK_COLORS[(this.tracks.length) % TRACK_COLORS.length];
    const track = new Track(this.ctx, { id, name, buffer, color });
    this._connectTrackToBuses(track);
    this.tracks.push(track);
    debugRegistry.trackTrack(track);
    this.updateMuteSolo();
    this._notify();
    return track;
  }

  removeTrack(trackId, opts = {}) {
    const idx = this.tracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const removed = this.tracks[idx];
    debugRegistry.untrackTrack(removed);
    for (const slot of removed.inserts || []) {
      debugRegistry.untrackInsert(slot);
      try { slot.processor.input?.disconnect(); } catch {}
      try { slot.processor.output?.disconnect(); } catch {}
      try { if (typeof slot.processor.dispose === "function") slot.processor.dispose(); } catch {}
    }
    removed.disconnect();
    if (!this._removedTrackCache) this._removedTrackCache = new Map();
    if (opts.cache !== false) {
      this._removedTrackCache.set(trackId, removed);
      // Bounded LRU cap (max 8 removed tracks for undo) prevents unbounded AudioBuffer/node retention
      while (this._removedTrackCache.size > 8) {
        const oldestKey = this._removedTrackCache.keys().next().value;
        const evicted = this._removedTrackCache.get(oldestKey);
        this._removedTrackCache.delete(oldestKey);
        if (evicted) { evicted.buffer = null; evicted.inserts = []; }
      }
    } else {
      removed.buffer = null;
      removed.inserts = [];
    }
    this.tracks.splice(idx, 1);
    this.updateMuteSolo();
    this._notify();
  }

  purgeRemovedTrackCache() {
    if (!this._removedTrackCache) return;
    for (const tr of this._removedTrackCache.values()) {
      tr.buffer = null;
      tr.inserts = [];
    }
    this._removedTrackCache.clear();
  }

  setTrackMute(trackId, mute) {
    const t = this.tracks.find((tr) => tr.id === trackId);
    if (!t) return;
    t.mute = Boolean(mute);
    this.updateMuteSolo();
  }

  setTrackSolo(trackId, solo) {
    const t = this.tracks.find((tr) => tr.id === trackId);
    if (!t) return;
    t.solo = Boolean(solo);
    this.updateMuteSolo();
  }

  updateMuteSolo() {
    const anySolo = this.tracks.some((t) => t.solo);
    for (const t of this.tracks) {
      const effectiveMute = anySolo ? !t.solo : t.mute;
      t.setEffectiveMute(effectiveMute);
    }
  }

  setMasterVolume(db) {
    this.masterVolumeDb = Math.max(-60, Math.min(12, db));
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(dbToGain(this.masterVolumeDb), this.ctx.currentTime, 0.01);
    }
  }

  getDuration() {
    if (this.tracks.length === 0) return 0;
    return Math.max(...this.tracks.map((t) => (t.buffer ? t.buffer.duration : 0)));
  }

  getCurrentTime() {
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    const dur = this.getDuration();
    const elapsed = this.ctx.currentTime - this.startTime;
    if (dur <= 0) return 0;
    return this.loop ? elapsed % dur : Math.min(elapsed, dur);
  }

  async play() {
    if (this.tracks.length === 0) return;
    await this.ensureRunning();
    if (this.isPlaying) return;

    const dur = this.getDuration();
    if (this.pauseOffset >= dur) this.pauseOffset = 0;

    this.startTime = this.ctx.currentTime - this.pauseOffset;
    for (const t of this.tracks) {
      t.start(this.pauseOffset, this.loop);
    }
    this.isPlaying = true;
    this._notify();
  }

  pause() {
    if (!this.isPlaying) return;
    this.pauseOffset = this.getCurrentTime();
    for (const t of this.tracks) t.stop();
    this.isPlaying = false;
    this._notify();
  }

  stop() {
    for (const t of this.tracks) t.stop();
    this.isPlaying = false;
    this.pauseOffset = 0;
    this.resetMeters();
    this._notify();
  }

  resetMeters() {
    if (this.lufsMeter) this.lufsMeter.reset();
    if (this.workletMeter) this.workletMeter.reset();
  }

  seek(timeSec) {
    const dur = this.getDuration();
    const clamped = Math.max(0, Math.min(dur, timeSec));
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      for (const t of this.tracks) t.stop();
      this.isPlaying = false;
    }
    this.pauseOffset = clamped;
    if (wasPlaying) this.play();
  }

  /** Return the latest time-domain stereo monitor buffers for vectorscope/correlation. */
  getStereoBuffers() {
    return { left: this._bufL, right: this._bufR };
  }

  /** Sample live monitor L/R peaks and advance the BS.1770 LUFS + LRA meter. */
  pollMeters() {
    if (!this.analyserL || !this.analyserR || !this.lufsMeter) {
      return {
        leftDb: -100, rightDb: -100, momentary: -70, shortTerm: -70, integrated: -70,
        lra: 0, truePeak: -100, peakHold: -100, monitorSource: this.monitorSource
      };
    }
    this.analyserL.getFloatTimeDomainData(this._bufL);
    this.analyserR.getFloatTimeDomainData(this._bufR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this._bufL.length; i++) {
      const aL = Math.abs(this._bufL[i]);
      const aR = Math.abs(this._bufR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    if (this.isPlaying || this.monitorSource === "B") {
      this.lufsMeter.processLiveBlock(this._bufL, this._bufR);
    }

    const wm = this.workletMeter ? this.workletMeter.read() : null;
    if (wm) {
      const fin = (v, floor) => (Number.isFinite(v) ? v : floor);
      return {
        leftDb: gainToDb(peakL),
        rightDb: gainToDb(peakR),
        momentary: fin(wm.momentary, -70),
        shortTerm: fin(wm.shortTerm, -70),
        integrated: fin(wm.integrated, -70),
        lra: fin(wm.lra, 0),
        truePeak: fin(wm.truePeak, -100),
        peakHold: fin(wm.peakHold, -100),
        monitorSource: this.monitorSource,
        source: "worklet"
      };
    }
    return {
      leftDb: gainToDb(peakL),
      rightDb: gainToDb(peakR),
      momentary: this.lufsMeter.momentaryLUFS,
      shortTerm: this.lufsMeter.shortTermLUFS,
      integrated: this.lufsMeter.integratedLUFS,
      lra: this.lufsMeter.lraLU || 0,
      truePeak: this.lufsMeter.truePeakDb,
      peakHold: this.lufsMeter.peakHoldDb,
      monitorSource: this.monitorSource,
      source: "analyser"
    };
  }

  /**
   * Generate a 3-track musical demo session (Drums, Sub Bass, Stereo Synth Pad)
   * so users can test multi-track mixing, EQ, multiband compression, sends, and metering immediately.
   */
  generateDemoSession() {
    this.init();
    this.stop();
    while (this.tracks.length > 0) this.removeTrack(this.tracks[0].id);

    const sr = this.ctx.sampleRate;
    const duration = 8.0; // 4 bars at 120 BPM
    const len = Math.floor(sr * duration);

    // 1. Drums stem (kick + snare + hi-hat)
    const drumBuf = this.ctx.createBuffer(2, len, sr);
    const dL = drumBuf.getChannelData(0);
    const dR = drumBuf.getChannelData(1);
    const beatSamples = Math.floor(sr * 0.5);
    for (let i = 0; i < len; i++) {
      const beatIdx = Math.floor(i / beatSamples);
      const tBeat = (i % beatSamples) / sr;
      const kickEnv = Math.exp(-tBeat * 14);
      const kickFreq = 48 + 110 * Math.exp(-tBeat * 32);
      const kick = Math.sin(2 * Math.PI * kickFreq * tBeat) * kickEnv * 0.65;
      let snare = 0;
      if (beatIdx % 2 === 1) {
        const sEnv = Math.exp(-tBeat * 18);
        snare = ((Math.random() * 2 - 1) * 0.35 + Math.sin(2 * Math.PI * 190 * tBeat) * 0.25) * sEnv;
      }
      const tHat = (i % Math.floor(beatSamples / 2)) / sr;
      const hat = (Math.random() * 2 - 1) * Math.exp(-tHat * 45) * 0.14;
      dL[i] = kick + snare + hat * 0.8;
      dR[i] = kick + snare + hat * 1.1;
    }

    // 2. Warm Analog Bass stem
    const bassBuf = this.ctx.createBuffer(2, len, sr);
    const bL = bassBuf.getChannelData(0);
    const bR = bassBuf.getChannelData(1);
    const bassNotes = [55.0, 55.0, 65.41, 73.42, 49.0, 49.0, 61.74, 55.0];
    const barSamples = Math.floor(sr * 1.0);
    for (let i = 0; i < len; i++) {
      const note = bassNotes[Math.floor(i / barSamples) % bassNotes.length];
      const t = i / sr;
      const sig = (Math.sin(2 * Math.PI * note * t) * 0.6 + Math.sin(2 * Math.PI * note * 2 * t) * 0.22) * 0.42;
      bL[i] = sig;
      bR[i] = sig;
    }

    // 3. Stereo Detuned Synth Pad stem
    const padBuf = this.ctx.createBuffer(2, len, sr);
    const pL = padBuf.getChannelData(0);
    const pR = padBuf.getChannelData(1);
    const chord = [220, 261.63, 329.63, 392.0]; // Am7
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const swell = 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / 4.0 - Math.PI / 2);
      let l = 0;
      let r = 0;
      for (let c = 0; c < chord.length; c++) {
        l += Math.sin(2 * Math.PI * (chord[c] * 0.997) * t);
        r += Math.sin(2 * Math.PI * (chord[c] * 1.003) * t);
      }
      pL[i] = (l / chord.length) * 0.24 * (0.4 + 0.6 * swell);
      pR[i] = (r / chord.length) * 0.24 * (0.4 + 0.6 * swell);
    }

    this.addTrack("Drums", drumBuf);
    this.addTrack("Analog Bass", bassBuf);
    const padTrack = this.addTrack("Stereo Pad", padBuf);
    padTrack.setSendReverb(0.22);
    padTrack.setSendDelay(0.15);
  }

  /**
   * Build a track's offline signal chain (inserts -> panner -> fader) inside an OfflineAudioContext.
   */
  _buildOfflineTrack(offline, tr, bus, offRevBus, offDlyBus) {
    const src = offline.createBufferSource();
    src.buffer = tr.buffer;

    let prev = src;
    const offlineEqNodes = []; // v1.3 AUTOMATION
    for (const slot of tr.inserts) {
      const proc = createInsertProcessor(offline, slot.type, typeof slot.processor.getState === "function" ? slot.processor.getState() : null);
      if (!slot.enabled) {
        if (typeof proc.setBypass === "function") proc.setBypass(true);
        else if (typeof proc.setParams === "function") proc.setParams({ bypass: true });
      }
      prev.connect(proc.input);
      prev = proc.output;
      if (slot.type === "eq") offlineEqNodes.push(proc); // v1.3 AUTOMATION
    }

    const panner = offline.createStereoPanner();
    panner.pan.value = tr.pan;

    const gain = offline.createGain();
    gain.gain.value = dbToGain(tr.volumeDb);
    // v1.3 AUTOMATION: post-fader mute stage (static unless a mute lane exists)
    const muteGain = offline.createGain();
    const autoMuted = tr._effectiveMute && trackHasMuteAutomation(this, tr.id);
    muteGain.gain.value = autoMuted ? 0 : 1;

    prev.connect(panner);
    panner.connect(gain);
    gain.connect(muteGain);
    // v1.6 M3: Offline PDC compensation delay per track
    const pdcPlan = this.pdcEnabled !== false ? computeSessionPdcPlan(this) : null;
    const pdcSec = pdcPlan && pdcPlan.tracks.has(tr.id) ? pdcPlan.tracks.get(tr.id).compensationSec : 0;
    if (pdcSec > 0 && typeof offline.createDelay === "function") {
      const pdcNode = offline.createDelay(Math.max(1.0, pdcSec + 0.05));
      pdcNode.delayTime.value = pdcSec;
      muteGain.connect(pdcNode);
      pdcNode.connect(bus);
    } else {
      muteGain.connect(bus);
    }

    let sendRev = null;
    let sendDly = null;
    const offEq = offlineEqNodes[0] || null; // v1.3 AUTOMATION: mirrors the track's first EQ insert
    // v1.3 AUTOMATION: create sends when automated even if the static send level is 0
    if (offRevBus && (tr.sendReverbLevel > 0 || trackHasSendAutomation(this, tr.id, "sendReverb"))) {
      const sr = offline.createGain();
      sr.gain.value = tr.sendReverbLevel;
      muteGain.connect(sr);
      sr.connect(offRevBus.input);
      sendRev = sr;
    }
    if (offDlyBus && (tr.sendDelayLevel > 0 || trackHasSendAutomation(this, tr.id, "sendDelay"))) {
      const sd = offline.createGain();
      sd.gain.value = tr.sendDelayLevel;
      muteGain.connect(sd);
      sd.connect(offDlyBus.input);
      sendDly = sd;
    }

    src.start(0);
    return { panner, gain, muteGain, sendReverb: sendRev, sendDelay: sendDly, eq: offEq }; // v1.3 AUTOMATION
  }

  /**
   * Render the entire multi-track mix + send/return aux buses + master chain offline.
   * @param {{ sampleRate?: number, workletLimiter?: boolean }} [opts]
   * @returns {Promise<AudioBuffer>}
   */
  async renderOffline(opts = {}) {
    // v1.3 MIXER: sessions using groups, VCAs, trim, polarity or width render through the mixer renderer
    if (typeof this.renderOfflineWithMixer === "function" && !opts.__legacyMixer) {
      return this.renderOfflineWithMixer(opts, (o) => this.renderOffline({ ...(o || {}), __legacyMixer: true }));
    }
    const duration = this.getDuration();
    if (duration <= 0) throw new Error("No audio tracks loaded to render.");
    const sampleRate = opts.sampleRate || (this.ctx ? this.ctx.sampleRate : 48000);
    const frameCount = Math.ceil(duration * sampleRate);
    const offline = new OfflineAudioContext(2, frameCount, sampleRate);
    await prepareDspContext(offline); // v1.3 DSP: load DSP worklet before building inserts

    // Rebuild master chain in OfflineAudioContext
    const bus = offline.createGain();

    let offRevBus = null;
    let offDlyBus = null;
    if (this.reverbBus) {
      offRevBus = new AuxReturnBus(offline, new ConvolutionReverb(offline, this.reverbBus.effect.getState()), this.reverbBus.returnDb);
      offRevBus.setState(this.reverbBus.getState());
      offRevBus.output.connect(bus);
    }
    if (this.delayBus) {
      offDlyBus = new AuxReturnBus(offline, new StereoDelay(offline, this.delayBus.effect.getState()), this.delayBus.returnDb);
      offDlyBus.setState(this.delayBus.getState());
      offDlyBus.output.connect(bus);
    }

    const eq = new ParametricEQ(offline);
    eqRuntime.attach(eq); // v1.3 EQ (before setState so band counts restore exactly)
    eq.setState(this.masterEQ.getState());
    const sat = new Saturator(offline);
    sat.setState(this.masterSaturator.getState());
    const mb = new MultibandCompressor(offline);
    mb.setState(this.masterMultiband.getState());
    const img = new StereoImager(offline);
    img.setState(this.masterImager.getState());
    let lim = new TruePeakLimiter(offline);
    lim.setState(this.masterLimiter.getState());
    if (this.limiterKind === "worklet-lookahead" && opts.workletLimiter !== false) {
      try {
        const wl = await Promise.race([
          createLimiter(offline),
          new Promise((res) => setTimeout(() => res(null), 3000))
        ]);
        if (wl && wl.kind === "worklet-lookahead") {
          wl.setState(this.masterLimiter.getState());
          lim = wl;
        }
      } catch (err) {
        console.warn("AetherMix: offline worklet limiter unavailable, using fallback.", err);
      }
    }
    const outGain = offline.createGain();
    outGain.gain.value = dbToGain(this.masterVolumeDb);

    bus.connect(eq.input);
    eq.output.connect(sat.input);
    sat.output.connect(mb.input);
    mb.output.connect(img.input);
    // v1.3 DSP: optional master DSP rack (ends with the clipper) sits before the limiter
    const dspRack = createOfflineMasterDsp(offline, this);
    img.output.connect(dspRack.input);
    dspRack.output.connect(lim.input);
    lim.output.connect(outGain);
    outGain.connect(offline.destination);

    // Rebuild active tracks
    const anySolo = this.tracks.some((t) => t.solo);
    const autoNodes = []; // v1.3 AUTOMATION
    for (const tr of this.tracks) {
      if (!tr.buffer) continue;
      const muted = anySolo ? !tr.solo : tr.mute;
      // v1.3 AUTOMATION: keep tracks with mute automation (mute node starts closed unless solo-silenced)
      if (muted && !(trackHasMuteAutomation(this, tr.id) && !(anySolo && !tr.solo))) continue;
      const nodes = this._buildOfflineTrack(offline, tr, bus, offRevBus, offDlyBus);
      autoNodes.push({ track: tr, nodes });
    }
    await eqRuntime.prepareContext(offline); // v1.3 EQ: dynamic EQ worklet ready before automation & rendering
    applyOfflineAutomation(this, offline, autoNodes, { eq, outGain, limiter: lim }, { duration }); // v1.3 AUTOMATION
    const closedLoopStages = snapshotClosedLoop(this);
    const rendered = await offline.startRendering();
    return applyClosedLoopOffline(rendered, closedLoopStages);
  }

  /**
   * Render a single track stem offline (through its per-track insert chain, pan, fader, and optional sends).
   * @param {Track} track
   * @param {{ sampleRate?: number, includeSends?: boolean }} [opts]
   * @returns {Promise<AudioBuffer>}
   */
  async renderStemOffline(track, opts = {}) {
    if (!track || !track.buffer) throw new Error("Track has no audio buffer.");
    const duration = this.getDuration() || track.buffer.duration;
    const sampleRate = opts.sampleRate || (this.ctx ? this.ctx.sampleRate : 48000);
    const frameCount = Math.ceil(duration * sampleRate);
    const offline = new OfflineAudioContext(2, frameCount, sampleRate);
    await prepareDspContext(offline); // v1.3 DSP
    const bus = offline.createGain();

    let offRevBus = null;
    let offDlyBus = null;
    if (opts.includeSends !== false) {
      if (this.reverbBus && (track.sendReverbLevel > 0 || trackHasSendAutomation(this, track.id, "sendReverb"))) { // v1.3 AUTOMATION
        offRevBus = new AuxReturnBus(offline, new ConvolutionReverb(offline, this.reverbBus.effect.getState()), this.reverbBus.returnDb);
        offRevBus.setState(this.reverbBus.getState());
        offRevBus.output.connect(bus);
      }
      if (this.delayBus && (track.sendDelayLevel > 0 || trackHasSendAutomation(this, track.id, "sendDelay"))) { // v1.3 AUTOMATION
        offDlyBus = new AuxReturnBus(offline, new StereoDelay(offline, this.delayBus.effect.getState()), this.delayBus.returnDb);
        offDlyBus.setState(this.delayBus.getState());
        offDlyBus.output.connect(bus);
      }
    }

    // v1.3 MIXER: stems include trim/polarity/width/VCA and, when routed, the track's group bus
    if (typeof this._renderStemWithMixer === "function" && this._stemNeedsMixer && this._stemNeedsMixer(track)) {
      return this._renderStemWithMixer(track, opts, offline, bus, offRevBus, offDlyBus);
    }
    const nodes = this._buildOfflineTrack(offline, track, bus, offRevBus, offDlyBus);
    bus.connect(offline.destination);
    await eqRuntime.prepareContext(offline); // v1.3 EQ: ready before automation & rendering
    applyOfflineAutomation(this, offline, [{ track, nodes }], null, { duration }); // v1.3 AUTOMATION
    return offline.startRendering();
  }

  /**
   * Render offline, optionally loudness-normalize and verify true peak, and encode as WAV.
   * Backward compatible: exportWav(24) or exportWav({ bitDepth, dither, normalize, targetLUFS, ceilingDb }).
   * @param {16 | 24 | 32 | object} [opts=24]
   * @returns {Promise<{ blob: Blob, buffer: any, verification: object }>}
   */
  async exportWav(opts = 24) {
    const cfg = typeof opts === "number" ? { bitDepth: opts } : (opts || {});
    const bitDepth = cfg.bitDepth === 16 || cfg.bitDepth === 32 ? cfg.bitDepth : 24;
    const dither = cfg.dither || "tpdf";
    const rendered = await this.renderOffline();
    const verification = normalizeAndVerifyBuffer(rendered, {
      normalize: Boolean(cfg.normalize),
      targetLUFS: typeof cfg.targetLUFS === "number" ? cfg.targetLUFS : -14,
      ceilingDb: typeof cfg.ceilingDb === "number" ? cfg.ceilingDb : (this.masterLimiter ? this.masterLimiter.ceilingDb : -1.0),
      enforceCeiling: cfg.enforceCeiling !== false
    });
    const includeBwf = Boolean(cfg.includeBwf);
    const bwfMetadata = includeBwf ? {
      description: cfg.description || "AetherMix Pro Master",
      originator: "AetherMix Pro v1.5",
      integratedLufs: verification.finalLUFS,
      loudnessRangeLu: verification.lraLU,
      maxTruePeakDbTp: verification.verifiedTruePeakDb,
    } : null;
    const blob = encodeWavBlob(verification.buffer, bitDepth, { dither, includeBwf, bwfMetadata });
    return { blob, buffer: verification.buffer, verification };
  }

  /**
   * Render offline, apply optional loudness normalization & true-peak verification, and encode
   * compressed audio via MediaRecorder (WebM/Opus or OGG/Opus).
   * @param {object} [opts]
   * @returns {Promise<{ blob: Blob, mimeType: string, ext: string, verification: object }>}
   */
  async exportCompressed(opts = {}) {
    await this.ensureRunning();
    const rendered = await this.renderOffline();
    const verification = normalizeAndVerifyBuffer(rendered, {
      normalize: Boolean(opts.normalize),
      targetLUFS: typeof opts.targetLUFS === "number" ? opts.targetLUFS : -14,
      ceilingDb: typeof opts.ceilingDb === "number" ? opts.ceilingDb : (this.masterLimiter ? this.masterLimiter.ceilingDb : -1.0),
      enforceCeiling: opts.enforceCeiling !== false
    });
    const res = await exportCompressedAudio(this.ctx, verification.buffer, {
      mimeType: opts.mimeType,
      audioBitsPerSecond: opts.audioBitsPerSecond || 192000
    });
    return { ...res, verification };
  }

  /**
   * Export each track as an individual WAV stem.
   * @param {{ bitDepth?: 16|24|32, dither?: "tpdf"|"noise-shaped"|"none", includeSends?: boolean }} [opts]
   * @returns {Promise<Array<{ trackId: string, name: string, blob: Blob }>>}
   */
  async exportStems(opts = {}) {
    if (this.tracks.length === 0) throw new Error("No tracks loaded to export.");
    const bitDepth = opts.bitDepth === 16 || opts.bitDepth === 32 ? opts.bitDepth : 24;
    const dither = opts.dither || "tpdf";
    const results = [];
    for (const tr of this.tracks) {
      if (!tr.buffer) continue;
      const buf = await this.renderStemOffline(tr, { includeSends: opts.includeSends });
      const blob = encodeWavBlob(buf, bitDepth, { dither });
      results.push({ trackId: tr.id, name: tr.name, blob });
    }
    // v1.3 MIXER: optionally append one stem per subgroup bus (members summed through the bus)
    if (opts.includeGroups && typeof this.renderGroupStems === "function") {
      results.push(...await this.renderGroupStems({ bitDepth, dither }));
    }
    return results;
  }
}

// v1.3 MIXER: expose the private insert factory to the offline mixer renderer (groups.js)
setOfflineInsertFactory((offline, slot) => {
  const proc = createInsertProcessor(offline, slot.type, typeof slot.processor.getState === "function" ? slot.processor.getState() : null);
  if (!slot.enabled) {
    if (typeof proc.setBypass === "function") proc.setBypass(true);
    else if (typeof proc.setParams === "function") proc.setParams({ bypass: true });
  }
  return proc;
});
