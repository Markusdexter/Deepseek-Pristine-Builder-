/**
 * AetherMix Pro — Multi-Track Audio Engine & Offline WAV Exporter
 * Manages Web Audio API AudioContext, multi-track routing, insert chains,
 * master mastering chain, transport, synthesized demo stems, and OfflineAudioContext WAV export.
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
import { LUFSMeter } from "./metering.js";
import { loadWorkletModules, createLimiter, WorkletMeter, swapLimiter } from "./worklet-host.js";

const TRACK_COLORS = ["#00d2ff", "#ff9f1c", "#2ee59d", "#a855f7", "#ff4d6d", "#facc15"];

/**
 * Represents a single audio track with per-track 3-band EQ, compressor insert,
 * pan, fader gain, mute/solo state, and peak metering analyser.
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

    /** @type {AudioBufferSourceNode | null} */
    this.source = null;

    // Track signal chain: input -> 3-band EQ -> Compressor -> Panner -> Fader -> Analyser -> Output
    this.input = ctx.createGain();
    this.eq = new ParametricEQ(ctx, [
      { name: "Low", type: "lowshelf", frequency: 100, gain: 0, Q: 0.707, enabled: true },
      { name: "Mid", type: "peaking", frequency: 1000, gain: 0, Q: 1.0, enabled: true },
      { name: "High", type: "highshelf", frequency: 8000, gain: 0, Q: 0.707, enabled: true }
    ]);

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = 0;
    this.compressor.ratio.value = 1;
    this.compressor.attack.value = 0.01;
    this.compressor.release.value = 0.12;

    this.panner = ctx.createStereoPanner();
    this.gainNode = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this._meterBuf = new Float32Array(this.analyser.fftSize);
    this.output = ctx.createGain();

    this.input.connect(this.eq.input);
    this.eq.output.connect(this.compressor);
    this.compressor.connect(this.panner);
    this.panner.connect(this.gainNode);
    this.gainNode.connect(this.analyser);
    this.analyser.connect(this.output);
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
    const now = this.ctx.currentTime;
    this.compressor.threshold.setValueAtTime(this.compBypass ? 0 : this.compThreshold, now);
    this.compressor.ratio.setValueAtTime(this.compBypass ? 1 : this.compRatio, now);
  }

  _applyGain() {
    const target = this._effectiveMute ? 0 : dbToGain(this.volumeDb);
    this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.01);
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
  }
}

