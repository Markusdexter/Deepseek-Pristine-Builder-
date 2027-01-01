/**
 * AetherMix Pro v1.8 Milestone 1 (V18-1) — Live External Sidechain Bus Router
 * Routes any track's post-fader output into a target track's live AudioWorklet
 * `specproc` (#91) or `mbsidechain` (#73) secondary sidechain input (Input 1).
 */

export class SidechainRouter {
  constructor(engine) {
    this.engine = engine;
    /** @type {Map<string, { sourceTrackId: string, targetTrackId: string, insertId: string, sourceNode: any, destNode: any }>} */
    this._routes = new Map();
  }

  _key(targetTrackId, insertId) {
    return targetTrackId + "::" + insertId;
  }

  connect(sourceTrackId, targetTrackId, insertId) {
    if (!sourceTrackId || !targetTrackId || !insertId) return { ok: false, error: "Select source track and target insert." };
    if (sourceTrackId === targetTrackId) return { ok: false, error: "Cannot route a track into its own sidechain (feedback loop)." };

    const srcTrack = this.engine.tracks.find((t) => t.id === sourceTrackId);
    const tgtTrack = this.engine.tracks.find((t) => t.id === targetTrackId);
    if (!srcTrack || !tgtTrack) return { ok: false, error: "Track not found." };

    const slot = (tgtTrack.inserts || []).find((s) => s.id === insertId);
    if (!slot || !slot.processor || !slot.processor.sidechainInput) {
      return { ok: false, error: "Target insert does not expose a live sidechain input (use specproc or mbsidechain)." };
    }

    // Disconnect any previous route into this insert
    this.disconnect(targetTrackId, insertId);

    srcTrack.output.connect(slot.processor.sidechainInput);
    const entry = {
      sourceTrackId,
      targetTrackId,
      insertId,
      sourceName: srcTrack.name,
      targetName: tgtTrack.name,
      insertType: slot.type,
      sourceNode: srcTrack.output,
      destNode: slot.processor.sidechainInput,
    };
    this._routes.set(this._key(targetTrackId, insertId), entry);
    return { ok: true, route: entry };
  }

  disconnect(targetTrackId, insertId) {
    const k = this._key(targetTrackId, insertId);
    const entry = this._routes.get(k);
    if (!entry) return false;
    try { entry.sourceNode.disconnect(entry.destNode); } catch {}
    this._routes.delete(k);
    return true;
  }

  connectWithHistory(sourceTrackId, targetTrackId, insertId, history, onSync = null) {
    const res = this.connect(sourceTrackId, targetTrackId, insertId);
    if (!res.ok) return res;
    if (history && typeof history.pushCommand === "function") {
      history.pushCommand({
        label: "Connect sidechain route",
        undo: () => {
          this.disconnect(targetTrackId, insertId);
          if (typeof onSync === "function") onSync();
        },
        redo: () => {
          this.connect(sourceTrackId, targetTrackId, insertId);
          if (typeof onSync === "function") onSync();
        },
      });
    }
    return res;
  }

  disconnectWithHistory(targetTrackId, insertId, history, onSync = null) {
    const key = targetTrackId + "::" + insertId;
    const prev = this._routes.get(key);
    if (!prev) return false;
    const ok = this.disconnect(targetTrackId, insertId);
    if (ok && history && typeof history.pushCommand === "function") {
      const srcId = prev.sourceTrackId;
      history.pushCommand({
        label: "Disconnect sidechain route",
        undo: () => {
          this.connect(srcId, targetTrackId, insertId);
          if (typeof onSync === "function") onSync();
        },
        redo: () => {
          this.disconnect(targetTrackId, insertId);
          if (typeof onSync === "function") onSync();
        },
      });
    }
    return ok;
  }

  listRoutes() {
    return [...this._routes.values()].map(({ sourceTrackId, targetTrackId, insertId, sourceName, targetName, insertType }) => ({
      sourceTrackId, targetTrackId, insertId, sourceName, targetName, insertType,
    }));
  }

  clearAll() {
    for (const r of [...this._routes.values()]) this.disconnect(r.targetTrackId, r.insertId);
  }
}
