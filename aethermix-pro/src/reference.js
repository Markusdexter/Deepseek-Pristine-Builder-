/**
 * AetherMix Pro — Reference Track Matching & Level-Matched A/B Monitoring
 *
 *  - Load a reference master (any browser-decodable audio file)
 *  - Compute 1/3-octave smoothed spectra for the current mix and the reference
 *  - Overlay both curves (loudness-normalised) on a canvas, plus the difference curve
 *  - Derive matching EQ settings for the 6-band master Parametric EQ
 *  - Loudness-match the reference to the mix (BS.1770-4 integrated)
 *  - Level-matched A/B toggle: monitor either the master output (A) or the reference (B)
 *    at equal perceived loudness.
 */

import { averagePowerSpectrum, thirdOctaveBands, smoothArray, normalizeCurve } from "./analysis.js";
import { LUFSMeter } from "./metering.js";
import { dbToGain } from "./effects.js";

/**
 * Analyse a buffer into a 1/3-octave spectrum and loudness figures.
 */
export function analyzeSpectrum(buffer) {
  const ps = averagePowerSpectrum(buffer, 8192);
  const tob = thirdOctaveBands(ps.power, ps.binHz);
  const db = smoothArray(tob.db, 1);
  const loud = new LUFSMeter(buffer.sampleRate).analyzeBuffer(buffer);
  return {
    centers: tob.centers,
    db: Array.from(db),
    normalized: Array.from(normalizeCurve(tob.centers, db)),
    integratedLUFS: loud.integratedLUFS,
    truePeakDb: loud.truePeakDb
  };
}

/**
 * Derive matching EQ moves: difference (reference - mix) of loudness-normalised curves,
 * averaged around each master EQ band's frequency range, scaled by "amount" and clamped.
 *
 * @param {{centers:number[], normalized:number[]}} mix
 * @param {{centers:number[], normalized:number[]}} ref
 * @param {Array<{frequency:number, type:string}>} eqBands current master EQ band configs
 * @param {number} [amount=0.7] 0..1 matching strength
 * @returns {{ bandIndex: number, frequency: number, gainDelta: number }[]}
 */
export function deriveMatchingEq(mix, ref, eqBands, amount = 0.7) {
  const diff = mix.centers.map((c, i) => {
    const j = ref.centers.indexOf(c);
    return j >= 0 ? ref.normalized[j] - mix.normalized[i] : 0;
  });
  const smoothed = smoothArray(diff, 2);
  const ranges = [
    null, // 0: HPF — never auto-adjusted
    [40, 150],
    [180, 550],
    [700, 2200],
    [2800, 7000],
    [8000, 18000]
  ];
  const moves = [];
  eqBands.forEach((band, idx) => {
    const range = ranges[idx];
    if (!range) return;
    let s = 0;
    let n = 0;
    for (let i = 0; i < mix.centers.length; i++) {
      if (mix.centers[i] >= range[0] && mix.centers[i] <= range[1]) { s += smoothed[i]; n++; }
    }
    if (!n) return;
    const delta = Math.max(-6, Math.min(6, (s / n) * amount));
    moves.push({ bandIndex: idx, frequency: band.frequency, gainDelta: Math.round(delta * 10) / 10 });
  });
  return moves;
}

export class ReferenceMatcher {
  /**
   * @param {import("./audio-engine.js").AudioEngine} engine
   */
  constructor(engine) {
    this.engine = engine;
    /** @type {AudioBuffer | null} */
    this.buffer = null;
    this.name = "";
    this.refAnalysis = null;
    this.mixAnalysis = null;
    this.matchGainDb = 0;
    this.monitor = "A"; // "A" = mix, "B" = reference
    this.levelMatch = true;
    this.amount = 0.7;
    this.lastMoves = [];

    this._source = null;
    this._refGain = null;
    this._startedAt = 0;
    this._offset = 0;
    this._listeners = new Set();
  }

  onChange(fn) { this._listeners.add(fn); }
  _emit() { for (const fn of this._listeners) fn(this); }

