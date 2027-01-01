/**
 * AetherMix Pro v2.6 (V26-4) — Multi-Take Comping Lanes & Crossfaded Swipe-Comp Region Editor
 * Manages multiple take lanes, non-overlapping swipe-comp region edits, and equal-power
 * cosine/sine crossfades at every splice boundary.
 */

export class CompingLaneManager {
  constructor() {
    /** @type {Map<string, { id: string, label: string, buffer: any }>} */
    this._takes = new Map();
    /** @type {Array<{ takeId: string, startSample: number, endSample: number }>} */
    this._regions = [];
  }

  addTake(id, label, buffer) {
    if (!id || !buffer) throw new RangeError("Take id and buffer are required.");
    this._takes.set(String(id), { id: String(id), label: String(label || id), buffer });
    return this._takes.get(String(id));
  }

  removeTake(id) {
    this._takes.delete(String(id));
    this._regions = this._regions.filter((r) => r.takeId !== id);
  }

  listTakes() {
    return Array.from(this._takes.values()).map(({ id, label, buffer }) => ({
      id, label, length: buffer.length, sampleRate: buffer.sampleRate
    }));
  }

  getRegions() {
    return this._regions.map((r) => ({ ...r }));
  }

  /**
   * Swipe-select a range [startSample, endSample) from takeId, splitting/trimming any overlapped regions.
   */
  swipeSelect(takeId, startSample, endSample) {
    if (!this._takes.has(takeId)) throw new RangeError("Unknown take: " + takeId);
    const s = Math.max(0, Math.floor(startSample));
    const e = Math.max(s, Math.floor(endSample));
    if (e <= s) return this.getRegions();

    const next = [];
    for (const r of this._regions) {
      if (r.endSample <= s || r.startSample >= e) {
        next.push(r);
      } else {
        if (r.startSample < s) next.push({ takeId: r.takeId, startSample: r.startSample, endSample: s });
        if (r.endSample > e) next.push({ takeId: r.takeId, startSample: e, endSample: r.endSample });
      }
    }
    next.push({ takeId, startSample: s, endSample: e });
    next.sort((a, b) => a.startSample - b.startSample);

    // Coalesce adjacent regions from the same take
    const merged = [];
    for (const r of next) {
      const prev = merged[merged.length - 1];
      if (prev && prev.takeId === r.takeId && prev.endSample === r.startSample) {
        prev.endSample = r.endSample;
      } else {
        merged.push(r);
      }
    }
    this._regions = merged;
    return this.getRegions();
  }

  /**
   * Render composite buffer from active swipe-comp regions with equal-power crossfades at boundaries.
   */
  renderCompBuffer({ crossfadeMs = 10 } = {}) {
    if (this._regions.length === 0) {
      const z = new Float32Array(0);
      return {
        buffer: { sampleRate: 48000, numberOfChannels: 2, length: 0, getChannelData: () => z },
        spliceCount: 0,
        regions: []
      };
    }
    const firstTake = this._takes.get(this._regions[0].takeId).buffer;
    const sr = firstTake.sampleRate || 48000;
    const chCount = Math.max(1, firstTake.numberOfChannels || 1);
    const totalLen = Math.max(...this._regions.map((r) => r.endSample));
    const outChs = Array.from({ length: chCount }, () => new Float32Array(totalLen));

    // Copy base regions
    for (const r of this._regions) {
      const buf = this._takes.get(r.takeId).buffer;
      for (let c = 0; c < chCount; c++) {
        const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
        const dst = outChs[c];
        const end = Math.min(r.endSample, src.length, totalLen);
        for (let i = r.startSample; i < end; i++) dst[i] = src[i];
      }
    }

    // Apply equal-power cosine/sine crossfade centered across each adjacent splice boundary
    const halfFade = Math.max(1, Math.round(((Math.max(0, crossfadeMs) * 0.001) * sr) / 2));
    let spliceCount = 0;
    for (let idx = 1; idx < this._regions.length; idx++) {
      const prev = this._regions[idx - 1];
      const cur = this._regions[idx];
      if (prev.endSample !== cur.startSample || prev.takeId === cur.takeId) continue;
      spliceCount++;
      const boundary = cur.startSample;
      const prevBuf = this._takes.get(prev.takeId).buffer;
      const curBuf = this._takes.get(cur.takeId).buffer;
      const fadeLo = Math.max(prev.startSample, boundary - halfFade);
      const fadeHi = Math.min(cur.endSample, boundary + halfFade);
      const fadeLen = Math.max(1, fadeHi - fadeLo);

      for (let c = 0; c < chCount; c++) {
        const pSrc = prevBuf.getChannelData(Math.min(c, prevBuf.numberOfChannels - 1));
        const cSrc = curBuf.getChannelData(Math.min(c, curBuf.numberOfChannels - 1));
        const dst = outChs[c];
        for (let i = fadeLo; i < fadeHi; i++) {
          const u = (i - fadeLo) / fadeLen;
          const wOut = Math.cos(u * Math.PI * 0.5);
          const wIn = Math.sin(u * Math.PI * 0.5);
          const a = i < pSrc.length ? pSrc[i] : 0;
          const b = i < cSrc.length ? cSrc[i] : 0;
          dst[i] = a * wOut + b * wIn;
        }
      }
    }

    return {
      buffer: {
        sampleRate: sr,
        numberOfChannels: chCount,
        length: totalLen,
        getChannelData: (c) => outChs[c]
      },
      spliceCount,
      regions: this.getRegions()
    };
  }
}
