/**
 * AetherMix Pro — Mixer Workflow Logic & Engine Extension (v1.3 MIXER)
 *
 * Pure, DOM-free mixer logic (solo resolution with groups/VCAs, VCA dB math, track
 * reordering, group/VCA state normalisation) plus an engine extension that adds:
 *
 *   - per-track input trim, polarity invert and stereo width (M/S)
 *   - a dedicated post-fader VCA gain node (so VCA offsets never fight the track fader
 *     or later fader automation, and post-fader aux sends follow the VCA)
 *   - subgroup buses (real GainNode buses with inserts, pan, fader, mute/solo, meter)
 *   - VCA groups (control-only faders that offset member faders in dB)
 *   - group-aware solo logic (solo propagates into groups; aux returns are solo-safe)
 *   - reorder, rename, colour, duplicate, and offline render/stems support for groups
 *
 * The extension patches Track/AudioEngine prototypes and wraps a few instance methods,
 * so the shared audio-engine.js only needs a handful of clearly marked hook lines.
 */

import { ParametricEQ, StereoImager, dbToGain, gainToDb } from "./effects.js";

/* ========================================================================== *
 * Constants
 * ========================================================================== */

/** Track / group colour palette (includes the six v1.2 default track colours). */
export const MIXER_PALETTE = [
  "#00d2ff", "#ff9f1c", "#2ee59d", "#a855f7", "#ff4d6d", "#facc15",
  "#38bdf8", "#fb7185", "#a3e635", "#f97316", "#e879f9", "#94a3b8"
];

export const GROUP_COLORS = ["#f59e0b", "#10b981", "#6366f1", "#ec4899", "#14b8a6", "#eab308"];
export const VCA_COLORS = ["#e2e8f0", "#fbbf24", "#67e8f9", "#f0abfc"];

export const MIN_FADER_DB = -60;
export const MAX_FADER_DB = 12;
export const MIN_TRIM_DB = -24;
export const MAX_TRIM_DB = 24;

/* ========================================================================== *
 * Small numeric helpers
 * ========================================================================== */

