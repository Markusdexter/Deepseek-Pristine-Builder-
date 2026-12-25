/**
 * AetherMix Pro — Web Audio DSP Effects & Master Processors
 * Real Web Audio API nodes: BiquadFilterNode, DynamicsCompressorNode,
 * WaveShaperNode, ChannelSplitterNode, ChannelMergerNode.
 */

/**
 * Convert decibels to linear gain.
 * @param {number} db
 * @returns {number}
 */
export function dbToGain(db) {
  if (db <= -100) return 0;
  return Math.pow(10, db / 20);
}

/**
 * Convert linear gain to decibels.
 * @param {number} gain
 * @returns {number}
 */
export function gainToDb(gain) {
  if (gain <= 1e-6) return -100;
  return 20 * Math.log10(gain);
}

/**
 * 6-Band Parametric Equalizer built on cascaded BiquadFilterNodes.
 * Supports arbitrary BaseAudioContext (AudioContext or OfflineAudioContext).
 */
export class ParametricEQ {
  /**
   * @param {BaseAudioContext} ctx
   * @param {Array<{type: BiquadFilterType, frequency: number, gain: number, Q: number, enabled: boolean}>} [initialBands]
   */
  constructor(ctx, initialBands) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;

    const defaults = [
      { name: "HPF", type: "highpass", frequency: 30, gain: 0, Q: 0.707, enabled: true },
      { name: "Low Shelf", type: "lowshelf", frequency: 90, gain: 0, Q: 0.707, enabled: true },
      { name: "Low Mid", type: "peaking", frequency: 320, gain: 0, Q: 1.2, enabled: true },
      { name: "High Mid", type: "peaking", frequency: 1400, gain: 0, Q: 1.2, enabled: true },
      { name: "Presence", type: "peaking", frequency: 4800, gain: 0, Q: 1.0, enabled: true },
      { name: "Air Shelf", type: "highshelf", frequency: 10500, gain: 0, Q: 0.707, enabled: true }
    ];

    this.bandConfigs = (initialBands || defaults).map((b) => ({ ...b }));
    this.filters = this.bandConfigs.map((cfg) => {
      const f = ctx.createBiquadFilter();
      this._applyBandConfig(f, cfg);
      return f;
    });

    this._rewire();
  }

  _applyBandConfig(filter, cfg) {
    const now = this.ctx.currentTime;
    filter.type = cfg.enabled ? cfg.type : "allpass";
    // v1.3 PRISTINE (Rule 2.3): clamp fc <= 0.49 * sampleRate
    const maxFc = Math.min(20000, 0.49 * (this.ctx.sampleRate || 48000));
    filter.frequency.setValueAtTime(Math.max(20, Math.min(maxFc, cfg.frequency)), now);
    filter.Q.setValueAtTime(Math.max(0.1, Math.min(18, cfg.Q)), now);
    if (cfg.type === "peaking" || cfg.type === "lowshelf" || cfg.type === "highshelf") {
      filter.gain.setValueAtTime(cfg.enabled ? cfg.gain : 0, now);
    }
  }

  _rewire() {
    try { this.input.disconnect(); } catch {}
    for (const f of this.filters) {
      try { f.disconnect(); } catch {}
    }

    if (this.bypass || this.filters.length === 0) {
      this.input.connect(this.output);
      return;
    }

    this.input.connect(this.filters[0]);
    for (let i = 0; i < this.filters.length - 1; i++) {
      this.filters[i].connect(this.filters[i + 1]);
    }
    this.filters[this.filters.length - 1].connect(this.output);
  }

  /**
   * Update a single EQ band parameter.
   * @param {number} index
   * @param {Partial<{type: BiquadFilterType, frequency: number, gain: number, Q: number, enabled: boolean}>} patch
   */
  setBand(index, patch) {
    if (index < 0 || index >= this.bandConfigs.length) return;
    Object.assign(this.bandConfigs[index], patch);
    this._applyBandConfig(this.filters[index], this.bandConfigs[index]);
  }

  setBypass(bypass) {
    this.bypass = Boolean(bypass);
    this._rewire();
  }

  /**
   * Compute combined magnitude response in dB across a Float32Array of frequencies.
   * @param {Float32Array} frequencies
   * @returns {Float32Array}
   */
  getFrequencyResponseDb(frequencies) {
    const totalDb = new Float32Array(frequencies.length);
    if (this.bypass) return totalDb;

    const mag = new Float32Array(frequencies.length);
    const phase = new Float32Array(frequencies.length);
    for (let i = 0; i < this.filters.length; i++) {
      if (!this.bandConfigs[i].enabled) continue;
      this.filters[i].getFrequencyResponse(frequencies, mag, phase);
      for (let j = 0; j < frequencies.length; j++) {
        totalDb[j] += 20 * Math.log10(Math.max(1e-6, mag[j]));
      }
    }
    return totalDb;
  }

  getState() {
    return {
      bypass: this.bypass,
      bands: this.bandConfigs.map((b) => ({ ...b }))
    };
  }

  setState(state) {
    if (!state) return;
    if (Array.isArray(state.bands)) {
      state.bands.forEach((b, i) => this.setBand(i, b));
    }
    if (typeof state.bypass === "boolean") {
      this.setBypass(state.bypass);
    }
  }
}