  /** Decode and analyse a reference file. */
  async loadFile(file) {
    this.engine.init();
    const ab = await file.arrayBuffer();
    const buf = await this.engine.ctx.decodeAudioData(ab);
    this.setBuffer(buf, file.name.replace(/\.[^/.]+$/, ""));
    return buf;
  }

  setBuffer(buffer, name = "Reference") {
    this.stopReferencePlayback();
    this.buffer = buffer;
    this.name = name;
    this.refAnalysis = analyzeSpectrum(buffer);
    this._emit();
  }

  clear() {
    this.setMonitor("A");
    this.buffer = null;
    this.refAnalysis = null;
    this.mixAnalysis = null;
    this._emit();
  }

  /**
   * Render the current mix offline and analyse it. Also computes the loudness-match gain.
   */
  async analyzeMix() {
    if (this.engine.tracks.length === 0) throw new Error("Load tracks or the Demo Session first.");
    const buf = await this.engine.renderOffline();
    this.mixAnalysis = analyzeSpectrum(buf);
    if (this.refAnalysis) {
      const mixL = this.mixAnalysis.integratedLUFS;
      const refL = this.refAnalysis.integratedLUFS;
      this.matchGainDb = mixL > -69 && refL > -69 ? Math.max(-24, Math.min(24, mixL - refL)) : 0;
    }
    this._applyMonitorRouting();
    this._emit();
    return this.mixAnalysis;
  }

  /** Compute matching EQ moves (does not apply them). */
  computeMatchEq() {
    if (!this.mixAnalysis || !this.refAnalysis) throw new Error("Load a reference and run Compare first.");
    this.lastMoves = deriveMatchingEq(this.mixAnalysis, this.refAnalysis, this.engine.masterEQ.bandConfigs, this.amount);
    return this.lastMoves;
  }

  /** Apply previously computed matching moves to the master EQ (caller wraps in history). */
  applyMatchEq(moves = this.lastMoves) {
    for (const mv of moves) {
      const band = this.engine.masterEQ.bandConfigs[mv.bandIndex];
      if (!band) continue;
      const gain = Math.max(-15, Math.min(15, band.gain + mv.gainDelta));
      this.engine.masterEQ.setBand(mv.bandIndex, { gain, enabled: true });
    }
  }

  /* ----------------------------- A/B monitoring ----------------------------- */

  _ensureRefGain() {
    const ctx = this.engine.ctx;
    if (!this._refGain) {
      this._refGain = ctx.createGain();
      this._refGain.gain.value = 0;
      // Route into engine.monitorBus so spectrum, L/R meters, LUFS, LRA & vectorscope follow the reference in B mode!
      this._refGain.connect(this.engine.monitorBus || ctx.destination);
    }
  }

  _applyMonitorRouting() {
    const e = this.engine;
    if (!e.monitorBus || !e.mixMonitorGain) return;
    const refActive = Boolean(this.monitor === "B" && this.buffer);
    const now = e.ctx.currentTime;
    e.monitorSource = refActive ? "B" : "A";
    e.mixMonitorGain.gain.setTargetAtTime(refActive ? 0 : 1, now, 0.01);
    if (this._refGain) {
      const g = this.levelMatch ? dbToGain(this.matchGainDb) : 1;
      this._refGain.gain.setTargetAtTime(refActive ? g : 0, now, 0.01);
    }
  }

  setLevelMatch(on) {
    this.levelMatch = Boolean(on);
    this._applyMonitorRouting();
    this._emit();
  }

  /** Switch monitoring: "A" = current master, "B" = reference. */
  setMonitor(which) {
    const e = this.engine;
    e.init();
    const next = which === "B" && this.buffer ? "B" : "A";
    if (next === this.monitor) { this._applyMonitorRouting(); return; }
    this.monitor = next;
    this._ensureRefGain();
    if (next === "B") {
      if (e.isPlaying) this.startReferencePlayback(e.getCurrentTime());
    } else {
      this.stopReferencePlayback();
    }
    if (typeof e.resetMeters === "function") e.resetMeters();
    this._applyMonitorRouting();
    this._emit();
  }

