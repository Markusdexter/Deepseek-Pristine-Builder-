/**
 * AetherMix Pro v1.3 — Interactive EQ editor (FabFilter Pro-Q style).
 *
 * Works on the master ParametricEQ and on every per-track EQ insert (the upgraded v1.3 EQs
 * from src/dynamic-eq.js).
 *
 * Canvas interaction
 *   - drag a node:            frequency (x, logarithmic) and gain (y)
 *   - mouse wheel / Alt+drag: Q
 *   - Shift:                  fine control for drags and wheel
 *   - double-click:           add a band at the pointer (double-click a node resets its gain)
 *   - right-click a node:     remove the band
 *   - Delete / Backspace:     remove the selected band
 *   - hover:                  readout with frequency, gain, Q, type and dynamic offset
 *   - pointer events:         mouse, pen and touch
 *
 * Drawing: live spectrum behind the curves, each band's individual response in a faint band
 * colour, the summed response as a bold curve, and dynamic bands drawn at their current
 * (moving) gain with a range indicator.
 *
 * Every edit goes through the EQ's public API, and gestures are recorded by the existing
 * snapshot history (beginGesture / endGesture), so undo/redo, presets and sessions work.
 */

import {
  EQ_TYPES,
  EQ_TYPE_LABELS,
  EQ_SLOPES,
  typeHasGain,
  typeHasSlope,
  bandResponseDb,
  eqResponseDb,
  normalizeBand,
  MAX_EQ_BANDS
} from "./eq-dsp.js";
import { eqRuntime } from "./dynamic-eq.js";
import { PeakHoldSpectrumTracker, applySpectralTiltDb, computePreEqSpectrumDb, computeDynamicBandOverlay } from "./eq-overlay-helpers.js";

const F_MIN = 20;
const F_MAX = 20000;
const LOG_MIN = Math.log10(F_MIN);
const LOG_MAX = Math.log10(F_MAX);
const HIT_RADIUS = 14;
const DB_RANGES = [12, 18, 30];

export const BAND_COLORS = [
  "#ff9f1c", "#00d2ff", "#2ee59d", "#a855f7", "#ff4d6d", "#facc15",
  "#38bdf8", "#fb7185", "#a3e635", "#f472b6", "#c084fc", "#fbbf24"
];

const CSS_URL = new URL("./eq-interactive.css", import.meta.url);

function history() {
  return window.AetherMix && window.AetherMix.history ? window.AetherMix.history : null;
}

function fmtFreq(f) {
  return f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + " kHz" : f.toFixed(f < 100 ? 1 : 0) + " Hz";
}

function fmtDb(v) {
  return (v > 0 ? "+" : "") + v.toFixed(1) + " dB";
}

function injectStyles() {
  if (document.getElementById("eqx-styles")) return;
  const link = document.createElement("link");
  link.id = "eqx-styles";
  link.rel = "stylesheet";
  link.href = CSS_URL.href;
  document.head.appendChild(link);
}

/* ====================================================================== *
 * EqEditorView: one interactive canvas + toolbar + inspector bound to an EQ
 * ====================================================================== */

export class EqEditorView {
  /**
   * @param {object} opts
   * @param {HTMLCanvasElement} opts.canvas
   * @param {() => any} opts.getEq returns the EQ instance to edit
   * @param {() => AnalyserNode | null} [opts.getAnalyser] spectrum source
   * @param {HTMLElement} opts.toolbar
   * @param {HTMLElement} opts.inspector
   * @param {string} [opts.label]
   */
  constructor(opts) {
    this.canvas = opts.canvas;
    this.getEq = opts.getEq;
    this.getAnalyser = opts.getAnalyser || (() => null);
    this.toolbar = opts.toolbar;
    this.inspector = opts.inspector;
    this.label = opts.label || "EQ";
    this.selected = 0;
    this.hover = -1;
    this.dbRange = 18;
    this.showSpectrum = true;
    this.drag = null;
    this.pointer = null;
    this._spectrumSmooth = null;
    this.showPeakHold = true;
    this.showPreEq = true;
    this.tiltDbPerOct = 4.5;
    this._peakTracker = null;
    this._freqCache = null;
    this._lastTap = { t: 0, x: 0, y: 0 };
    this._inspectorKey = "";

    this.canvas.classList.add("eqx-canvas");
    this.canvas.tabIndex = 0;
    this._bindPointer();
    this._buildToolbar();
    this.renderInspector(true);
  }

  /* ---------------- coordinate transforms ---------------- */

  get width() { return this.canvas.width; }
  get height() { return this.canvas.height; }

  freqToX(f) {
    return ((Math.log10(Math.max(F_MIN, Math.min(F_MAX, f))) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * this.width;
  }

  xToFreq(x) {
    const t = Math.max(0, Math.min(1, x / this.width));
    return Math.pow(10, LOG_MIN + t * (LOG_MAX - LOG_MIN));
  }

  dbToY(db) {
    const d = Math.max(-this.dbRange, Math.min(this.dbRange, db));
    return this.height / 2 - (d / this.dbRange) * (this.height / 2 - 6);
  }

  yToDb(y) {
    return ((this.height / 2 - y) / (this.height / 2 - 6)) * this.dbRange;
  }

  eventPos(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / Math.max(1, r.width)) * this.width,
      y: ((e.clientY - r.top) / Math.max(1, r.height)) * this.height
    };
  }

  bands() {
    const eq = this.getEq();
    return eq ? eq.bandConfigs : [];
  }

  deltas() {
    const eq = this.getEq();
    return eq && typeof eq.getDynamicDeltas === "function" ? eq.getDynamicDeltas() : null;
  }