/**
 * 3-Band Linkwitz-Riley 4th-Order (LR4) Multiband Compressor.
 * Splits audio into Low, Mid, and High bands via cascaded 2nd-order Butterworth filters,
 * processes each band with an independent DynamicsCompressorNode + makeup gain, then sums.
 */
export class MultibandCompressor {
  /**
   * @param {BaseAudioContext} ctx
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;

    this.lowCrossover = 250;
    this.highCrossover = 3200;

    // Linkwitz-Riley 4th-order = two cascaded Q=0.7071 Butterworth biquads
    const q = Math.SQRT1_2;

    // Low band: 2x Lowpass at lowCrossover
    this.lowLP1 = this._makeFilter("lowpass", this.lowCrossover, q);
    this.lowLP2 = this._makeFilter("lowpass", this.lowCrossover, q);

    // Mid band: 2x Highpass at lowCrossover -> 2x Lowpass at highCrossover
    this.midHP1 = this._makeFilter("highpass", this.lowCrossover, q);
    this.midHP2 = this._makeFilter("highpass", this.lowCrossover, q);
    this.midLP1 = this._makeFilter("lowpass", this.highCrossover, q);
    this.midLP2 = this._makeFilter("lowpass", this.highCrossover, q);

    // High band: 2x Highpass at highCrossover
    this.highHP1 = this._makeFilter("highpass", this.highCrossover, q);
    this.highHP2 = this._makeFilter("highpass", this.highCrossover, q);

    this.bandConfigs = [
      { name: "Low", threshold: -18, ratio: 3.0, attack: 0.015, release: 0.18, makeupDb: 0, solo: false, bypass: false },
      { name: "Mid", threshold: -16, ratio: 2.5, attack: 0.010, release: 0.14, makeupDb: 0, solo: false, bypass: false },
      { name: "High", threshold: -14, ratio: 2.5, attack: 0.005, release: 0.10, makeupDb: 0, solo: false, bypass: false }
    ];

    this.compressors = this.bandConfigs.map((cfg) => {
      const comp = ctx.createDynamicsCompressor();
      comp.knee.value = 6;
      this._applyCompConfig(comp, cfg);
      return comp;
    });

    this.makeupGains = this.bandConfigs.map((cfg) => {
      const g = ctx.createGain();
      g.gain.value = dbToGain(cfg.makeupDb);
      return g;
    });

    this._connectBands();
  }

  _makeFilter(type, freq, q) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  _applyCompConfig(comp, cfg) {
    const now = this.ctx.currentTime;
    comp.threshold.setValueAtTime(cfg.bypass ? 0 : cfg.threshold, now);
    comp.ratio.setValueAtTime(cfg.bypass ? 1 : cfg.ratio, now);
    comp.attack.setValueAtTime(cfg.attack, now);
    comp.release.setValueAtTime(cfg.release, now);
  }

  _connectBands() {
    try { this.input.disconnect(); } catch {}
    const allNodes = [
      this.lowLP1, this.lowLP2, this.midHP1, this.midHP2,
      this.midLP1, this.midLP2, this.highHP1, this.highHP2,
      ...this.compressors, ...this.makeupGains
    ];
    for (const n of allNodes) {
      try { n.disconnect(); } catch {}
    }

    if (this.bypass) {
      this.input.connect(this.output);
      return;
    }

    // Low chain
    this.input.connect(this.lowLP1);
    this.lowLP1.connect(this.lowLP2);
    this.lowLP2.connect(this.compressors[0]);
    this.compressors[0].connect(this.makeupGains[0]);
    this.makeupGains[0].connect(this.output);

    // Mid chain
    this.input.connect(this.midHP1);
    this.midHP1.connect(this.midHP2);
    this.midHP2.connect(this.midLP1);
    this.midLP1.connect(this.midLP2);
    this.midLP2.connect(this.compressors[1]);
    this.compressors[1].connect(this.makeupGains[1]);
    this.makeupGains[1].connect(this.output);

    // High chain
    this.input.connect(this.highHP1);
    this.highHP1.connect(this.highHP2);
    this.highHP2.connect(this.compressors[2]);
    this.compressors[2].connect(this.makeupGains[2]);
    this.makeupGains[2].connect(this.output);

    this._updateBandGains();
  }

  _updateBandGains() {
    const anySolo = this.bandConfigs.some((b) => b.solo);
    const now = this.ctx.currentTime;
    this.bandConfigs.forEach((cfg, i) => {
      const audible = !anySolo || cfg.solo;
      const gain = audible ? dbToGain(cfg.bypass ? 0 : cfg.makeupDb) : 0;
      this.makeupGains[i].gain.setValueAtTime(gain, now);
    });
  }

  setCrossovers(lowHz, highHz) {
    this.lowCrossover = Math.max(60, Math.min(1200, lowHz));
    this.highCrossover = Math.max(this.lowCrossover + 200, Math.min(12000, highHz));
    const now = this.ctx.currentTime;
    [this.lowLP1, this.lowLP2, this.midHP1, this.midHP2].forEach((f) =>
      f.frequency.setValueAtTime(this.lowCrossover, now)
    );
    [this.midLP1, this.midLP2, this.highHP1, this.highHP2].forEach((f) =>
      f.frequency.setValueAtTime(this.highCrossover, now)
    );
  }

  setBand(index, patch) {
    if (index < 0 || index >= this.bandConfigs.length) return;
    Object.assign(this.bandConfigs[index], patch);
    this._applyCompConfig(this.compressors[index], this.bandConfigs[index]);
    this._updateBandGains();
  }

  setBypass(bypass) {
    this.bypass = Boolean(bypass);
    this._connectBands();
  }

  /** @returns {number[]} Gain reduction in dB (negative or 0) per band */
  getGainReductions() {
    if (this.bypass) return [0, 0, 0];
    return this.compressors.map((c) => c.reduction || 0);
  }