  toggleAB() {
    this.setMonitor(this.monitor === "A" ? "B" : "A");
    return this.monitor;
  }

  startReferencePlayback(offsetSec = 0) {
    if (!this.buffer) return;
    this.stopReferencePlayback();
    this._ensureRefGain();
    const ctx = this.engine.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = this.engine.loop;
    src.connect(this._refGain);
    const off = this.buffer.duration > 0 ? offsetSec % this.buffer.duration : 0;
    src.start(0, Math.max(0, off));
    this._source = src;
  }

  stopReferencePlayback() {
    if (this._source) {
      try { this._source.stop(); this._source.disconnect(); } catch {}
      this._source = null;
    }
  }

  /**
   * Keep reference playback in sync with transport. Call from the UI animation loop or
   * transport handlers.
   */
  syncTransport(event) {
    if (this.monitor !== "B") return;
    if (event === "play") this.startReferencePlayback(this.engine.getCurrentTime());
    else if (event === "pause" || event === "stop") this.stopReferencePlayback();
    else if (event === "seek") {
      if (this.engine.isPlaying) this.startReferencePlayback(this.engine.getCurrentTime());
    }
  }

  /* ----------------------------- Drawing ----------------------------- */

  /**
   * Draw overlaid, loudness-normalised 1/3-octave spectra.
   * @param {HTMLCanvasElement} canvas
   */
  draw(canvas) {
    if (!canvas) return;
    const c = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    c.fillStyle = "#0b0f17";
    c.fillRect(0, 0, w, h);

    const logMin = Math.log10(20);
    const logMax = Math.log10(20000);
    const fx = (f) => ((Math.log10(Math.max(20, f)) - logMin) / (logMax - logMin)) * w;
    const range = 15; // ±15 dB
    const fy = (db) => h / 2 - (Math.max(-range, Math.min(range, db)) / range) * (h / 2 - 6);

    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    c.lineWidth = 1;
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      c.beginPath(); c.moveTo(fx(f), 0); c.lineTo(fx(f), h); c.stroke();
      c.fillText(f >= 1000 ? f / 1000 + "k" : String(f), fx(f) + 3, h - 4);
    }
    for (const db of [-12, -6, 0, 6, 12]) {
      c.beginPath(); c.moveTo(0, fy(db)); c.lineTo(w, fy(db)); c.stroke();
      if (db !== 0) c.fillText((db > 0 ? "+" : "") + db, 3, fy(db) - 2);
    }

    const plot = (centers, values, color, width, dash = []) => {
      c.beginPath();
      c.setLineDash(dash);
      centers.forEach((f, i) => {
        const x = fx(f);
        const y = fy(values[i]);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      });
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
      c.setLineDash([]);
    };

    if (this.mixAnalysis) plot(this.mixAnalysis.centers, this.mixAnalysis.normalized, "#00d2ff", 2);
    if (this.refAnalysis) plot(this.refAnalysis.centers, this.refAnalysis.normalized, "#ff9f1c", 2);
    if (this.mixAnalysis && this.refAnalysis) {
      const diff = this.mixAnalysis.normalized.map((v, i) => this.refAnalysis.normalized[i] - v);
      plot(this.mixAnalysis.centers, diff, "rgba(46,229,157,0.8)", 1.2, [4, 3]);
    }

    // Legend
    c.font = "11px sans-serif";
    c.fillStyle = "#00d2ff"; c.fillText("— Mix", w - 190, 14);
    c.fillStyle = "#ff9f1c"; c.fillText("— Reference", w - 140, 14);
    c.fillStyle = "#2ee59d"; c.fillText("- - Difference", w - 62, 14);

    if (!this.mixAnalysis && !this.refAnalysis) {
      c.fillStyle = "#6c7a96";
      c.font = "12px sans-serif";
      c.fillText("Load a reference track and click Compare to overlay spectra.", 16, h / 2);
    }
  }
}
