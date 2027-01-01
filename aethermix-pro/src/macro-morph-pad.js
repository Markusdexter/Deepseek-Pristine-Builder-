/**
 * AetherMix Pro v2.4 (V24-4) — Automated Mastering Chain Macro Designer & Parameter Morph Pad
 * 2D X/Y bilinear morphing across up to 8 bound DSP parameters with automation recording & lane export.
 */

export const MAX_MACRO_PARAMS = 8;

/**
 * Bilinear interpolation across 4 corner values on [0, 1] x [0, 1].
 * @param {{ nw: number, ne: number, sw: number, se: number }} corners
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function bilinearMorphValue(corners, x, y) {
  const cx = Math.max(0, Math.min(1, Number(x) || 0));
  const cy = Math.max(0, Math.min(1, Number(y) || 0));
  const wNW = (1 - cx) * (1 - cy);
  const wNE = cx * (1 - cy);
  const wSW = (1 - cx) * cy;
  const wSE = cx * cy;
  return wNW * corners.nw + wNE * corners.ne + wSW * corners.sw + wSE * corners.se;
}

export class MacroMorphPad {
  constructor() {
    /** @type {Array<{ id: string, label: string, corners: { nw: number, ne: number, sw: number, se: number }, onChange?: (v:number)=>void }>} */
    this._params = [];
    this.x = 0.5;
    this.y = 0.5;
    this.recording = false;
    /** @type {Array<{ timeSec: number, x: number, y: number }>} */
    this._keyframes = [];
  }

  bindParameter(spec) {
    if (!spec || !spec.id) throw new RangeError("Parameter id is required.");
    const existing = this._params.findIndex((p) => p.id === spec.id);
    if (existing < 0 && this._params.length >= MAX_MACRO_PARAMS) {
      throw new RangeError(`Maximum of ${MAX_MACRO_PARAMS} macro parameters exceeded.`);
    }
    const c = spec.corners || { nw: 0, ne: 1, sw: 0, se: 1 };
    const entry = {
      id: String(spec.id),
      label: String(spec.label || spec.id),
      corners: { nw: Number(c.nw) || 0, ne: Number(c.ne) || 0, sw: Number(c.sw) || 0, se: Number(c.se) || 0 },
      onChange: typeof spec.onChange === "function" ? spec.onChange : null
    };
    if (existing >= 0) this._params[existing] = entry;
    else this._params.push(entry);
    return entry;
  }

  unbindParameter(id) {
    this._params = this._params.filter((p) => p.id !== id);
  }

  listParameters() {
    return this._params.map(({ id, label, corners }) => ({ id, label, corners: { ...corners } }));
  }

  computeValues(x = this.x, y = this.y) {
    const out = {};
    for (const p of this._params) {
      out[p.id] = Number(bilinearMorphValue(p.corners, x, y).toFixed(4));
    }
    return out;
  }

  setPosition(x, y, timeSec = null) {
    this.x = Math.max(0, Math.min(1, Number(x) || 0));
    this.y = Math.max(0, Math.min(1, Number(y) || 0));
    if (this.recording && typeof timeSec === "number" && Number.isFinite(timeSec)) {
      const t = Math.max(0, timeSec);
      const idx = this._keyframes.findIndex((k) => Math.abs(k.timeSec - t) < 1e-4);
      const pt = { timeSec: t, x: this.x, y: this.y };
      if (idx >= 0) this._keyframes[idx] = pt;
      else {
        this._keyframes.push(pt);
        this._keyframes.sort((a, b) => a.timeSec - b.timeSec);
      }
    }
    const vals = this.computeValues(this.x, this.y);
    for (const p of this._params) {
      if (p.onChange) p.onChange(vals[p.id]);
    }
    return vals;
  }

  startRecording() { this.recording = true; }
  stopRecording() { this.recording = false; }
  clearKeyframes() { this._keyframes = []; }
  getKeyframes() { return this._keyframes.map((k) => ({ ...k })); }

  evaluateAtTime(timeSec) {
    const kfs = this._keyframes;
    if (kfs.length === 0) return { x: this.x, y: this.y, values: this.computeValues(this.x, this.y) };
    const t = Number(timeSec) || 0;
    if (t <= kfs[0].timeSec) return { x: kfs[0].x, y: kfs[0].y, values: this.computeValues(kfs[0].x, kfs[0].y) };
    const last = kfs[kfs.length - 1];
    if (t >= last.timeSec) return { x: last.x, y: last.y, values: this.computeValues(last.x, last.y) };
    for (let i = 0; i < kfs.length - 1; i++) {
      const a = kfs[i], b = kfs[i + 1];
      if (t >= a.timeSec && t <= b.timeSec) {
        const u = b.timeSec > a.timeSec ? (t - a.timeSec) / (b.timeSec - a.timeSec) : 0;
        const x = a.x + (b.x - a.x) * u;
        const y = a.y + (b.y - a.y) * u;
        return { x, y, values: this.computeValues(x, y) };
      }
    }
    return { x: last.x, y: last.y, values: this.computeValues(last.x, last.y) };
  }

  exportAutomationLanes() {
    const xLane = this._keyframes.map((k) => ({ timeSec: k.timeSec, value: k.x }));
    const yLane = this._keyframes.map((k) => ({ timeSec: k.timeSec, value: k.y }));
    const parameterLanes = {};
    for (const p of this._params) {
      parameterLanes[p.id] = this._keyframes.map((k) => ({
        timeSec: k.timeSec,
        value: Number(bilinearMorphValue(p.corners, k.x, k.y).toFixed(4))
      }));
    }
    return { xLane, yLane, parameterLanes };
  }
}
