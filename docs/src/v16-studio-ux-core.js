/**
 * AetherMix Pro v1.6 — DOM-free Studio UX Managers:
 *   - MasterABManager: A/B master chain snapshot save, recall, toggle & parameter diff.
 *   - TimelineMarkerZoomManager: Named timeline markers (add/rename/remove/next) & 1x-16x zoom.
 */

function flattenObj(obj, prefix = "", out = {}) {
  if (!obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? prefix + "." + k : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      flattenObj(v, p, out);
    } else {
      out[p] = v;
    }
  }
  return out;
}

export class MasterABManager {
  constructor({ capture, apply }) {
    this._capture = capture;
    this._apply = apply;
    this.slots = { A: null, B: null };
    this.activeSlot = "A";
  }

  saveSlot(slot = "A") {
    const key = slot === "B" ? "B" : "A";
    this.slots[key] = structuredClone(this._capture());
    this.activeSlot = key;
    return this.slots[key];
  }

  recall(slot) {
    const key = slot === "B" ? "B" : "A";
    if (!this.slots[key]) return false;
    this._apply(structuredClone(this.slots[key]));
    this.activeSlot = key;
    return true;
  }

  toggle() {
    const next = this.activeSlot === "A" ? "B" : "A";
    if (!this.slots[next]) return this.activeSlot;
    this.recall(next);
    return this.activeSlot;
  }

  diff() {
    if (!this.slots.A || !this.slots.B) return [];
    const fa = flattenObj(this.slots.A);
    const fb = flattenObj(this.slots.B);
    const keys = new Set([...Object.keys(fa), ...Object.keys(fb)]);
    const diffs = [];
    for (const k of keys) {
      if (fa[k] !== fb[k]) diffs.push({ path: k, a: fa[k], b: fb[k] });
    }
    return diffs;
  }
}

export class TimelineMarkerZoomManager {
  constructor({ durationSec = 60, minZoom = 1, maxZoom = 16 } = {}) {
    this.durationSec = Math.max(0.1, Number(durationSec) || 60);
    this.minZoom = minZoom;
    this.maxZoom = maxZoom;
    this.zoom = 1;
    this._nextId = 1;
    /** @type {Array<{ id: string, timeSec: number, label: string, color: string }>} */
    this._markers = [];
  }

  setDuration(sec) {
    this.durationSec = Math.max(0.1, Number(sec) || 60);
  }

  addMarker(timeSec, label, color = "#00d2ff") {
    const t = Math.max(0, Math.min(this.durationSec, Number(timeSec) || 0));
    const id = "mk-" + (this._nextId++);
    const marker = { id, timeSec: t, label: String(label || ("Marker " + (this._markers.length + 1))), color };
    this._markers.push(marker);
    this._markers.sort((a, b) => a.timeSec - b.timeSec);
    return marker;
  }

  renameMarker(id, label) {
    const m = this._markers.find((x) => x.id === id);
    if (!m) return false;
    m.label = String(label || m.label);
    return true;
  }

  removeMarker(id) {
    const idx = this._markers.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this._markers.splice(idx, 1);
    return true;
  }

  getMarkers() {
    return this._markers.map((m) => ({ ...m }));
  }

  nextMarker(currentTimeSec) {
    return this._markers.find((m) => m.timeSec > currentTimeSec + 1e-3) || null;
  }

  prevMarker(currentTimeSec) {
    for (let i = this._markers.length - 1; i >= 0; i--) {
      if (this._markers[i].timeSec < currentTimeSec - 1e-3) return this._markers[i];
    }
    return null;
  }

  setZoom(z) {
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, Number(z) || 1));
    return this.zoom;
  }

  zoomIn() {
    return this.setZoom(this.zoom * 2);
  }

  zoomOut() {
    return this.setZoom(this.zoom / 2);
  }

  zoomFit() {
    return this.setZoom(1);
  }

  getVisibleWindow(focusSec = 0) {
    const span = this.durationSec / this.zoom;
    const half = span / 2;
    let startSec = Math.max(0, focusSec - half);
    let endSec = startSec + span;
    if (endSec > this.durationSec) {
      endSec = this.durationSec;
      startSec = Math.max(0, endSec - span);
    }
    return { startSec, endSec, spanSec: endSec - startSec };
  }
}