/**
 * Main AetherMix Pro AudioEngine: manages AudioContext, tracks, master chain,
 * transport, live metering taps, demo stem generator, and offline WAV export.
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

    // Master chain instances (initialized in init())
    this.masterBus = null;
    this.masterEQ = null;
    this.masterSaturator = null;
    this.masterMultiband = null;
    this.masterImager = null;
    this.masterLimiter = null;
    this.masterGain = null;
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
  }

  /** Initialize AudioContext and wire the full master processing chain. */
  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    this.masterBus = this.ctx.createGain();
    this.masterEQ = new ParametricEQ(this.ctx);
    this.masterSaturator = new Saturator(this.ctx);
    this.masterMultiband = new MultibandCompressor(this.ctx);
    this.masterImager = new StereoImager(this.ctx);
    this.masterLimiter = new TruePeakLimiter(this.ctx);
    this.masterGain = this.ctx.createGain();

    // Spectrum analyser (mono-summed FFT)
    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 4096;

    // Stereo metering tap for L/R Peak & BS.1770 LUFS
    this.splitterL = this.ctx.createChannelSplitter(2);
    this.analyserL = this.ctx.createAnalyser();
    this.analyserR = this.ctx.createAnalyser();
    this.analyserL.fftSize = 2048;
    this.analyserR.fftSize = 2048;

    // Wire Master Chain:
    // masterBus -> EQ -> Saturator -> Multiband -> StereoImager -> TruePeakLimiter -> masterGain -> Analyser -> Destination
    this.masterBus.connect(this.masterEQ.input);
    this.masterEQ.output.connect(this.masterSaturator.input);
    this.masterSaturator.output.connect(this.masterMultiband.input);
    this.masterMultiband.output.connect(this.masterImager.input);
    this.masterImager.output.connect(this.masterLimiter.input);
    this.masterLimiter.output.connect(this.masterGain);
    this.masterGain.connect(this.masterAnalyser);
    this.masterGain.connect(this.splitterL);
    this.splitterL.connect(this.analyserL, 0);
    this.splitterL.connect(this.analyserR, 1);
    this.masterAnalyser.connect(this.ctx.destination);

    this.lufsMeter = new LUFSMeter(this.ctx.sampleRate);

    // Upgrade to AudioWorklet DSP asynchronously (non-blocking; fallback stays active meanwhile).
    this.workletsReady = this._initWorklets();
  }

  /**
   * Load worklets and, when available, swap in the lookahead limiter and attach the
   * audio-thread loudness meter to the master output.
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
        this.masterGain.connect(this.workletMeter.tap);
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

  _notify() {
    for (const fn of this._onChangeListeners) fn();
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
   * Add a Track from an AudioBuffer and connect it to the master bus.
   * @param {string} name
   * @param {AudioBuffer} buffer
   * @returns {Track}
   */
  addTrack(name, buffer) {
    this.init();
    const id = `trk_${this._trackSeq++}`;
    const color = TRACK_COLORS[(this.tracks.length) % TRACK_COLORS.length];
    const track = new Track(this.ctx, { id, name, buffer, color });
    track.output.connect(this.masterBus);
    this.tracks.push(track);
    this.updateMuteSolo();
    this._notify();
    return track;
  }

  removeTrack(trackId) {
    const idx = this.tracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    // Retain the removed Track (and its AudioBuffer) so undo / session restore can bring it back.
    if (!this._removedTrackCache) this._removedTrackCache = new Map();
    this._removedTrackCache.set(trackId, this.tracks[idx]);
    this.tracks[idx].disconnect();
    this.tracks.splice(idx, 1);
    this.updateMuteSolo();
    this._notify();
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
    if (this.lufsMeter) this.lufsMeter.reset();
    if (this.workletMeter) this.workletMeter.reset();
    this._notify();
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

  /** Sample live master L/R peaks and advance the BS.1770 LUFS meter. */
  pollMeters() {
    if (!this.analyserL || !this.analyserR || !this.lufsMeter) {
      return { leftDb: -100, rightDb: -100, momentary: -70, shortTerm: -70, integrated: -70, truePeak: -100, peakHold: -100 };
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

    if (this.isPlaying) {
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
        truePeak: fin(wm.truePeak, -100),
        peakHold: fin(wm.peakHold, -100),
        source: "worklet"
      };
    }
    return {
      leftDb: gainToDb(peakL),
      rightDb: gainToDb(peakR),
      momentary: this.lufsMeter.momentaryLUFS,
      shortTerm: this.lufsMeter.shortTermLUFS,
      integrated: this.lufsMeter.integratedLUFS,
      truePeak: this.lufsMeter.truePeakDb,
      peakHold: this.lufsMeter.peakHoldDb,
      source: "analyser"
    };
  }

  /**
   * Generate a 3-track musical demo session (Drums, Sub Bass, Stereo Synth Pad)
   * so users can test multi-track mixing, EQ, multiband compression, and metering immediately.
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
      // Kick on every beat
      const kickEnv = Math.exp(-tBeat * 14);
      const kickFreq = 48 + 110 * Math.exp(-tBeat * 32);
      const kick = Math.sin(2 * Math.PI * kickFreq * tBeat) * kickEnv * 0.65;
      // Snare on beats 1 and 3
      let snare = 0;
      if (beatIdx % 2 === 1) {
        const sEnv = Math.exp(-tBeat * 18);
        snare = ((Math.random() * 2 - 1) * 0.35 + Math.sin(2 * Math.PI * 190 * tBeat) * 0.25) * sEnv;
      }
      // 8th-note hi-hat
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
      const env = Math.min(1, ((i % barSamples) / (sr * 0.02))) * Math.exp(-((i % barSamples) / sr) * 1.2);
      const sig = (Math.sin(2 * Math.PI * note * t) * 0.55 + Math.sin(4 * Math.PI * note * t) * 0.2) * env * 0.5;
      bL[i] = sig;
      bR[i] = sig;
    }

    // 3. Wide Stereo Synth Pad stem
    const padBuf = this.ctx.createBuffer(2, len, sr);
    const pL = padBuf.getChannelData(0);
    const pR = padBuf.getChannelData(1);
    const chord = [220.0, 261.63, 329.63, 392.0];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const lfo = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.5 * t);
      let sL = 0;
      let sR = 0;
      for (let n = 0; n < chord.length; n++) {
        const f = chord[n];
        sL += Math.sin(2 * Math.PI * (f - 0.6) * t + n) * 0.11;
        sR += Math.sin(2 * Math.PI * (f + 0.6) * t + n * 1.3) * 0.11;
      }
      pL[i] = sL * lfo;
      pR[i] = sR * lfo;
    }

    this.addTrack("Drums Bus", drumBuf);
    this.addTrack("Analog Bass", bassBuf);
    this.addTrack("Stereo Pad", padBuf);
  }

  /**
   * Render the entire multi-track mix + master chain offline using OfflineAudioContext.
   * @param {{ sampleRate?: number }} [opts]
   * @returns {Promise<AudioBuffer>}
   */
  async renderOffline(opts = {}) {
    const duration = this.getDuration();
    if (duration <= 0) throw new Error("No audio tracks loaded to render.");
    const sampleRate = opts.sampleRate || (this.ctx ? this.ctx.sampleRate : 48000);
    const frameCount = Math.ceil(duration * sampleRate);
    const offline = new OfflineAudioContext(2, frameCount, sampleRate);

    // Rebuild master chain in OfflineAudioContext
    const bus = offline.createGain();
    const eq = new ParametricEQ(offline);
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
    img.output.connect(lim.input);
    lim.output.connect(outGain);
    outGain.connect(offline.destination);

    // Rebuild active tracks
    const anySolo = this.tracks.some((t) => t.solo);
    for (const tr of this.tracks) {
      if (!tr.buffer) continue;
      const muted = anySolo ? !tr.solo : tr.mute;
      if (muted) continue;

      const src = offline.createBufferSource();
      src.buffer = tr.buffer;

      const trEq = new ParametricEQ(offline);
      trEq.setState(tr.eq.getState());

      const trComp = offline.createDynamicsCompressor();
      trComp.threshold.value = tr.compBypass ? 0 : tr.compThreshold;
      trComp.ratio.value = tr.compBypass ? 1 : tr.compRatio;
      trComp.attack.value = 0.01;
      trComp.release.value = 0.12;

      const panner = offline.createStereoPanner();
      panner.pan.value = tr.pan;

      const gain = offline.createGain();
      gain.gain.value = dbToGain(tr.volumeDb);

      src.connect(trEq.input);
      trEq.output.connect(trComp);
      trComp.connect(panner);
      panner.connect(gain);
      gain.connect(bus);
      src.start(0);
    }

    return offline.startRendering();
  }

  /**
   * Render offline and encode as a RIFF WAV Blob (16-bit or 24-bit PCM with TPDF dither).
   * @param {16 | 24} [bitDepth=24]
   * @returns {Promise<{ blob: Blob, buffer: AudioBuffer }>}
   */
  async exportWav(bitDepth = 24) {
    const rendered = await this.renderOffline();
    const blob = encodeWavBlob(rendered, bitDepth);
    return { blob, buffer: rendered };
  }
}

