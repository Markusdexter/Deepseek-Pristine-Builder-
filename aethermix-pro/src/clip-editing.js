/**
 * AetherMix Pro v1.8 Milestone 4 (V18-4) — Non-Destructive Clip Fades, Equal-Power Crossfades
 * & BPM Beat-Grid Snapping.
 */

export function evalFadeCurve(t, curve = "equal_power") {
  const x = Math.max(0, Math.min(1, Number(t) || 0));
  switch (curve) {
    case "linear": return x;
    case "exponential": return x * x;
    case "logarithmic": return Math.sqrt(x);
    case "scurve": return 0.5 - 0.5 * Math.cos(Math.PI * x);
    case "equal_power":
    default:
      return Math.sin(0.5 * Math.PI * x);
  }
}

/**
 * Apply non-destructive fade-in and fade-out curves to an array of channel Float32Arrays.
 */
export function applyClipFades(channels, sampleRate = 48000, opts = {}) {
  const sr = Math.max(1000, Number(sampleRate) || 48000);
  const fadeInCurve = opts.fadeInCurve || "equal_power";
  const fadeOutCurve = opts.fadeOutCurve || "equal_power";
  const out = [];

  for (let c = 0; c < channels.length; c++) {
    const src = channels[c];
    const N = src.length;
    const dst = new Float32Array(src);
    const inSmp = Math.min(N, Math.max(0, Math.round((Number(opts.fadeInSec) || 0) * sr)));
    const outSmp = Math.min(N, Math.max(0, Math.round((Number(opts.fadeOutSec) || 0) * sr)));

    for (let i = 0; i < inSmp; i++) {
      dst[i] *= evalFadeCurve(i / Math.max(1, inSmp), fadeInCurve);
    }
    for (let i = 0; i < outSmp; i++) {
      const idx = N - 1 - i;
      dst[idx] *= evalFadeCurve(i / Math.max(1, outSmp), fadeOutCurve);
    }
    out.push(dst);
  }
  return out;
}

/**
 * Join two clips with an equal-power (or selected curve) crossfade of length xfadeSec.
 */
export function crossfadeClipChannels(chA, chB, sampleRate = 48000, xfadeSec = 0.05, curve = "equal_power") {
  const nCh = Math.min(chA.length, chB.length);
  const lenA = chA[0]?.length || 0;
  const lenB = chB[0]?.length || 0;
  const xf = Math.min(lenA, lenB, Math.max(0, Math.round((Number(xfadeSec) || 0) * sampleRate)));
  const totalLen = lenA + lenB - xf;
  const out = [];

  for (let c = 0; c < nCh; c++) {
    const a = chA[c], b = chB[c];
    const dst = new Float32Array(totalLen);
    dst.set(a.subarray(0, lenA - xf), 0);
    for (let i = 0; i < xf; i++) {
      const t = i / Math.max(1, xf);
      const wOut = evalFadeCurve(1 - t, curve);
      const wIn = evalFadeCurve(t, curve);
      dst[lenA - xf + i] = a[lenA - xf + i] * wOut + b[i] * wIn;
    }
    dst.set(b.subarray(xf), lenA);
    out.push(dst);
  }
  return out;
}

/**
 * Snap a timeline timestamp in seconds to a musical beat grid.
 * subdivision: 0.25 = bar (4 beats), 1 = quarter beat, 2 = 1/8th, 4 = 1/16th, 8 = 1/32nd.
 */
export function snapTimeToBeatGrid(timeSec, bpm = 120, subdivision = 1) {
  const b = Math.max(20, Math.min(300, Number(bpm) || 120));
  const sub = Math.max(0.0625, Number(subdivision) || 1);
  const stepSec = (60 / b) / sub;
  return Math.max(0, Math.round((Number(timeSec) || 0) / stepSec) * stepSec);
}

/** Generate beat-grid line positions for timeline overlay rendering. */
export function generateBeatGridLines(durationSec, bpm = 120, subdivision = 1, beatsPerBar = 4) {
  const b = Math.max(20, Math.min(300, Number(bpm) || 120));
  const sub = Math.max(0.25, Number(subdivision) || 1);
  const stepSec = (60 / b) / sub;
  const barStep = Math.round(beatsPerBar * sub);
  const lines = [];
  for (let i = 0; ; i++) {
    const t = i * stepSec;
    if (t > durationSec + 1e-6) break;
    lines.push({ index: i, timeSec: t, isBar: barStep > 0 && (i % barStep === 0) });
  }
  return lines;
}