/** Clamp a number into [lo, hi]; non-finite values fall back to `fallback`. */
export function clampNumber(v, lo, hi, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

/** Linear amplitude -> dB (local copy so this module stays independent of UI code). */
export function ampToDb(gain) {
  return gainToDb(gain);
}

/** dB -> linear amplitude. */
export function dbToAmp(db) {
  return dbToGain(db);
}

/* ========================================================================== *
 * VCA dB math
 * ========================================================================== */

/**
 * Sum the dB offsets of every VCA that controls a track.
 * @param {string[] | undefined} vcaIds
 * @param {Array<{ id: string, gainDb: number }>} vcas
 * @returns {number} total offset in dB
 */
export function vcaOffsetDb(vcaIds, vcas) {
  if (!Array.isArray(vcaIds) || vcaIds.length === 0 || !Array.isArray(vcas)) return 0;
  let sum = 0;
  for (const id of vcaIds) {
    const v = vcas.find((x) => x && x.id === id);
    if (v && Number.isFinite(v.gainDb)) sum += v.gainDb;
  }
  return sum;
}

/**
 * Effective fader level of a track in dB: its own fader plus all VCA offsets.
 * The result is intentionally NOT clamped to the fader range, exactly like a console
 * VCA: pulling a VCA down by 20 dB lowers a track sitting at -50 dB to -70 dB.
 * @param {number} trackDb
 * @param {string[] | undefined} vcaIds
 * @param {Array<{ id: string, gainDb: number }>} vcas
 */
export function effectiveTrackDb(trackDb, vcaIds, vcas) {
  const base = Number.isFinite(trackDb) ? trackDb : 0;
  return base + vcaOffsetDb(vcaIds, vcas);
}

/**
 * Linear gain contributed by the VCA stage alone (applied on the dedicated VCA node).
 * @param {string[] | undefined} vcaIds
 * @param {Array<{ id: string, gainDb: number }>} vcas
 */
export function vcaGainLinear(vcaIds, vcas) {
  return dbToGain(vcaOffsetDb(vcaIds, vcas));
}

/**
 * Move a track fader while it is controlled by VCAs. The displayed/combined level is
 * what the user drags; the stored track fader is combined minus the VCA offset.
 * @returns {number} new stored track fader value (clamped to the fader range)
 */
export function trackDbFromCombined(combinedDb, vcaIds, vcas) {
  return clampNumber(combinedDb - vcaOffsetDb(vcaIds, vcas), MIN_FADER_DB, MAX_FADER_DB, 0);
}

/* ========================================================================== *
 * Reordering
 * ========================================================================== */

/**
 * Move an item inside an array (returns a new array; input is not mutated).
 * Indices are clamped; moving onto itself returns a shallow copy.
 * @template T
 * @param {T[]} list
 * @param {number} fromIndex
 * @param {number} toIndex
 * @returns {T[]}
 */
export function moveItem(list, fromIndex, toIndex) {
  const out = Array.isArray(list) ? list.slice() : [];
  if (out.length === 0) return out;
  const from = Math.max(0, Math.min(out.length - 1, fromIndex | 0));
  let to = Math.max(0, Math.min(out.length - 1, toIndex | 0));
  if (from === to) return out;
  const [item] = out.splice(from, 1);
  to = Math.max(0, Math.min(out.length, to));
  out.splice(to, 0, item);
  return out;
}

/**
 * Compute a new track order after dragging `dragId` onto `targetId`.
 * `place` is "before" or "after" the target in the resulting order.
 * Unknown ids leave the order unchanged.
 * @param {string[]} order
 * @param {string} dragId
 * @param {string} targetId
 * @param {"before"|"after"} [place="before"]
 * @returns {string[]}
 */
export function reorderIds(order, dragId, targetId, place = "before") {
  const ids = Array.isArray(order) ? order.slice() : [];
  if (dragId === targetId) return ids;
  const from = ids.indexOf(dragId);
  if (from === -1 || ids.indexOf(targetId) === -1) return ids;
  ids.splice(from, 1);
  let to = ids.indexOf(targetId);
  if (place === "after") to += 1;
  ids.splice(to, 0, dragId);
  return ids;
}

/**
 * Reorder objects that carry an `id` according to a list of ids. Objects whose ids are
 * not listed keep their relative order and are appended at the end.
 * @template {{ id: string }} T
 * @param {T[]} items
 * @param {string[]} ids
 * @returns {T[]}
 */
export function applyOrder(items, ids) {
  const byId = new Map(items.map((it) => [it.id, it]));
  const out = [];
  for (const id of ids || []) {
    const it = byId.get(id);
    if (it && !out.includes(it)) out.push(it);
  }
  for (const it of items) if (!out.includes(it)) out.push(it);
  return out;
}

/* ========================================================================== *
 * Solo resolution (groups, VCAs, solo-safe aux returns)
 * ========================================================================== */

/**
 * Resolve which tracks and groups are audible.
 *
 * Rules (modelled on console solo-in-place):
 *  1. Solo sources are soloed tracks, soloed groups and soloed VCAs.
 *  2. A track is "soloed" when it is soloed itself, when its group is soloed, or when a
 *     VCA controlling it is soloed. Soloing a group therefore solos all its members.
 *  3. When anything is soloed, a track is heard only if it is soloed (explicit mute still wins).
 *     When nothing is soloed, a track is heard unless it is muted.
 *  4. A muted group silences every member (group mute wins over member solo).
 *  5. A muted VCA silences every track it controls.
 *  6. A group is heard when it is not muted and at least one of its members is heard
 *     (an empty group is heard unless muted, and follows the solo state only through rule 3
 *     when other solos exist: it is then silent unless soloed).
 *  7. Aux returns are solo-safe by default: they stay open while solos are active, unless
 *     the return is bypassed or explicitly un-safed and something is soloed.
 *
 * @param {object} model
 * @param {Array<{ id: string, mute?: boolean, solo?: boolean, groupId?: string|null, vcaIds?: string[] }>} model.tracks
 * @param {Array<{ id: string, mute?: boolean, solo?: boolean }>} [model.groups]
 * @param {Array<{ id: string, mute?: boolean, solo?: boolean }>} [model.vcas]
 * @param {Record<string, { bypass?: boolean, soloSafe?: boolean }>} [model.aux]
 * @returns {{ anySolo: boolean, tracks: Record<string, boolean>, groups: Record<string, boolean>, aux: Record<string, boolean>, soloedTracks: Record<string, boolean> }}
 *   `tracks`/`groups`/`aux` map ids to "audible" booleans.
 */
export function resolveSoloState(model) {
  const tracks = Array.isArray(model?.tracks) ? model.tracks : [];
  const groups = Array.isArray(model?.groups) ? model.groups : [];
  const vcas = Array.isArray(model?.vcas) ? model.vcas : [];
  const aux = model?.aux && typeof model.aux === "object" ? model.aux : {};

  const groupById = new Map(groups.map((g) => [g.id, g]));
  const vcaById = new Map(vcas.map((v) => [v.id, v]));

  const anySolo =
    tracks.some((t) => t.solo) || groups.some((g) => g.solo) || vcas.some((v) => v.solo);

  const trackAudible = {};
  const soloedTracks = {};
  const groupAudible = {};

  for (const t of tracks) {
    const group = t.groupId ? groupById.get(t.groupId) : null;
    const ids = Array.isArray(t.vcaIds) ? t.vcaIds : [];
    const vcaSolo = ids.some((id) => vcaById.get(id)?.solo);
    const vcaMute = ids.some((id) => vcaById.get(id)?.mute);
    const soloed = Boolean(t.solo) || Boolean(group && group.solo) || vcaSolo;
    soloedTracks[t.id] = soloed;

    let audible = anySolo ? soloed : !t.mute;
    if (t.mute) audible = false;
    if (group && group.mute) audible = false;
    if (vcaMute) audible = false;
    trackAudible[t.id] = audible;
  }

  for (const g of groups) {
    const members = tracks.filter((t) => t.groupId === g.id);
    let audible;
    if (g.mute) audible = false;
    else if (members.length === 0) audible = anySolo ? Boolean(g.solo) : true;
    else audible = members.some((t) => trackAudible[t.id]);
    groupAudible[g.id] = audible;
  }

  const auxAudible = {};
  for (const [key, a] of Object.entries(aux)) {
    const soloSafe = a?.soloSafe !== false;
    auxAudible[key] = !a?.bypass && (soloSafe || !anySolo);
  }

  return { anySolo, tracks: trackAudible, groups: groupAudible, aux: auxAudible, soloedTracks };
}

/* ========================================================================== *
 * Serialisation helpers
 * ========================================================================== */

const str = (v, fallback) => (typeof v === "string" && v.length ? v : fallback);
const bool = (v, fallback = false) => (typeof v === "boolean" ? v : fallback);

/** Normalise a saved group record (tolerates missing fields from partial JSON). */
export function normalizeGroupState(g, index = 0) {
  if (!g || typeof g !== "object") return null;
  return {
    id: str(g.id, "grp_" + (index + 1)),
    name: str(g.name, "Group " + (index + 1)),
    color: str(g.color, GROUP_COLORS[index % GROUP_COLORS.length]),
    volumeDb: clampNumber(g.volumeDb, MIN_FADER_DB, MAX_FADER_DB, 0),
    pan: clampNumber(g.pan, -1, 1, 0),
    mute: bool(g.mute),
    solo: bool(g.solo),
    collapsed: bool(g.collapsed),
    inserts: Array.isArray(g.inserts) ? g.inserts.filter((s) => s && typeof s.type === "string") : []
  };
}

/** Normalise a saved VCA record. */
export function normalizeVcaState(v, index = 0) {
  if (!v || typeof v !== "object") return null;
  return {
    id: str(v.id, "vca_" + (index + 1)),
    name: str(v.name, "VCA " + (index + 1)),
    color: str(v.color, VCA_COLORS[index % VCA_COLORS.length]),
    gainDb: clampNumber(v.gainDb, MIN_FADER_DB, MAX_FADER_DB, 0),
    mute: bool(v.mute),
    solo: bool(v.solo)
  };
}

/**
 * Extract the mixer-workflow part of a session state. Sessions saved before v1.3 have no
 * `mixer` key and no per-track mixer fields, so everything falls back to defaults.
 * @param {object} state session state
 */
export function readMixerState(state) {
  const m = state && typeof state.mixer === "object" && state.mixer ? state.mixer : {};
  const groups = Array.isArray(m.groups) ? m.groups.map(normalizeGroupState).filter(Boolean) : [];
  const vcas = Array.isArray(m.vcas) ? m.vcas.map(normalizeVcaState).filter(Boolean) : [];
  const auxSoloSafe = {
    reverb: m.auxSoloSafe && typeof m.auxSoloSafe.reverb === "boolean" ? m.auxSoloSafe.reverb : true,
    delay: m.auxSoloSafe && typeof m.auxSoloSafe.delay === "boolean" ? m.auxSoloSafe.delay : true
  };
  return { groups, vcas, auxSoloSafe, consoleView: bool(m.consoleView) };
}

/**
 * Per-track mixer fields with v1.2-compatible defaults.
 * @param {object} ts saved track state
 */
export function readTrackMixerFields(ts) {
  const s = ts || {};
  return {
    trimDb: clampNumber(s.trimDb, MIN_TRIM_DB, MAX_TRIM_DB, 0),
    polarity: bool(s.polarity),
    width: clampNumber(s.width, 0, 2, 1),
    groupId: typeof s.groupId === "string" ? s.groupId : null,
    vcaIds: Array.isArray(s.vcaIds) ? s.vcaIds.filter((x) => typeof x === "string") : [],
    armed: bool(s.armed),
    color: typeof s.color === "string" ? s.color : null
  };
}

/**
 * Validate/clean a mixer state: drop assignments to groups or VCAs that no longer exist.
 * Pure function used by tests and by state application.
 */
export function sanitizeAssignments(trackStates, groups, vcas) {
  const gIds = new Set((groups || []).map((g) => g.id));
  const vIds = new Set((vcas || []).map((v) => v.id));
  return (trackStates || []).map((ts) => ({
    ...ts,
    groupId: ts.groupId && gIds.has(ts.groupId) ? ts.groupId : null,
    vcaIds: Array.isArray(ts.vcaIds) ? ts.vcaIds.filter((id) => vIds.has(id)) : []
  }));
}