/**
 * Encode a stereo AudioBuffer into a standard RIFF WAVE Blob (16-bit or 24-bit PCM with TPDF dither).
 * @param {AudioBuffer} audioBuffer
 * @param {16 | 24} [bitDepth=24]
 * @returns {Blob}
 */
/**
 * Encode an AudioBuffer-like object into a RIFF WAVE ArrayBuffer (DOM-free, testable in Node).
 * @param {{ numberOfChannels: number, sampleRate: number, length: number, getChannelData(ch:number): Float32Array }} audioBuffer
 * @param {16 | 24} [bitDepth=24]
 * @param {{ dither?: boolean }} [opts]
 * @returns {ArrayBuffer}
 */
export function encodeWavArrayBuffer(audioBuffer, bitDepth = 24, opts = {}) {
  const useDither = opts.dither !== false;
  const numChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = bitDepth === 16 ? 2 : 3;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(audioBuffer.getChannelData(ch));

  const maxInt = bitDepth === 16 ? 32767 : 8388607;
  let offset = 44;

  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      // Triangular PDF dither (+/- 1 LSB)
      const dither = useDither ? (Math.random() - Math.random()) / maxInt : 0;
      const clamped = Math.max(-1, Math.min(1, channels[ch][i] + dither));
      const intVal = Math.round(clamped * maxInt);

      if (bitDepth === 16) {
        view.setInt16(offset, intVal, true);
        offset += 2;
      } else {
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      }
    }
  }

  return arrayBuffer;
}

/**
 * Encode a stereo AudioBuffer into a RIFF WAVE Blob (16-bit or 24-bit PCM with TPDF dither).
 * @param {AudioBuffer} audioBuffer
 * @param {16 | 24} [bitDepth=24]
 * @returns {Blob}
 */
export function encodeWavBlob(audioBuffer, bitDepth = 24) {
  return new Blob([encodeWavArrayBuffer(audioBuffer, bitDepth)], { type: "audio/wav" });
}