  getState() {
    return {
      bypass: this.bypass,
      lowCrossover: this.lowCrossover,
      highCrossover: this.highCrossover,
      bands: this.bandConfigs.map((b) => ({ ...b }))
    };
  }

  setState(state) {
    if (!state) return;
    if (typeof state.lowCrossover === "number" || typeof state.highCrossover === "number") {
      this.setCrossovers(state.lowCrossover ?? this.lowCrossover, state.highCrossover ?? this.highCrossover);
    }
    if (Array.isArray(state.bands)) {
      state.bands.forEach((b, i) => this.setBand(i, b));
    }
    if (typeof state.bypass === "boolean") {
      this.setBypass(state.bypass);
    }
  }
}

/**
 * True-Peak-Aware Brickwall Mastering Limiter.
 * Combines input drive, ultra-fast brickwall DynamicsCompressorNode (20:1, 0 dB knee),
 * 4x oversampled soft safety clipper (WaveShaperNode), and exact ceiling trim.
 */
export class TruePeakLimiter {
  /**
   * @param {BaseAudioContext} ctx
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;

    this.driveDb = 0;
    this.ceilingDb = -1.0;
    this.release = 0.08;

    this.driveNode = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.ratio.value = 20;
    this.limiter.knee.value = 0;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = this.release;

    this.safetyClipper = ctx.createWaveShaper();
    this.safetyClipper.oversample = "4x";
    this.safetyClipper.curve = this._buildCeilingCurve(1.0);

    this.trimNode = ctx.createGain();
    this._applyParams();
    this._rewire();
  }

  _buildCeilingCurve(limit) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = limit * Math.tanh(x / Math.max(0.05, limit));
    }
    return curve;
  }

  _applyParams() {
    const now = this.ctx.currentTime;
    this.driveNode.gain.setValueAtTime(dbToGain(this.driveDb), now);
    this.limiter.threshold.setValueAtTime(this.ceilingDb, now);
    this.limiter.release.setValueAtTime(this.release, now);
    const ceilingLin = dbToGain(this.ceilingDb);
    this.safetyClipper.curve = this._buildCeilingCurve(ceilingLin);
    this.trimNode.gain.setValueAtTime(1.0, now);
  }

  _rewire() {
    try { this.input.disconnect(); } catch {}
    try { this.driveNode.disconnect(); } catch {}
    try { this.limiter.disconnect(); } catch {}
    try { this.safetyClipper.disconnect(); } catch {}
    try { this.trimNode.disconnect(); } catch {}

    if (this.bypass) {
      this.input.connect(this.output);
      return;
    }

    this.input.connect(this.driveNode);
    this.driveNode.connect(this.limiter);
    this.limiter.connect(this.safetyClipper);
    this.safetyClipper.connect(this.trimNode);
    this.trimNode.connect(this.output);
  }

  setParams({ driveDb, ceilingDb, release, bypass }) {
    if (typeof driveDb === "number") this.driveDb = Math.max(-12, Math.min(18, driveDb));
    if (typeof ceilingDb === "number") this.ceilingDb = Math.max(-6, Math.min(-0.1, ceilingDb));
    if (typeof release === "number") this.release = Math.max(0.01, Math.min(1.0, release));
    this._applyParams();
    if (typeof bypass === "boolean") {
      this.bypass = bypass;
      this._rewire();
    }
  }

  /** @returns {number} Current gain reduction in dB (<= 0) */
  getGainReduction() {
    return this.bypass ? 0 : (this.limiter.reduction || 0);
  }

