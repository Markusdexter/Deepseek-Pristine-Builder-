/**
 * AetherMix Pro v2.4 (V24-5) — Session Diff & Project Snapshot History Browser
 * Compares .fmx / .aethermix / session revisions and cherry-picks track chains non-destructively.
 */

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function deepDiff(a, b, prefix = "", out = []) {
  if (a === b) return out;
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object") {
    out.push({ path: prefix || "(root)", before: a, after: b });
    return out;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    const arrA = Array.isArray(a) ? a : [];
    const arrB = Array.isArray(b) ? b : [];
    const maxLen = Math.max(arrA.length, arrB.length);
    for (let i = 0; i < maxLen; i++) {
      deepDiff(arrA[i], arrB[i], `${prefix}[${i}]`, out);
    }
    return out;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const nextPath = prefix ? `${prefix}.${k}` : k;
    deepDiff(a[k], b[k], nextPath, out);
  }
  return out;
}

function normalizeTracks(snap) {
  const list = Array.isArray(snap?.tracks) ? snap.tracks
    : Array.isArray(snap?.stems) ? snap.stems
    : Array.isArray(snap?.layers?.stemDeltas) ? snap.layers.stemDeltas
    : [];
  const map = new Map();
  list.forEach((t, idx) => {
    const name = String(t?.name || `Track ${idx + 1}`);
    map.set(name, t);
  });
  return map;
}

/**
 * Compare two session or .fmx snapshots.
 */
export function diffSessionSnapshots(beforeSnap, afterSnap) {
  const masterA = beforeSnap?.master ?? beforeSnap?.layers?.masterChain ?? {};
  const masterB = afterSnap?.master ?? afterSnap?.layers?.masterChain ?? {};
  const masterChanges = deepDiff(masterA, masterB, "master", []);

  const tracksA = normalizeTracks(beforeSnap);
  const tracksB = normalizeTracks(afterSnap);

  const added = [];
  const removed = [];
  const modified = [];

  for (const [name, tb] of tracksB.entries()) {
    if (!tracksA.has(name)) {
      added.push(name);
    } else {
      const ch = deepDiff(tracksA.get(name), tb, name, []);
      if (ch.length > 0) modified.push({ trackName: name, changes: ch });
    }
  }
  for (const name of tracksA.keys()) {
    if (!tracksB.has(name)) removed.push(name);
  }

  const totalChanges = masterChanges.length + added.length + removed.length +
    modified.reduce((s, m) => s + m.changes.length, 0);

  return {
    masterChanges,
    trackChanges: { added, removed, modified },
    summary: {
      totalChanges,
      masterCount: masterChanges.length,
      tracksAdded: added.length,
      tracksRemoved: removed.length,
      tracksModified: modified.length
    }
  };
}

/**
 * Non-destructively cherry-pick a single track's chain & mixer state from sourceSession onto targetSession.
 */
export function cherryPickTrackChain(targetSession, sourceSession, trackName) {
  const out = deepClone(targetSession || { tracks: [] });
  if (!Array.isArray(out.tracks)) out.tracks = [];
  const srcTracks = normalizeTracks(sourceSession);
  if (!srcTracks.has(trackName)) {
    throw new RangeError(`Track "${trackName}" not found in source snapshot.`);
  }
  const picked = deepClone(srcTracks.get(trackName));
  const idx = out.tracks.findIndex((t) => String(t?.name || "") === trackName);
  if (idx >= 0) out.tracks[idx] = { ...out.tracks[idx], ...picked };
  else out.tracks.push(picked);
  return out;
}

/**
 * In-memory revision history browser for project snapshots (.fmx / .aethermix / session state).
 */
export class SnapshotHistoryBrowser {
  constructor() {
    this._revisions = [];
    this._seq = 1;
  }

  commitSnapshot(label, snapshot) {
    const rev = {
      id: "rev-" + this._seq++,
      label: String(label || `Snapshot ${this._seq - 1}`).slice(0, 64),
      timestamp: new Date().toISOString(),
      snapshot: deepClone(snapshot || {})
    };
    this._revisions.push(rev);
    return { id: rev.id, label: rev.label, timestamp: rev.timestamp };
  }

  listSnapshots() {
    return this._revisions.map(({ id, label, timestamp }) => ({ id, label, timestamp }));
  }

  getSnapshot(id) {
    const r = this._revisions.find((x) => x.id === id);
    if (!r) throw new RangeError(`Snapshot "${id}" not found.`);
    return deepClone(r.snapshot);
  }

  diffByIds(idBefore, idAfter) {
    return diffSessionSnapshots(this.getSnapshot(idBefore), this.getSnapshot(idAfter));
  }

  cherryPickFromSnapshot(targetSession, sourceId, trackName) {
    return cherryPickTrackChain(targetSession, this.getSnapshot(sourceId), trackName);
  }
}
