/**
 * AetherMix Pro v1.3 (analysis stream) — Spectrogram (STFT colormap, logarithmic frequency).
 *
 *  - computeSpectrogram(): offline STFT of a whole buffer, resampled onto log-frequency rows
 *    and quantised to bytes (dB relative to the spectrogram peak) so it can be transferred
 *    from the analysis worker cheaply.
 *  - colour maps: "magma", "viridis", "ice" (piecewise-linear approximations).
 *  - SpectrogramView: canvas renderer with frequency axis, time axis, hover readout and a
 *    live scrolling mode fed by an AnalyserNode (master or reference via the monitor bus).
 */

import { monoSum, stftMagnitudes, ampToDb } from "./dsp-core.js";

/* ------------------------------------------------------------------ *
 * Colour maps
 * ------------------------------------------------------------------ */

const COLORMAPS = {
  magma: [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 253, 191]],
  viridis: [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]],
  ice: [[0, 0, 0], [8, 16, 48], [12, 44, 110], [0, 110, 170], [0, 190, 220], [140, 235, 245], [255, 255, 255]]
};

export const COLORMAP_NAMES = Object.keys(COLORMAPS);

/** Build a 256-entry RGB lookup table for a colour map. */
export function colormapLut(name = "magma") {
  const stops = COLORMAPS[name] || COLORMAPS.magma;
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = (i / 255) * (stops.length - 1);
    const a = Math.min(stops.length - 2, Math.floor(x));
    const t = x - a;
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(stops[a][c] + (stops[a + 1][c] - stops[a][c]) * t);
  }
  return lut;
}

/* ------------------------------------------------------------------ *
 * Log-frequency mapping
 * ------------------------------------------------------------------ */

/**
 * Pre-compute, for each log-frequency row, the FFT bin range that falls inside it.
 * Row 0 is the lowest frequency.
 */
export function logRowBins(rows, bins, binHz, fMin = 20, fMax = 20000) {
  const map = [];
  const ratio = fMax / fMin;
  for (let r = 0; r < rows; r++) {
    const fLo = fMin * Math.pow(ratio, r / rows);
    const fHi = fMin * Math.pow(ratio, (r + 1) / rows);
    const kLo = fLo / binHz;
    const kHi = fHi / binHz;
    map.push({ fLo, fHi, fCentre: Math.sqrt(fLo * fHi), kLo, kHi });
  }
  return map;
}