  getState() {
    return {
      bypass: this.bypass,
      driveDb: this.driveDb,
      ceilingDb: this.ceilingDb,
      release: this.release
    };
  }

  setState(state) {
    if (state) this.setParams(state);
  }
}

/**
 * Mid/Side Stereo Imager using ChannelSplitterNode and ChannelMergerNode.
 * Encodes L/R to M=(L+R)*0.5 and S=(L-R)*0.5, scales Side by width (0..2), decodes back to L/R.
 */
export class StereoImager {
  /**
   * @param {BaseAudioContext} ctx
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;
    this.width = 1.0; // 0 = mono, 1 = unity, 2 = ultra-wide

    this.splitter = ctx.createChannelSplitter(2);
    this.merger = ctx.createChannelMerger(2);

    // M/S encode gains
    this.lToMid = ctx.createGain();
    this.rToMid = ctx.createGain();
    this.lToSide = ctx.createGain();
    this.rToSide = ctx.createGain();
    this.lToMid.gain.value = 0.5;
    this.rToMid.gain.value = 0.5;
    this.lToSide.gain.value = 0.5;
    this.rToSide.gain.value = -0.5;

    this.midBus = ctx.createGain();
    this.sideBus = ctx.createGain();
    this.sideInvert = ctx.createGain();
    this.sideInvert.gain.value = -1.0;

    // Static M/S matrix wiring
    this.splitter.connect(this.lToMid, 0);
    this.splitter.connect(this.rToMid, 1);
    this.lToMid.connect(this.midBus);
    this.rToMid.connect(this.midBus);

    this.splitter.connect(this.lToSide, 0);
    this.splitter.connect(this.rToSide, 1);
    this.lToSide.connect(this.sideBus);
    this.rToSide.connect(this.sideBus);

    // Decode: L = M + S, R = M - S
    this.midBus.connect(this.merger, 0, 0);
    this.sideBus.connect(this.merger, 0, 0);
    this.midBus.connect(this.merger, 0, 1);
    this.sideBus.connect(this.sideInvert);
    this.sideInvert.connect(this.merger, 0, 1);

    this.setWidth(1.0);
    this._rewire();
  }

  _rewire() {
    try { this.input.disconnect(); } catch {}
    try { this.merger.disconnect(); } catch {}
    if (this.bypass) {
      this.input.connect(this.output);
    } else {
      this.input.connect(this.splitter);
      this.merger.connect(this.output);
    }
  }

  /**
   * @param {number} width 0.0 (mono) to 2.0 (200% wide)
   */
  setWidth(width) {
    this.width = Math.max(0, Math.min(2.0, width));
    this.sideBus.gain.setValueAtTime(this.width, this.ctx.currentTime);
  }

