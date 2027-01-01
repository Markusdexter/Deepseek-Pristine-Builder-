/**
 * AetherMix Pro v3.0 (V30-4) — Adaptive Loudness-Normalized Reference Playlist Manager
 * & Genre Mastering-Target Auto-Classifier.
 */

/**
 * Classify a track's loudness, crest factor, and sub-bass energy ratio into a
 * recommended mastering target preset.
 */
export function classifyGenreTarget({ lufs = -14, crestDb = 9.5, subEnergyRatio = 0.2 } = {}) {
  if (lufs >= -10.0 && crestDb <= 7.5 && subEnergyRatio >= 0.30) {
    return { targetId: "club", label: "Club / DJ Master (-8.5 LUFS)", confidence: 0.91 };
  }
  if (subEnergyRatio < 0.08 && lufs <= -20.0) {
    return { targetId: "broadcast", label: "Broadcast / Speech (EBU R128 -23 LUFS)", confidence: 0.89 };
  }
  if (crestDb >= 13.0) {
    return { targetId: "audiophile_acoustic", label: "Audiophile Acoustic / Jazz (-14 LUFS)", confidence: 0.88 };
  }
  if (subEnergyRatio >= 0.28 && crestDb <= 9.0) {
    return { targetId: "modern_electronic", label: "Modern Electronic (-9.0 LUFS)", confidence: 0.85 };
  }
  return { targetId: "spotify", label: "Spotify / Streaming Pop (-14.0 LUFS)", confidence: 0.84 };
}

export class ReferencePlaylistManager {
  constructor(anchorLufs = -14.0) {
    this.anchorLufs = Number(anchorLufs);
    this.tracks = [];
    this.activeIndex = 0;
  }

  addTrack(track) {
    const entry = {
      id: String(track.id || `ref-${this.tracks.length + 1}`),
      title: String(track.title || "Untitled Reference"),
      artist: String(track.artist || ""),
      lufs: Number(track.lufs ?? -14.0),
      crestDb: Number(track.crestDb ?? 9.5),
      subEnergyRatio: Number(track.subEnergyRatio ?? 0.2),
      buffer: track.buffer || null
    };
    this.tracks.push(entry);
    return this._decorate(entry);
  }

  setAnchorLufs(lufs) {
    this.anchorLufs = Number(lufs);
  }

  _decorate(t) {
    if (!t) return null;
    const trimDb = Number(Math.max(-24, Math.min(24, this.anchorLufs - t.lufs)).toFixed(2));
    return {
      ...t,
      trimDb,
      recommendedTarget: classifyGenreTarget(t)
    };
  }

  getActiveTrack() {
    if (this.tracks.length === 0) return null;
    return this._decorate(this.tracks[this.activeIndex]);
  }

  selectTrack(id) {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx < 0) return null;
    this.activeIndex = idx;
    return this.getActiveTrack();
  }

  next() {
    if (this.tracks.length === 0) return null;
    this.activeIndex = (this.activeIndex + 1) % this.tracks.length;
    return this.getActiveTrack();
  }

  prev() {
    if (this.tracks.length === 0) return null;
    this.activeIndex = (this.activeIndex - 1 + this.tracks.length) % this.tracks.length;
    return this.getActiveTrack();
  }

  listTracks() {
    return this.tracks.map((t) => this._decorate(t));
  }
}