export class ClipFadeController {
  constructor(engine) {
    this.engine = engine;
    this._originals = new Map();
    this._fadeStates = new Map();
    this.bpm = 120;
    this.subdivision = 1;
    this.snapEnabled = true;
  }

  hasOriginal(trackId) {
    return this._originals.has(trackId);
  }

  getFadeState(trackId) {
    return this._fadeStates.get(trackId) || {
      fadeInSec: 0,
      fadeOutSec: 0,
      fadeInCurve: "equal_power",
      fadeOutCurve: "equal_power",
    };
  }

  apply(trackId, opts = {}) {
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr || !tr.buffer) return { ok: false, error: "Track not found or empty." };
    if (!this._originals.has(tr.id)) this._originals.set(tr.id, tr.buffer);

    const src = this._originals.get(tr.id);
    const nCh = src.numberOfChannels;
    const sr = src.sampleRate;
    const chans = [];
    for (let c = 0; c < nCh; c++) chans.push(src.getChannelData(c));

    const faded = applyClipFades(chans, sr, opts);
    const nextBuf = this.engine.ctx.createBuffer(nCh, src.length, sr);
    for (let c = 0; c < nCh; c++) nextBuf.getChannelData(c).set(faded[c]);
    tr.buffer = nextBuf;
    this._fadeStates.set(tr.id, {
      fadeInSec: Number(opts.fadeInSec) || 0,
      fadeOutSec: Number(opts.fadeOutSec) || 0,
      fadeInCurve: opts.fadeInCurve || "equal_power",
      fadeOutCurve: opts.fadeOutCurve || "equal_power",
    });
    if (typeof this.engine._notify === "function") this.engine._notify();
    return { ok: true, trackId, fadeInSec: opts.fadeInSec || 0, fadeOutSec: opts.fadeOutSec || 0 };
  }

  revert(trackId) {
    if (!this._originals.has(trackId)) return false;
    const tr = this.engine.tracks.find((t) => t.id === trackId);
    if (!tr) { this._originals.delete(trackId); return false; }
    tr.buffer = this._originals.get(trackId);
    this._originals.delete(trackId);
    this._fadeStates.delete(trackId);
    if (typeof this.engine._notify === "function") this.engine._notify();
    return true;
  }
}


/**
 * Compute pixel coordinates for draggable fade-in and fade-out handles on the timeline canvas.
 */
export function computeFadeHandleGeometry(width, height, durationSec, fadeInSec = 0, fadeOutSec = 0) {
  const w = Math.max(1, Number(width) || 600);
  const h = Math.max(1, Number(height) || 92);
  const dur = Math.max(1e-6, Number(durationSec) || 1);
  const inFrac = Math.max(0, Math.min(0.5, (Number(fadeInSec) || 0) / dur));
  const outFrac = Math.max(0, Math.min(0.5, (Number(fadeOutSec) || 0) / dur));
  return {
    inX: inFrac * w,
    inY: 10,
    outX: w - outFrac * w,
    outY: 10,
    handleRadius: 8,
    width: w,
    height: h,
  };
}

/**
 * Hit-test pointer coordinates (x, y) against timeline fade-in / fade-out drag handles.
 * Returns "in", "out", or null.
 */
export function hitTestFadeHandle(x, y, width, height, durationSec, fadeInSec = 0, fadeOutSec = 0, hitRadius = 14) {
  const g = computeFadeHandleGeometry(width, height, durationSec, fadeInSec, fadeOutSec);
  const dIn = Math.hypot(x - g.inX, y - g.inY);
  const dOut = Math.hypot(x - g.outX, y - g.outY);
  if (dIn <= hitRadius && dIn <= dOut) return "in";
  if (dOut <= hitRadius) return "out";
  return null;
}

/**
 * Map a horizontal drag coordinate x on the timeline canvas to a clamped fade duration in seconds.
 */
export function dragFadeHandleToSec(handle, x, width, durationSec, otherFadeSec = 0, maxFadeSec = 5) {
  const w = Math.max(1, Number(width) || 600);
  const dur = Math.max(0, Number(durationSec) || 0);
  const maxAllowed = Math.max(0, Math.min(maxFadeSec, dur - Math.max(0, Number(otherFadeSec) || 0)));
  const raw = handle === "in"
    ? (x / w) * dur
    : ((w - x) / w) * dur;
  return Number(Math.max(0, Math.min(maxAllowed, raw)).toFixed(3));
}