  setBypass(bypass) {
    this.bypass = Boolean(bypass);
    this._rewire();
  }

  getState() {
    return { bypass: this.bypass, width: this.width };
  }

  setState(state) {
    if (!state) return;
    if (typeof state.width === "number") this.setWidth(state.width);
    if (typeof state.bypass === "boolean") this.setBypass(state.bypass);
  }
}

/**
 * Analog Tape/Tube Saturator using 4x oversampled WaveShaperNode with parallel wet/dry mix.
 */
export class Saturator {
  /**
   * @param {BaseAudioContext} ctx
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.bypass = false;

    this.drive = 0.25; // 0..1
    this.mix = 0.35;   // 0..1

    // v1.3 PRISTINE (Rule 0.2): DC-blocking highpass before nonlinear waveshaper
    this.dcBlocker = ctx.createBiquadFilter();
    this.dcBlocker.type = "highpass";
    this.dcBlocker.frequency.setValueAtTime(12, ctx.currentTime);
    this.dcBlocker.Q.setValueAtTime(Math.SQRT1_2, ctx.currentTime);
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "4x";
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();

    this._updateCurve();
    this._applyMix();
    this._rewire();
  }

  _updateCurve() {
    const n = 2048;
    const curve = new Float32Array(n);
    const k = 1 + this.drive * 14;
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      // Subtle asymmetric even+odd harmonic warmth
      curve[i] = Math.tanh(k * (x + 0.04 * this.drive * x * x)) / norm;
    }
    this.shaper.curve = curve;
  }

  _applyMix() {
    const now = this.ctx.currentTime;
    this.dryGain.gain.setValueAtTime(1 - this.mix, now);
    this.wetGain.gain.setValueAtTime(this.mix, now);
  }

  _rewire() {
    try { this.input.disconnect(); } catch {}
    try { this.dryGain.disconnect(); } catch {}
    try { this.dcBlocker.disconnect(); } catch {} // v1.3 PRISTINE
    try { this.shaper.disconnect(); } catch {}
    try { this.wetGain.disconnect(); } catch {}

    if (this.bypass) {
      this.input.connect(this.output);
      return;
    }

    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);
    this.input.connect(this.dcBlocker); // v1.3 PRISTINE (Rule 0.2)
    this.dcBlocker.connect(this.shaper);
    this.shaper.connect(this.wetGain);
    this.wetGain.connect(this.output);
  }

  setParams({ drive, mix, bypass }) {
    if (typeof drive === "number") {
      this.drive = Math.max(0, Math.min(1, drive));
      this._updateCurve();
    }
    if (typeof mix === "number") {
      this.mix = Math.max(0, Math.min(1, mix));
      this._applyMix();
    }
    if (typeof bypass === "boolean") {
      this.bypass = bypass;
      this._rewire();
    }
  }

  getState() {
    return { bypass: this.bypass, drive: this.drive, mix: this.mix };
  }

  setState(state) {
    if (state) this.setParams(state);
  }
}