  /** Vertical position of a band's node: gain for bell/shelves (+ dynamic offset), response at fc otherwise. */
  nodeDb(band, index) {
    if (typeHasGain(band.type)) {
      const d = this.deltas();
      const dyn = band.dyn && band.dyn.enabled && d ? (d[index] || 0) : 0;
      return band.gain + dyn;
    }
    const eq = this.getEq();
    const sr = eq && eq.ctx ? eq.ctx.sampleRate : 48000;
    if (band.type === "bandpass") return 0;
    return Math.max(-this.dbRange, bandResponseDb(band, band.frequency, sr));
  }

  nodePos(band, index) {
    return { x: this.freqToX(band.frequency), y: this.dbToY(this.nodeDb(band, index)) };
  }

  /** Nearest node within HIT_RADIUS pixels, or -1. */
  hitTest(x, y) {
    const bs = this.bands();
    let best = -1;
    let bestD = HIT_RADIUS;
    bs.forEach((b, i) => {
      const p = this.nodePos(b, i);
      const d = Math.hypot(p.x - x, p.y - y);
      // Prefer the selected band on ties so overlapping nodes stay editable.
      if (d < bestD || (d <= bestD && i === this.selected && best !== -1 && d < HIT_RADIUS)) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  /* ---------------- editing helpers with undo ---------------- */

  beginGesture(label) {
    const h = history();
    if (h && !h.inGesture) h.beginGesture(label);
  }

  endGesture() {
    const h = history();
    if (h && h.inGesture) h.endGesture();
  }

  commit(label, fn) {
    const h = history();
    if (h) h.commit(label, fn);
    else fn();
    this.renderInspector(true);
    this.renderToolbar();
  }

  setBand(index, patch) {
    const eq = this.getEq();
    if (eq) eq.setBand(index, patch);
  }

  addBandAt(x, y) {
    const eq = this.getEq();
    if (!eq || typeof eq.addBand !== "function") return -1;
    const f = this.xToFreq(x);
    const g = Math.max(-this.dbRange, Math.min(this.dbRange, this.yToDb(y)));
    let type = "peaking";
    if (f < 60) type = "highpass";
    else if (f < 150) type = "lowshelf";
    else if (f > 12000) type = "highshelf";
    const band = { type, frequency: Math.round(f * 10) / 10, gain: typeHasGain(type) ? Math.round(g * 10) / 10 : 0, Q: type === "highpass" ? 0.707 : 1.0, enabled: true };
    let idx = -1;
    this.commit("Add EQ band", () => { idx = eq.addBand(band); });
    if (idx >= 0) this.selected = idx;
    this.renderInspector(true);
    this.renderToolbar();
    return idx;
  }

  removeBand(index) {
    const eq = this.getEq();
    if (!eq || typeof eq.removeBand !== "function") return;
    if (index < 0 || index >= this.bands().length) return;
    this.commit("Remove EQ band", () => { eq.removeBand(index); });
    this.selected = Math.max(0, Math.min(this.selected, this.bands().length - 1));
    this.hover = -1;
    this.renderInspector(true);
    this.renderToolbar();
  }

  /* ---------------- pointer / keyboard interaction ---------------- */

  _bindPointer() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    c.addEventListener("pointermove", (e) => this.onPointerMove(e));
    c.addEventListener("pointerup", (e) => this.onPointerUp(e));
    c.addEventListener("pointercancel", (e) => this.onPointerUp(e));
    c.addEventListener("pointerleave", () => { if (!this.drag) { this.hover = -1; this.pointer = null; } });
    c.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    c.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    c.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    c.addEventListener("keydown", (e) => this.onKeyDown(e));
  }

  onPointerDown(e) {
    if (e.button === 2) return; // right button handled by contextmenu
    const p = this.eventPos(e);
    this.canvas.focus({ preventScroll: true });
    const hit = this.hitTest(p.x, p.y);

    // Touch double-tap = double-click.
    if (e.pointerType === "touch") {
      const now = performance.now();
      if (now - this._lastTap.t < 320 && Math.hypot(p.x - this._lastTap.x, p.y - this._lastTap.y) < 24) {
        this._lastTap.t = 0;
        if (hit >= 0) this.resetGain(hit);
        else this.addBandAt(p.x, p.y);
        return;
      }
      this._lastTap = { t: now, x: p.x, y: p.y };
    }

    if (hit < 0) {
      this.selected = -1;
      this.renderInspector(true);
      this.renderToolbar();
      return;
    }
    e.preventDefault();
    this.selected = hit;
    const b = this.bands()[hit];
    this.drag = {
      index: hit,
      mode: e.altKey ? "q" : "move",
      startX: p.x,
      startY: p.y,
      freq: b.frequency,
      gain: b.gain,
      Q: b.Q,
      moved: false,
      pointerId: e.pointerId
    };
    try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    this.beginGesture(e.altKey ? "Adjust EQ band Q" : "Move EQ band");
    this.renderInspector(true);
    this.renderToolbar();
  }

  onPointerMove(e) {
    const p = this.eventPos(e);
    this.pointer = p;
    if (!this.drag) {
      const h = this.hitTest(p.x, p.y);
      if (h !== this.hover) this.hover = h;
      this.canvas.style.cursor = h >= 0 ? "grab" : "crosshair";
      return;
    }
    e.preventDefault();
    const d = this.drag;
    const b = this.bands()[d.index];
    if (!b) return;
    const fine = e.shiftKey ? 0.15 : 1;
    d.moved = true;

    if (d.mode === "q" || e.altKey) {
      // Alt + vertical drag: up = narrower (higher Q), down = wider.
      const dy = (d.startY - p.y) * fine;
      const q = d.Q * Math.pow(2, dy / 60);
      this.setBand(d.index, { Q: Math.max(0.025, Math.min(40, q)) });
    } else {
      const dx = (p.x - d.startX) * fine;
      const x0 = this.freqToX(d.freq);
      const freq = this.xToFreq(x0 + dx);
      const patch = { frequency: Math.round(freq * 10) / 10 };
      if (typeHasGain(b.type)) {
        const dy = (p.y - d.startY) * fine;
        const dbPerPx = this.dbRange / (this.height / 2 - 6);
        patch.gain = Math.max(-30, Math.min(30, Math.round((d.gain - dy * dbPerPx) * 100) / 100));
      }
      this.setBand(d.index, patch);
    }
    this.renderInspector();
  }

  onPointerUp(e) {
    if (!this.drag) return;
    try { this.canvas.releasePointerCapture(this.drag.pointerId); } catch {}
    this.drag = null;
    this.endGesture();
    this.renderInspector(true);
  }

  onDoubleClick(e) {
    e.preventDefault();
    const p = this.eventPos(e);
    const hit = this.hitTest(p.x, p.y);
    if (hit >= 0) this.resetGain(hit);
    else this.addBandAt(p.x, p.y);
  }

  resetGain(index) {
    const b = this.bands()[index];
    if (!b || !typeHasGain(b.type) || b.gain === 0) return;
    this.commit("Reset EQ band gain", () => this.setBand(index, { gain: 0 }));
  }

  onContextMenu(e) {
    e.preventDefault();
    const p = this.eventPos(e);
    const hit = this.hitTest(p.x, p.y);
    if (hit >= 0) this.removeBand(hit);
  }

  onWheel(e) {
    const p = this.eventPos(e);
    let idx = this.hitTest(p.x, p.y);
    if (idx < 0) idx = this.selected;
    const b = this.bands()[idx];
    if (!b) return;
    e.preventDefault();
    const step = (e.shiftKey ? 0.02 : 0.12) * (e.deltaMode === 1 ? 3 : 1);
    const q = b.Q * Math.exp(-Math.sign(e.deltaY) * step * Math.min(3, Math.abs(e.deltaY) / 50 + 0.5));
    this.selected = idx;
    this.beginGesture("Adjust EQ band Q");
    this.setBand(idx, { Q: Math.max(0.025, Math.min(40, q)) });
    clearTimeout(this._wheelTimer);
    this._wheelTimer = setTimeout(() => this.endGesture(), 350);
    this.renderInspector();
  }

  onKeyDown(e) {
    if (e.key === "Delete" || e.key === "Backspace") {
      if (this.selected >= 0 && this.selected < this.bands().length) {
        e.preventDefault();
        this.removeBand(this.selected);
      }
    } else if (e.key === "Escape") {
      this.selected = -1;
      this.renderInspector(true);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      const b = this.bands()[this.selected];
      if (!b) return;
      e.preventDefault();
      const fine = e.shiftKey ? 0.2 : 1;
      this.beginGesture("Nudge EQ band");
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const mult = Math.pow(2, ((e.key === "ArrowRight" ? 1 : -1) * fine) / 48);
        this.setBand(this.selected, { frequency: b.frequency * mult });
      } else if (typeHasGain(b.type)) {
        this.setBand(this.selected, { gain: b.gain + (e.key === "ArrowUp" ? 0.5 : -0.5) * fine });
      }
      clearTimeout(this._keyTimer);
      this._keyTimer = setTimeout(() => this.endGesture(), 500);
      this.renderInspector();
    }
  }

  /* ---------------- toolbar & inspector ---------------- */

  _buildToolbar() {
    this.renderToolbar();
  }

  renderToolbar() {
    const host = this.toolbar;
    if (!host) return;
    const eq = this.getEq();
    const bs = this.bands();
    const backend = eq && typeof eq.getEqBackend === "function" ? eq.getEqBackend() : "legacy";
    const chips = bs.map((b, i) => {
      const color = BAND_COLORS[i % BAND_COLORS.length];
      const cls = ["eqx-chip", i === this.selected ? "active" : "", b.enabled ? "" : "off"].join(" ");
      return '<button class="' + cls + '" data-eqx-sel="' + i + '" title="' + EQ_TYPE_LABELS[b.type] + " " + fmtFreq(b.frequency) + '">' +
        '<span class="dot" style="background:' + color + (b.enabled ? "" : ";opacity:.35") + '"></span>' + (i + 1) +
        (b.dyn && b.dyn.enabled ? " D" : "") + (b.solo ? " S" : "") + "</button>";
    }).join("");
    host.innerHTML =
      '<button class="eqx-chip" data-eqx-add title="Add a band (or double-click the curve)">+ Band</button>' +
      chips +
      '<button class="eqx-chip" data-eqx-range title="Display range">±' + this.dbRange + " dB</button>" +
      '<button class="eqx-chip ' + (this.showSpectrum ? "active" : "") + '" data-eqx-spec title="Show spectrum analyser">Spectrum</button>' +
      '<button class="eqx-chip ' + (this.showPeakHold ? "active" : "") + '" data-eqx-peak title="Show decaying peak-hold spectrum trace">Peak</button>' +
      '<button class="eqx-chip ' + (this.showPreEq ? "active" : "") + '" data-eqx-pre title="Overlay Pre-EQ ghost spectrum">Pre-EQ</button>' +
      '<button class="eqx-chip" data-eqx-tilt title="Cycle spectrum tilt (0 / 3 / 4.5 dB/oct)">Tilt ' + this.tiltDbPerOct.toFixed(1) + '</button>' +
      '<button class="eqx-chip" data-eqx-peak-rst title="Reset peak-hold trace">Rst</button>' +
      '<span class="eqx-badge" title="EQ DSP backend">' + (backend === "worklet" ? "Worklet DSP" : backend === "script-processor" ? "Fallback DSP" : "Loading DSP…") + "</span>" +
      '<span class="eqx-hint">Drag: freq/gain · Wheel or Alt+drag: Q · Shift: fine · Dbl-click: add · Right-click / Del: remove</span>';

    host.querySelector("[data-eqx-add]").addEventListener("click", () => {
      const n = this.bands().length;
      const f = n ? Math.min(16000, this.bands()[n - 1].frequency * 1.6) : 1000;
      this.addBandAt(this.freqToX(f), this.dbToY(0));
    });
    host.querySelectorAll("[data-eqx-sel]").forEach((el) => el.addEventListener("click", () => {
      this.selected = Number(el.dataset.eqxSel);
      this.renderToolbar();
      this.renderInspector(true);
    }));
    host.querySelector("[data-eqx-range]").addEventListener("click", () => {
      this.dbRange = DB_RANGES[(DB_RANGES.indexOf(this.dbRange) + 1) % DB_RANGES.length];
      this.renderToolbar();
    });
    host.querySelector("[data-eqx-spec]").addEventListener("click", () => {
      this.showSpectrum = !this.showSpectrum;
      this.renderToolbar();
    });
    host.querySelector("[data-eqx-peak]").addEventListener("click", () => {
      this.showPeakHold = !this.showPeakHold;
      this.renderToolbar();
    });
    host.querySelector("[data-eqx-pre]").addEventListener("click", () => {
      this.showPreEq = !this.showPreEq;
      this.renderToolbar();
    });
    host.querySelector("[data-eqx-tilt]").addEventListener("click", () => {
      const opts = [0, 3.0, 4.5];
      this.tiltDbPerOct = opts[(opts.indexOf(this.tiltDbPerOct) + 1) % opts.length];
      if (this._peakTracker) this._peakTracker.reset();
      this.renderToolbar();
    });
    host.querySelector("[data-eqx-peak-rst]").addEventListener("click", () => {
      if (this._peakTracker) this._peakTracker.reset();
    });
  }

  /** Render the selected-band inspector. Rebuilds DOM only when structure changes. */
  renderInspector(force = false) {
    const host = this.inspector;
    if (!host) return;
    const bs = this.bands();
    if (this.selected >= bs.length) this.selected = bs.length - 1;
    const b = bs[this.selected];
    if (!b) {
      if (this._inspectorKey !== "none") {
        host.innerHTML = '<div class="eqx-empty">Double-click the curve (or press "+ Band") to add a band. Click a node to edit it.</div>';
        this._inspectorKey = "none";
      }
      return;
    }
    const dyn = b.dyn || { enabled: false, threshold: -30, ratio: 3, attack: 20, release: 150, range: -6 };
    const key = [this.selected, b.type, b.slope, b.enabled, b.solo, dyn.enabled, bs.length].join("|");
    if (!force && key === this._inspectorKey && host.querySelector("[data-eqx-in]")) {
      this._updateInspectorValues(b);
      return;
    }
    this._inspectorKey = key;
    const i = this.selected;
    const color = BAND_COLORS[i % BAND_COLORS.length];
    const hasGain = typeHasGain(b.type);
    const hasSlope = typeHasSlope(b.type);
    const typeOpts = EQ_TYPES.map((t) => '<option value="' + t + '"' + (t === b.type ? " selected" : "") + ">" + EQ_TYPE_LABELS[t] + "</option>").join("");
    const slopeOpts = EQ_SLOPES.map((s) => '<option value="' + s + '"' + (s === b.slope ? " selected" : "") + ">" + s + " dB/oct</option>").join("");
    host.innerHTML =
      '<div class="eqx-inspector" data-eqx-inspector="' + i + '">' +
        '<div class="eqx-title"><span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + color + '"></span>' +
          "<strong>Band " + (i + 1) + "</strong> <span>" + EQ_TYPE_LABELS[b.type] + "</span>" +
          '<button class="eqx-chip byp ' + (b.enabled ? "" : "active") + '" data-eqx-byp title="Bypass this band">' + (b.enabled ? "On" : "Bypassed") + "</button>" +
          '<button class="eqx-chip solo ' + (b.solo ? "active" : "") + '" data-eqx-solo title="Solo: audition this band as a band-pass">Solo</button>' +
          '<button class="eqx-chip" data-eqx-del title="Remove band (Delete)">Remove</button>' +
        "</div>" +
        '<div class="eqx-field"><label>Type</label><select data-eqx-in="type">' + typeOpts + "</select></div>" +
        (hasSlope ? '<div class="eqx-field"><label>Slope</label><select data-eqx-in="slope">' + slopeOpts + "</select></div>" : "") +
        '<div class="eqx-field"><label>Frequency <span class="val" data-eqx-val="frequency">' + fmtFreq(b.frequency) + '</span></label>' +
          '<input type="range" min="' + LOG_MIN + '" max="' + LOG_MAX + '" step="0.0005" value="' + Math.log10(b.frequency) + '" data-eqx-in="frequency"></div>' +
        '<div class="eqx-field"><label>Gain <span class="val" data-eqx-val="gain">' + fmtDb(b.gain) + '</span></label>' +
          '<input type="range" min="-30" max="30" step="0.1" value="' + b.gain + '" data-eqx-in="gain"' + (hasGain ? "" : " disabled") + "></div>" +
        '<div class="eqx-field"><label>Q <span class="val" data-eqx-val="Q">' + b.Q.toFixed(2) + '</span></label>' +
          '<input type="range" min="-3.7" max="3.7" step="0.005" value="' + Math.log(b.Q) + '" data-eqx-in="Q"></div>' +
        '<div class="eqx-dyn ' + (dyn.enabled ? "" : "disabled") + '">' +
          '<div class="eqx-field"><label><span>Dynamic EQ</span></label>' +
            '<button class="eqx-chip ' + (dyn.enabled ? "active" : "") + '" data-eqx-dyn title="Make this band dynamic"' + (hasGain ? "" : " disabled") + ">" +
            (dyn.enabled ? "Dynamic: On" : "Dynamic: Off") + "</button>" +
            (hasGain ? "" : '<span class="eqx-hint">Bell / shelves only</span>') + "</div>" +
          '<div class="eqx-field"><label>Threshold <span class="val" data-eqx-val="threshold">' + dyn.threshold.toFixed(1) + ' dB</span></label>' +
            '<input type="range" min="-80" max="0" step="0.5" value="' + dyn.threshold + '" data-eqx-in="threshold"></div>' +
          '<div class="eqx-field"><label>Ratio <span class="val" data-eqx-val="ratio">' + dyn.ratio.toFixed(1) + ':1</span></label>' +
            '<input type="range" min="1" max="20" step="0.1" value="' + dyn.ratio + '" data-eqx-in="ratio"></div>' +
          '<div class="eqx-field"><label>Range <span class="val" data-eqx-val="range">' + fmtDb(dyn.range) + '</span></label>' +
            '<input type="range" min="-30" max="30" step="0.5" value="' + dyn.range + '" data-eqx-in="range" title="Negative = downward, positive = upward"></div>' +
          '<div class="eqx-field"><label>Attack <span class="val" data-eqx-val="attack">' + dyn.attack.toFixed(1) + ' ms</span></label>' +
            '<input type="range" min="-2.3" max="6.9" step="0.01" value="' + Math.log(dyn.attack) + '" data-eqx-in="attack"></div>' +
          '<div class="eqx-field"><label>Release <span class="val" data-eqx-val="release">' + dyn.release.toFixed(0) + ' ms</span></label>' +
            '<input type="range" min="0" max="8.5" step="0.01" value="' + Math.log(dyn.release) + '" data-eqx-in="release"></div>' +
          '<div class="eqx-field"><label>Detector <span class="val" data-eqx-val="det">—</span></label>' +
            '<div class="gr-track"><div class="gr-bar" data-eqx-dynbar style="width:0%"></div></div></div>' +
        "</div>" +
      "</div>";

    const idx = () => this.selected;
    host.querySelectorAll("[data-eqx-in]").forEach((el) => {
      el.addEventListener("input", () => {
        const k = el.dataset.eqxIn;
        const v = Number(el.value);
        const cur = this.bands()[idx()];
        if (!cur) return;
        if (k === "type") this.setBand(idx(), { type: el.value });
        else if (k === "slope") this.setBand(idx(), { slope: Number(el.value) });
        else if (k === "frequency") this.setBand(idx(), { frequency: Math.pow(10, v) });
        else if (k === "gain") this.setBand(idx(), { gain: v });
        else if (k === "Q") this.setBand(idx(), { Q: Math.exp(v) });
        else if (k === "attack" || k === "release") this.setBand(idx(), { dyn: { [k]: Math.exp(v) } });
        else this.setBand(idx(), { dyn: { [k]: v } });
        this._updateInspectorValues(this.bands()[idx()]);
      });
      if (el.tagName === "SELECT") el.addEventListener("change", () => this.renderInspector(true));
    });
    host.querySelector("[data-eqx-byp]").addEventListener("click", () => {
      const cur = this.bands()[idx()];
      this.commit("Bypass EQ band", () => this.setBand(idx(), { enabled: !cur.enabled }));
    });
    host.querySelector("[data-eqx-solo]").addEventListener("click", () => {
      const cur = this.bands()[idx()];
      this.commit("Solo EQ band", () => this.setBand(idx(), { solo: !cur.solo }));
    });
    host.querySelector("[data-eqx-del]").addEventListener("click", () => this.removeBand(idx()));
    host.querySelector("[data-eqx-dyn]").addEventListener("click", () => {
      const cur = this.bands()[idx()];
      this.commit("Toggle dynamic EQ band", () => this.setBand(idx(), { dyn: { enabled: !(cur.dyn && cur.dyn.enabled) } }));
    });
  }

  _updateInspectorValues(b) {
    const host = this.inspector;
    const set = (k, t) => { const el = host.querySelector('[data-eqx-val="' + k + '"]'); if (el) el.textContent = t; };
    const dyn = b.dyn || {};
    set("frequency", fmtFreq(b.frequency));
    set("gain", fmtDb(b.gain));
    set("Q", b.Q.toFixed(2));
    if (typeof dyn.threshold === "number") {
      set("threshold", dyn.threshold.toFixed(1) + " dB");
      set("ratio", dyn.ratio.toFixed(1) + ":1");
      set("range", fmtDb(dyn.range));
      set("attack", dyn.attack.toFixed(1) + " ms");
      set("release", dyn.release.toFixed(0) + " ms");
    }
    const d = this.deltas();
    const lv = this.getEq() && typeof this.getEq().getDetectorLevels === "function" ? this.getEq().getDetectorLevels() : null;
    if (d && lv && this.selected >= 0) {
      set("det", (lv[this.selected] > -119 ? lv[this.selected].toFixed(1) + " dB" : "—") + " · Δ " + fmtDb(d[this.selected] || 0));
      const bar = host.querySelector("[data-eqx-dynbar]");
      if (bar) bar.style.width = Math.min(100, Math.abs(d[this.selected] || 0) / 30 * 100) + "%";
    }
  }

  /** Called by the host when external state changes (undo, preset load, track list re-render). */
  refresh() {
    this.renderToolbar();
    this.renderInspector(true);
  }

  /* ---------------- drawing ---------------- */

  _resizeToDisplay() {
    const c = this.canvas;
    const r = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(300, Math.round(r.width * dpr));
    const h = Math.max(120, Math.round(r.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      this._freqCache = null;
    }
  }

  _freqs() {
    if (this._freqCache && this._freqCache.length === this.width) return this._freqCache;
    const f = new Float32Array(this.width);
    for (let x = 0; x < this.width; x++) f[x] = this.xToFreq(x);
    this._freqCache = f;
    return f;
  }

  _drawGrid(c) {
    const w = this.width, h = this.height;
    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.fillStyle = "rgba(160,175,200,0.55)";
    c.lineWidth = 1;
    c.font = "10px system-ui, sans-serif";
    const step = this.dbRange <= 12 ? 3 : this.dbRange <= 18 ? 6 : 10;
    for (let db = -this.dbRange + step; db < this.dbRange; db += step) {
      const y = Math.round(this.dbToY(db)) + 0.5;
      c.strokeStyle = db === 0 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.06)";
      c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      if (db !== 0) c.fillText((db > 0 ? "+" : "") + db, 4, y - 2);
    }
    const lines = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000, 20000];
    for (const f of lines) {
      const x = Math.round(this.freqToX(f)) + 0.5;
      const major = [100, 1000, 10000].includes(f);
      c.strokeStyle = major ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)";
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
      if (major || f === 20 || f === 20000) {
        const lab = f >= 1000 ? f / 1000 + "k" : String(f);
        c.fillText(lab, Math.min(w - 24, x + 3), h - 4);
      }
    }
  }

  _drawSpectrum(c) {
    const an = this.getAnalyser();
    if (!this.showSpectrum || !an) return;
    const bins = an.frequencyBinCount;
    if (!this._specData || this._specData.length !== bins) this._specData = new Float32Array(bins);
    an.getFloatFrequencyData(this._specData);
    const sr = an.context ? an.context.sampleRate : 48000;
    const binHz = sr / an.fftSize;
    const w = this.width, h = this.height;
    if (!this._spectrumSmooth || this._spectrumSmooth.length !== w) this._spectrumSmooth = new Float32Array(w).fill(-140);
    const top = -6, bottom = -108;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x < w; x++) {
      const f0 = this.xToFreq(x - 0.5), f1 = this.xToFreq(x + 0.5);
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.min(bins - 1, Math.max(b0, Math.ceil(f1 / binHz)));
      let v = -Infinity;
      if (b1 - b0 < 2) {
        const pos = this.xToFreq(x) / binHz;
        const i0 = Math.max(1, Math.min(bins - 2, Math.floor(pos)));
        const fr = pos - i0;
        v = this._specData[i0] * (1 - fr) + this._specData[i0 + 1] * fr;
      } else {
        for (let b = b0; b <= b1; b++) if (this._specData[b] > v) v = this._specData[b];
      }
      if (!Number.isFinite(v)) v = bottom;
      // Configurable spectral tilt compensation (0 / 3.0 / 4.5 dB/oct around 1 kHz pivot)
      if (this.tiltDbPerOct > 0) v += this.tiltDbPerOct * Math.log2(this.xToFreq(x) / 1000) * 0.5;
      const prev = this._spectrumSmooth[x];
      const sm = v > prev ? v : prev * 0.8 + v * 0.2;
      this._spectrumSmooth[x] = sm;
      const y = h - ((Math.max(bottom, Math.min(top, sm)) - bottom) / (top - bottom)) * h;
      c.lineTo(x, y);
    }
    c.lineTo(w, h);
    c.closePath();
    const grad = c.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(80, 140, 255, 0.30)");
    grad.addColorStop(1, "rgba(80, 140, 255, 0.04)");
    c.fillStyle = grad;
    c.fill();
    c.strokeStyle = "rgba(120, 170, 255, 0.35)";
    c.lineWidth = 1;
    c.stroke();

    // v1.7 M3: Pre-EQ ghost spectrum overlay
    const eq = this.getEq();
    if (this.showPreEq && eq && eq.bandConfigs && eq.bandConfigs.length) {
      const pre = computePreEqSpectrumDb(this._spectrumSmooth, this._freqs(), eq.bandConfigs, sr);
      c.save();
      c.beginPath();
      for (let x = 0; x < w; x++) {
        const y = h - ((Math.max(bottom, Math.min(top, pre[x])) - bottom) / (top - bottom)) * h;
        if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.setLineDash([3, 3]);
      c.strokeStyle = "rgba(148, 163, 184, 0.42)";
      c.lineWidth = 1;
      c.stroke();
      c.restore();
    }

    // v1.7 M3: Decaying peak-hold trace
    if (this.showPeakHold) {
      if (!this._peakTracker) this._peakTracker = new PeakHoldSpectrumTracker(w);
      const peaks = this._peakTracker.update(this._spectrumSmooth, performance.now());
      c.save();
      c.beginPath();
      for (let x = 0; x < w; x++) {
        const y = h - ((Math.max(bottom, Math.min(top, peaks[x])) - bottom) / (top - bottom)) * h;
        if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.strokeStyle = "rgba(251, 191, 36, 0.65)";
      c.lineWidth = 1;
      c.stroke();
      c.restore();
    }
  }

  _traceCurve(c, values) {
    c.beginPath();
    for (let x = 0; x < values.length; x++) {
      const y = this.dbToY(values[x]);
      if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
  }

  draw() {
    if (!this.canvas.isConnected) return;
    const eq = this.getEq();
    if (!eq) return;
    this._resizeToDisplay();
    const c = this.canvas.getContext("2d");
    const w = this.width, h = this.height;
    c.fillStyle = "#0b0f17";
    c.fillRect(0, 0, w, h);
    this._drawGrid(c);
    this._drawSpectrum(c);

    const freqs = this._freqs();
    const sr = eq.ctx ? eq.ctx.sampleRate : 48000;
    const bs = eq.bandConfigs;
    const deltas = this.deltas();
    const state = { bypass: eq.bypass, bands: bs };

    // Individual band responses (faint), at the current dynamic gain.
    bs.forEach((b, i) => {
      const color = BAND_COLORS[i % BAND_COLORS.length];
      const d = b.dyn && b.dyn.enabled && deltas ? (deltas[i] || 0) : 0;
      const vals = new Float32Array(w);
      for (let x = 0; x < w; x++) vals[x] = bandResponseDb(b, freqs[x], sr, b.gain + d);
      this._traceCurve(c, vals);
      c.strokeStyle = color;
      c.globalAlpha = b.enabled ? (i === this.selected ? 0.75 : 0.4) : 0.15;
      c.lineWidth = i === this.selected ? 1.5 : 1;
      c.stroke();
      // Fill under the selected band's curve.
      if (i === this.selected && b.enabled) {
        c.lineTo(w, this.dbToY(0));
        c.lineTo(0, this.dbToY(0));
        c.closePath();
        c.globalAlpha = 0.08;
        c.fillStyle = color;
        c.fill();
      }
      // Dynamic range indicator: the band curve at full range, dotted.
      if (b.dyn && b.dyn.enabled && typeHasGain(b.type) && b.enabled) {
        const rv = new Float32Array(w);
        for (let x = 0; x < w; x++) rv[x] = bandResponseDb(b, freqs[x], sr, b.gain + b.dyn.range);
        this._traceCurve(c, rv);
        c.setLineDash([3, 4]);
        c.globalAlpha = 0.45;
        c.stroke();
        c.setLineDash([]);
      }
      c.globalAlpha = 1;
    });

    // Summed response (bold), including live dynamic offsets.
    const sum = new Float32Array(w);
    for (let x = 0; x < w; x++) sum[x] = eqResponseDb(state, freqs[x], sr, deltas);
    this._traceCurve(c, sum);
    c.strokeStyle = eq.bypass ? "#5c6b82" : "#f2f6ff";
    c.lineWidth = 2.4;
    c.shadowColor = "rgba(0, 210, 255, 0.45)";
    c.shadowBlur = eq.bypass ? 0 : 6;
    c.stroke();
    c.shadowBlur = 0;

    // Nodes.
    bs.forEach((b, i) => {
      const p = this.nodePos(b, i);
      const color = BAND_COLORS[i % BAND_COLORS.length];
      const r = i === this.selected ? 8 : 6.5;
      c.beginPath();
      c.arc(p.x, p.y, r, 0, Math.PI * 2);
      c.fillStyle = b.enabled ? color : "#3b4556";
      c.globalAlpha = i === this.hover || i === this.selected ? 1 : 0.88;
      c.fill();
      c.globalAlpha = 1;
      c.lineWidth = i === this.selected ? 2.5 : 1.5;
      c.strokeStyle = i === this.selected ? "#ffffff" : "rgba(0,0,0,0.6)";
      c.stroke();
      if (b.solo) {
        c.beginPath();
        c.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
        c.strokeStyle = "#facc15";
        c.lineWidth = 1.5;
        c.stroke();
      }
      if (b.dyn && b.dyn.enabled) {
        c.beginPath();
        c.arc(p.x, p.y, Math.max(1.5, r - 4), 0, Math.PI * 2);
        c.fillStyle = "#0b0f17";
        c.fill();
      }
      c.fillStyle = "#0b0f17";
      c.font = "bold 9px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      if (!(b.dyn && b.dyn.enabled)) c.fillText(String(i + 1), p.x, p.y + 0.5);
      c.textAlign = "start";
      c.textBaseline = "alphabetic";
    });

    // Hover / drag readout.
    const ri = this.drag ? this.drag.index : this.hover;
    // v1.7 M3: Live dynamic gain-reduction badges for active dynamic bands
    bs.forEach((b, i) => {
      const ov = computeDynamicBandOverlay(b, deltas[i] || 0);
      if (!ov.active) return;
      const nx = this.freqToX(b.frequency);
      const y0 = this.dbToY(ov.staticGainDb);
      const y1 = this.dbToY(ov.liveGainDb);
      c.save();
      c.strokeStyle = ov.direction === "cut" ? "rgba(248, 113, 113, 0.85)" : "rgba(56, 189, 248, 0.85)";
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(nx, y0); c.lineTo(nx, y1); c.stroke();
      c.font = "10px monospace";
      c.fillStyle = "#fde68a";
      c.fillText((ov.deltaDb > 0 ? "+" : "") + ov.deltaDb.toFixed(1) + "dB", nx + 9, y1 + 3);
      c.restore();
    });
    if (ri >= 0 && bs[ri] && this.pointer) this._drawReadout(c, bs[ri], ri);
  }

  _drawReadout(c, b, i) {
    const d = this.deltas();
    const lines = [
      "Band " + (i + 1) + " · " + EQ_TYPE_LABELS[b.type] + (typeHasSlope(b.type) ? " " + b.slope + " dB/oct" : ""),
      fmtFreq(b.frequency) + (typeHasGain(b.type) ? "   " + fmtDb(b.gain) : "") + "   Q " + b.Q.toFixed(2)
    ];
    if (b.dyn && b.dyn.enabled) lines.push("Dyn Δ " + fmtDb(d ? d[i] || 0 : 0) + "  thr " + b.dyn.threshold + " dB  range " + fmtDb(b.dyn.range));
    if (!b.enabled) lines.push("Bypassed");
    c.font = "11px system-ui, sans-serif";
    const tw = Math.max(...lines.map((l) => c.measureText(l).width)) + 14;
    const th = lines.length * 15 + 8;
    let x = this.pointer.x + 16;
    let y = this.pointer.y - th - 10;
    if (x + tw > this.width) x = this.pointer.x - tw - 16;
    if (y < 0) y = this.pointer.y + 16;
    c.fillStyle = "rgba(8, 12, 20, 0.92)";
    c.strokeStyle = BAND_COLORS[i % BAND_COLORS.length];
    c.lineWidth = 1;
    c.beginPath();
    c.rect(x, y, tw, th);
    c.fill();
    c.stroke();
    c.fillStyle = "#e6edf7";
    lines.forEach((l, k) => c.fillText(l, x + 7, y + 17 + k * 15));
  }
}

/* ====================================================================== *
 * Host integration
 * ====================================================================== */

let masterView = null;
let trackView = null;
let trackModal = null;
let appEngine = null;

function makeBlock(parent, before) {
  const toolbar = document.createElement("div");
  toolbar.className = "eqx-toolbar";
  const inspector = document.createElement("div");
  inspector.className = "eqx-inspector-host";
  if (before) parent.insertBefore(toolbar, before);
  return { toolbar, inspector };
}

function setupMaster() {
  const canvas = document.getElementById("eqCanvas");
  const controls = document.getElementById("eqBandsContainer");
  if (!canvas || !controls) return;
  const section = canvas.closest("section");
  const h2 = section && section.querySelector("h2");
  if (h2) h2.textContent = "Master EQ · Interactive & Dynamic";
  const toolbar = document.createElement("div");
  toolbar.className = "eqx-toolbar";
  canvas.parentNode.insertBefore(toolbar, canvas);
  controls.classList.remove("bands-grid");
  controls.classList.add("eqx-inspector-host");
  masterView = new EqEditorView({
    canvas,
    toolbar,
    inspector: controls,
    label: "Master EQ",
    getEq: () => appEngine.masterEQ,
    getAnalyser: () => appEngine.masterAnalyser
  });
}

/** Add an "EQ editor" button to each track strip (re-added after every track re-render). */
function decorateTracks() {
  const container = document.getElementById("tracksContainer");
  if (!container) return;
  container.querySelectorAll(".track-strip").forEach((strip) => {
    if (strip.querySelector("[data-eqx-track]")) return;
    const rm = strip.querySelector("[data-rm]");
    const trId = rm ? rm.dataset.rm : null;
    if (!trId) return;
    const mini = strip.querySelector(".track-eq-mini");
    if (!mini) return;
    const btn = document.createElement("button");
    btn.className = "eqx-chip eqx-track-btn";
    btn.dataset.eqxTrack = trId;
    btn.textContent = "EQ Editor";
    btn.title = "Open the interactive EQ for this track's EQ insert";
    btn.addEventListener("click", () => openTrackEditor(trId));
    mini.insertAdjacentElement("afterend", btn);
  });
}

function findTrackEq(trId) {
  const tr = appEngine.tracks.find((t) => t.id === trId);
  if (!tr) return null;
  const slot = tr.inserts.find((s) => s.type === "eq");
  return slot ? slot.processor : tr.eq;
}

function openTrackEditor(trId) {
  closeTrackEditor();
  const tr = appEngine.tracks.find((t) => t.id === trId);
  if (!tr) return;
  const modal = document.createElement("div");
  modal.className = "eqx-modal";
  modal.innerHTML =
    '<div class="eqx-modal-box" role="dialog" aria-label="Track EQ">' +
      '<div class="eqx-modal-head"><h3>Track EQ · ' + tr.name.replace(/[<>&]/g, "") + '</h3>' +
      '<button class="eqx-chip" data-eqx-close>Close</button></div>' +
      '<div class="eqx-toolbar"></div>' +
      '<canvas width="1000" height="320"></canvas>' +
      '<div class="eqx-inspector-host" style="margin-top:8px"></div>' +
    "</div>";
  document.body.appendChild(modal);
  trackModal = modal;
  const eq = findTrackEq(trId);
  if (eq && typeof eq.addBand !== "function") eqRuntime.attach(eq);
  trackView = new EqEditorView({
    canvas: modal.querySelector("canvas"),
    toolbar: modal.querySelector(".eqx-toolbar"),
    inspector: modal.querySelector(".eqx-inspector-host"),
    label: "Track EQ",
    getEq: () => findTrackEq(trId),
    getAnalyser: () => tr.analyser
  });
  modal.querySelector("[data-eqx-close]").addEventListener("click", closeTrackEditor);
  modal.addEventListener("pointerdown", (e) => { if (e.target === modal) closeTrackEditor(); });
}

function closeTrackEditor() {
  if (trackModal) trackModal.remove();
  trackModal = null;
  trackView = null;
}

/**
 * Initialise the interactive EQ UI. Called from ui.js after the feature panels load.
 */
export function initInteractiveEq({ engine }) {
  appEngine = engine;
  engine.init();
  injectStyles();

  globalThis.__aetherEqV13 = {
    drawMaster: () => { if (masterView) masterView.draw(); },
    renderControls: () => { if (masterView) masterView.refresh(); }
  };

  setupMaster();
  decorateTracks();
  const container = document.getElementById("tracksContainer");
  if (container) {
    new MutationObserver(() => decorateTracks()).observe(container, { childList: true });
  }

  // Keep curves and dynamic movement animated.
  const loop = () => {
    if (masterView) {
      masterView.draw();
      if (masterView.selected >= 0) masterView._updateInspectorValues(masterView.bands()[masterView.selected] || {});
    }
    if (trackView) trackView.draw();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // Refresh toolbar backend badge once processors are ready.
  setTimeout(() => { if (masterView) masterView.renderToolbar(); }, 800);

  if (window.AetherMix) {
    window.AetherMix.eqEditor = { masterView: () => masterView, trackView: () => trackView, openTrackEditor, closeTrackEditor, eqRuntime };
  } else {
    window.AetherMixEq = { masterView: () => masterView, openTrackEditor, eqRuntime };
  }
}

export { normalizeBand };