/** Map one linear magnitude spectrum (dB) onto log rows using the max bin in each row. */
export function mapSpectrumToLogRows(magDb, rowMap, bins) {
  const out = new Float32Array(rowMap.length);
  for (let r = 0; r < rowMap.length; r++) {
    const { kLo, kHi, fCentre } = rowMap[r];
    let v = -Infinity;
    const a = Math.max(1, Math.floor(kLo));
    const b = Math.min(bins - 1, Math.ceil(kHi));
    if (b >= a && kHi - kLo >= 1) {
      for (let k = a; k <= b; k++) if (magDb[k] > v) v = magDb[k];
    } else {
      // Row narrower than a bin: linear interpolation between neighbouring bins.
      const k = fCentre / (magDb.binHz || 1);
      const kk = Math.max(1, Math.min(bins - 2, Math.floor(kLo)));
      const frac = Math.max(0, Math.min(1, kLo - Math.floor(kLo)));
      v = magDb[kk] + (magDb[kk + 1] - magDb[kk]) * frac;
      void k;
    }
    out[r] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Offline spectrogram
 * ------------------------------------------------------------------ */

/**
 * Compute a log-frequency spectrogram of a buffer.
 * @param {object} buffer AudioBuffer-like
 * @param {{ fftSize?: number, hop?: number, rows?: number, columns?: number, fMin?: number, fMax?: number, rangeDb?: number }} [opts]
 * @returns {{ data: Uint8Array, columns: number, rows: number, duration: number, fMin: number, fMax: number, rangeDb: number, peakDb: number, sampleRate: number, fftSize: number }}
 *   data is column-major: data[col * rows + row], 0 = floor (peak - rangeDb), 255 = peak.
 */
export function computeSpectrogram(buffer, opts = {}) {
  const fftSize = opts.fftSize || 4096;
  const rows = opts.rows || 256;
  const columns = opts.columns || 900;
  const fMin = opts.fMin || 20;
  const fMax = Math.min(opts.fMax || 20000, buffer.sampleRate / 2);
  const rangeDb = opts.rangeDb || 90;
  const hop = opts.hop || Math.max(64, Math.floor(buffer.length / columns));
  const mono = monoSum(buffer);
  const stft = stftMagnitudes(mono, buffer.sampleRate, { fftSize, hop });
  const rowMap = logRowBins(rows, stft.bins, stft.binHz, fMin, fMax);
  const cols = stft.frames;
  const db = new Float32Array(cols * rows);
  let peakDb = -Infinity;
  const magDb = new Float32Array(stft.bins);
  for (let c = 0; c < cols; c++) {
    const m = stft.mags[c];
    for (let k = 0; k < stft.bins; k++) magDb[k] = ampToDb(m[k]);
    for (let r = 0; r < rows; r++) {
      const { kLo, kHi } = rowMap[r];
      let v = -Infinity;
      const a = Math.max(1, Math.floor(kLo));
      const b = Math.min(stft.bins - 1, Math.ceil(kHi) - 1);
      if (b >= a) {
        for (let k = a; k <= b; k++) if (magDb[k] > v) v = magDb[k];
      } else {
        const kc = Math.max(1, Math.min(stft.bins - 2, (kLo + kHi) / 2));
        const k0 = Math.floor(kc);
        const fr = kc - k0;
        v = magDb[k0] * (1 - fr) + magDb[k0 + 1] * fr;
      }
      db[c * rows + r] = v;
      if (v > peakDb) peakDb = v;
    }
  }
  if (!Number.isFinite(peakDb)) peakDb = 0;
  const data = new Uint8Array(cols * rows);
  for (let i = 0; i < db.length; i++) {
    const norm = (db[i] - (peakDb - rangeDb)) / rangeDb;
    data[i] = Math.max(0, Math.min(255, Math.round(norm * 255)));
  }
  return {
    data,
    columns: cols,
    rows,
    duration: buffer.length / buffer.sampleRate,
    fMin,
    fMax,
    rangeDb,
    peakDb,
    sampleRate: buffer.sampleRate,
    fftSize,
    hop
  };
}

/** Value (byte) of a spectrogram at a time and frequency, for readouts and tests. */
export function spectrogramValueAt(spec, timeSec, freqHz) {
  const col = Math.max(0, Math.min(spec.columns - 1, Math.round((timeSec / Math.max(1e-9, spec.duration)) * (spec.columns - 1))));
  const fr = Math.log(freqHz / spec.fMin) / Math.log(spec.fMax / spec.fMin);
  const row = Math.max(0, Math.min(spec.rows - 1, Math.floor(fr * spec.rows)));
  return spec.data[col * spec.rows + row];
}

/** Frequency of the strongest row in a given column. */
export function spectrogramPeakFrequency(spec, col) {
  let best = -1;
  let bestRow = 0;
  for (let r = 0; r < spec.rows; r++) {
    const v = spec.data[col * spec.rows + r];
    if (v > best) { best = v; bestRow = r; }
  }
  return spec.fMin * Math.pow(spec.fMax / spec.fMin, (bestRow + 0.5) / spec.rows);
}

/* ------------------------------------------------------------------ *
 * Canvas view
 * ------------------------------------------------------------------ */

const AXIS_W = 38;
const AXIS_H = 16;

export class SpectrogramView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ colormap?: string }} [opts]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.colormap = opts.colormap || "magma";
    this.lut = colormapLut(this.colormap);
    this.spec = null;
    this.label = "";
    this.live = false;
    this.liveColumns = 0;
    this._liveImage = null;
    this._hover = null;
    this.framesDrawn = 0;
    if (canvas && typeof canvas.addEventListener === "function") {
      canvas.addEventListener("mousemove", (e) => {
        const rect = canvas.getBoundingClientRect();
        this._hover = { x: ((e.clientX - rect.left) / rect.width) * canvas.width, y: ((e.clientY - rect.top) / rect.height) * canvas.height };
        if (!this.live) this.draw();
      });
      canvas.addEventListener("mouseleave", () => { this._hover = null; if (!this.live) this.draw(); });
    }
  }

  setColormap(name) {
    this.colormap = COLORMAP_NAMES.includes(name) ? name : "magma";
    this.lut = colormapLut(this.colormap);
    if (this.live) this._liveImage = null;
    this.draw();
  }

  /** Show an offline spectrogram result. */
  setSpectrogram(spec, label = "") {
    this.live = false;
    this.spec = spec;
    this.label = label;
    this.draw();
  }

  _plotRect() {
    const w = this.canvas.width;
    const h = this.canvas.height;
    return { x: AXIS_W, y: 4, w: Math.max(1, w - AXIS_W - 4), h: Math.max(1, h - AXIS_H - 4) };
  }

  _drawAxes(c, rect, fMin, fMax, duration) {
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    c.textAlign = "right";
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
      if (f < fMin || f > fMax) continue;
      const fr = Math.log(f / fMin) / Math.log(fMax / fMin);
      const y = rect.y + rect.h - fr * rect.h;
      c.fillText(f >= 1000 ? f / 1000 + "k" : String(f), AXIS_W - 4, y + 3);
      c.strokeStyle = "rgba(255,255,255,0.05)";
      c.beginPath(); c.moveTo(rect.x, y); c.lineTo(rect.x + rect.w, y); c.stroke();
    }
    c.textAlign = "center";
    if (duration > 0) {
      const step = duration > 60 ? 10 : duration > 20 ? 5 : duration > 8 ? 2 : 1;
      for (let t = 0; t <= duration + 1e-6; t += step) {
        const x = rect.x + (t / duration) * rect.w;
        c.fillText(t.toFixed(0) + "s", Math.min(rect.x + rect.w - 8, x + 2), rect.y + rect.h + 12);
      }
    }
    c.textAlign = "left";
  }

  /** Render the current offline spectrogram (or the live image) to the canvas. */
  draw() {
    const canvas = this.canvas;
    if (!canvas) return;
    const c = canvas.getContext("2d");
    c.fillStyle = "#070a10";
    c.fillRect(0, 0, canvas.width, canvas.height);
    const rect = this._plotRect();
    if (this.live && this._liveImage) {
      c.putImageData(this._liveImage, rect.x, rect.y);
      this._drawAxes(c, rect, this.liveFMin || 20, this.liveFMax || 20000, 0);
      c.fillStyle = "#9fb0cc";
      c.fillText("LIVE " + this.label, rect.x + 6, rect.y + 12);
      return;
    }
    const spec = this.spec;
    if (!spec) {
      this._drawAxes(c, rect, 20, 20000, 0);
      c.fillStyle = "#6c7a96";
      c.font = "12px sans-serif";
      c.fillText("Render a spectrogram of the master or load a reference.", rect.x + 12, rect.y + rect.h / 2);
      return;
    }
    // Paint at plot resolution into an offscreen canvas, then scale.
    const off = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(spec.columns, spec.rows) : document.createElement("canvas");
    off.width = spec.columns;
    off.height = spec.rows;
    const oc = off.getContext("2d");
    const img = oc.createImageData(spec.columns, spec.rows);
    const px = img.data;
    const lut = this.lut;
    for (let col = 0; col < spec.columns; col++) {
      for (let r = 0; r < spec.rows; r++) {
        const v = spec.data[col * spec.rows + r];
        const y = spec.rows - 1 - r;
        const o = (y * spec.columns + col) * 4;
        px[o] = lut[v * 3];
        px[o + 1] = lut[v * 3 + 1];
        px[o + 2] = lut[v * 3 + 2];
        px[o + 3] = 255;
      }
    }
    oc.putImageData(img, 0, 0);
    c.imageSmoothingEnabled = true;
    c.drawImage(off, rect.x, rect.y, rect.w, rect.h);
    this._drawAxes(c, rect, spec.fMin, spec.fMax, spec.duration);
    c.fillStyle = "#9fb0cc";
    c.font = "11px sans-serif";
    c.fillText(this.label + "  (peak " + spec.peakDb.toFixed(1) + " dBFS, range " + spec.rangeDb + " dB)", rect.x + 6, rect.y + 12);
    this._drawHover(c, rect, spec);
    this.framesDrawn++;
  }

  _drawHover(c, rect, spec) {
    const hv = this._hover;
    if (!hv || hv.x < rect.x || hv.x > rect.x + rect.w || hv.y < rect.y || hv.y > rect.y + rect.h) return;
    const tx = (hv.x - rect.x) / rect.w;
    const fy = 1 - (hv.y - rect.y) / rect.h;
    const t = tx * spec.duration;
    const f = spec.fMin * Math.pow(spec.fMax / spec.fMin, fy);
    const v = spectrogramValueAt(spec, t, f);
    const db = spec.peakDb - spec.rangeDb + (v / 255) * spec.rangeDb;
    c.strokeStyle = "rgba(255,255,255,0.35)";
    c.beginPath(); c.moveTo(hv.x, rect.y); c.lineTo(hv.x, rect.y + rect.h); c.stroke();
    c.beginPath(); c.moveTo(rect.x, hv.y); c.lineTo(rect.x + rect.w, hv.y); c.stroke();
    const text = t.toFixed(2) + " s  " + (f >= 1000 ? (f / 1000).toFixed(2) + " kHz" : f.toFixed(0) + " Hz") + "  " + db.toFixed(1) + " dB";
    c.font = "11px ui-monospace, monospace";
    const tw = c.measureText(text).width + 8;
    const bx = Math.min(hv.x + 8, rect.x + rect.w - tw);
    c.fillStyle = "rgba(0,0,0,0.7)";
    c.fillRect(bx, hv.y + 6, tw, 16);
    c.fillStyle = "#fff";
    c.fillText(text, bx + 4, hv.y + 18);
  }

  /* ----------------------------- Live scrolling ----------------------------- */

  startLive(label = "") {
    this.live = true;
    this.label = label;
    this._liveImage = null;
    this.liveColumns = 0;
  }

  stopLive() {
    this.live = false;
    this.draw();
  }

  /**
   * Push one analyser frame: scroll left by one pixel column and paint the new column at the right.
   * @param {Float32Array} freqDb analyser frequency data in dB
   * @param {number} sampleRate
   * @param {{ floorDb?: number, ceilDb?: number }} [opts]
   */
  pushLiveFrame(freqDb, sampleRate, opts = {}) {
    if (!this.live || !this.canvas) return;
    const c = this.canvas.getContext("2d");
    const rect = this._plotRect();
    const W = Math.floor(rect.w);
    const H = Math.floor(rect.h);
    if (!this._liveImage || this._liveImage.width !== W || this._liveImage.height !== H) {
      this._liveImage = c.createImageData(W, H);
      const d = this._liveImage.data;
      for (let i = 0; i < d.length; i += 4) { d[i] = 0; d[i + 1] = 0; d[i + 2] = 4; d[i + 3] = 255; }
      this.liveFMin = 20;
      this.liveFMax = Math.min(20000, sampleRate / 2);
      this._liveRowMap = logRowBins(H, freqDb.length, sampleRate / (2 * (freqDb.length - 1)), this.liveFMin, this.liveFMax);
    }
    const img = this._liveImage;
    const d = img.data;
    // Scroll left by one column.
    for (let y = 0; y < H; y++) {
      const rowStart = y * W * 4;
      d.copyWithin(rowStart, rowStart + 4, rowStart + W * 4);
    }
    const floorDb = opts.floorDb ?? -100;
    const ceilDb = opts.ceilDb ?? -10;
    const bins = freqDb.length;
    const lut = this.lut;
    for (let r = 0; r < H; r++) {
      const { kLo, kHi } = this._liveRowMap[r];
      let v = -Infinity;
      const a = Math.max(1, Math.floor(kLo));
      const b = Math.min(bins - 1, Math.max(a, Math.ceil(kHi) - 1));
      for (let k = a; k <= b; k++) if (freqDb[k] > v) v = freqDb[k];
      if (!Number.isFinite(v)) {
        const kc = Math.max(0, Math.min(bins - 1, Math.round((kLo + kHi) / 2)));
        v = freqDb[kc];
      }
      const norm = Math.max(0, Math.min(1, (v - floorDb) / (ceilDb - floorDb)));
      const idx = Math.round(norm * 255);
      const y = H - 1 - r;
      const o = (y * W + (W - 1)) * 4;
      d[o] = lut[idx * 3];
      d[o + 1] = lut[idx * 3 + 1];
      d[o + 2] = lut[idx * 3 + 2];
      d[o + 3] = 255;
    }
    this.liveColumns++;
    this.draw();
  }

  /** Count of non-background pixels, used by browser checks to confirm rendering. */
  paintedPixelRatio() {
    if (!this.canvas) return 0;
    const c = this.canvas.getContext("2d");
    const d = c.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let painted = 0;
    let total = 0;
    for (let i = 0; i < d.length; i += 4) {
      total++;
      if (d[i] + d[i + 1] + d[i + 2] > 40) painted++;
    }
    return total ? painted / total : 0;
  }
}
