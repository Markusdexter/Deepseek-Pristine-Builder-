/**
 * AetherMix Pro v2.8 (V28-4) — Multi-User Collaborative Session Merge
 * & Conflict-Free CRDT Mix-Note Diffing (LWW-Element-Set + 3-Way Session Merge).
 */

function compareNoteOrder(a, b) {
  const ta = String(a.updatedAt || a.createdAt || "");
  const tb = String(b.updatedAt || b.createdAt || "");
  if (ta !== tb) return ta < tb ? -1 : 1;
  // Deterministic tie-breaker for strict commutativity
  const pa = `${a.author || ""}|${a.text || ""}|${a.resolved ? 1 : 0}|${a.deleted ? 1 : 0}`;
  const pb = `${b.author || ""}|${b.text || ""}|${b.resolved ? 1 : 0}|${b.deleted ? 1 : 0}`;
  return pa < pb ? -1 : pa > pb ? 1 : 0;
}

/**
 * Conflict-free LWW-Element-Set CRDT merge of two Mix Note arrays.
 * Mathematically commutative, associative, and idempotent.
 */
export function mergeMixNotesCrdt(notesA = [], notesB = []) {
  const map = new Map();
  const ingest = (list) => {
    for (const raw of list || []) {
      if (!raw || !raw.id) continue;
      const cur = map.get(raw.id);
      if (!cur || compareNoteOrder(cur, raw) < 0) {
        map.set(raw.id, { ...raw });
      }
    }
  };
  ingest(notesA);
  ingest(notesB);

  const allRecords = Array.from(map.values()).sort((a, b) =>
    (a.timeSec - b.timeSec) || String(a.id).localeCompare(String(b.id))
  );
  const activeNotes = allRecords.filter((n) => !n.deleted);
  return { activeNotes, allRecords, tombstoneCount: allRecords.length - activeNotes.length };
}

/** Compute structured diff between two Mix Note lists. */
export function diffMixNotes(before = [], after = []) {
  const mBefore = new Map(before.map((n) => [n.id, n]));
  const mAfter = new Map(after.map((n) => [n.id, n]));
  const added = [], removed = [], changed = [];

  for (const [id, n] of mAfter) {
    if (!mBefore.has(id)) added.push(n);
    else {
      const prev = mBefore.get(id);
      if (prev.text !== n.text || prev.resolved !== n.resolved || prev.timeSec !== n.timeSec) {
        changed.push({ id, before: prev, after: n });
      }
    }
  }
  for (const [id, n] of mBefore) {
    if (!mAfter.has(id)) removed.push(n);
  }
  return { added, removed, changed };
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

/**
 * 3-Way Collaborative Session State Merge.
 * Auto-merges non-conflicting track & master edits and surfaces structured conflicts
 * when both peers modified the same parameter to different values.
 */
export function mergeSessionStates3Way(base = {}, local = {}, remote = {}, opts = {}) {
  const policy = opts.policy === "prefer-remote" ? "prefer-remote" : "prefer-local";
  const conflicts = [];
  const autoMergedPaths = [];

  function rec(b, l, r, path) {
    if (isPlainObject(b) || isPlainObject(l) || isPlainObject(r)) {
      const bObj = isPlainObject(b) ? b : {};
      const lObj = isPlainObject(l) ? l : {};
      const rObj = isPlainObject(r) ? r : {};
      const keys = new Set([...Object.keys(bObj), ...Object.keys(lObj), ...Object.keys(rObj)]);
      const out = {};
      for (const k of keys) {
        const sub = path ? `${path}.${k}` : k;
        out[k] = rec(bObj[k], lObj[k], rObj[k], sub);
      }
      return out;
    }

    const lChanged = !deepEqual(b, l);
    const rChanged = !deepEqual(b, r);
    if (!lChanged && !rChanged) return b;
    if (lChanged && !rChanged) { autoMergedPaths.push({ path, side: "local" }); return l; }
    if (!lChanged && rChanged) { autoMergedPaths.push({ path, side: "remote" }); return r; }
    if (deepEqual(l, r)) { autoMergedPaths.push({ path, side: "both-same" }); return l; }

    const chosen = policy === "prefer-remote" ? r : l;
    conflicts.push({ path, base: b, local: l, remote: r, chosen, policy });
    return chosen;
  }

  const merged = rec(base, local, remote, "");
  return { merged, conflicts, autoMergedPaths };
}
