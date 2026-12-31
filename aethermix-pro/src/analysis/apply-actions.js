/**
 * AetherMix Pro v1.3 (analysis stream) — Applies smart-assistant actions to the engine.
 *
 * Master actions are delegated to the v1.x applySuggestionActions(). Track actions address
 * the track fader, the first EQ insert and the first compressor insert. Callers wrap calls in
 * history.commit() so each applied suggestion is one undo step.
 */

import { applySuggestionActions } from "../assistant.js";
import { applyMasterState } from "../presets.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const MASTER_TYPES = new Set(["eqBand", "eqBandSet", "limiter", "output", "imager", "mbBand", "saturator"]);

function findInsert(track, type) {
  return track.inserts.find((s) => s.type === type) || null;
}

/**
 * Apply a list of actions. Returns a log of what changed.
 * @param {object} engine
 * @param {object[]} actions
 * @returns {string[]}
 */
export function applySmartActions(engine, actions) {
  const log = [];
  for (const a of actions || []) {
    if (MASTER_TYPES.has(a.type)) {
      applySuggestionActions(engine, [a]);
      log.push("master " + a.type);
      continue;
    }
    switch (a.type) {
      case "trackGain": {
        const tr = engine.tracks.find((t) => t.id === a.trackId);
        if (!tr) break;
        tr.setVolume(clamp(tr.volumeDb + a.deltaDb, -60, 12));
        log.push(tr.name + " fader " + (a.deltaDb >= 0 ? "+" : "") + a.deltaDb.toFixed(1) + " dB");
        break;
      }
      case "trackEq": {
        const tr = engine.tracks.find((t) => t.id === a.trackId);
        if (!tr) break;
        let slot = findInsert(tr, "eq");
        if (!slot) slot = tr.addInsert("eq");
        const eq = slot.processor;
        const cur = eq.bandConfigs[a.band];
        if (!cur) break;
        const patch = { enabled: true };
        if (typeof a.gainDb === "number") patch.gain = clamp(a.gainDb, -15, 15);
        else patch.gain = clamp((cur.gain || 0) + (a.gainDelta || 0), -15, 15);
        if (typeof a.frequency === "number" && cur.type === "peaking") patch.frequency = clamp(a.frequency, 40, 16000);
        if (typeof a.q === "number" && cur.type === "peaking") patch.Q = clamp(a.q, 0.3, 8);
        eq.setBand(a.band, patch);
        if (!slot.enabled) tr.setInsertEnabled(slot.id, true);
        log.push(tr.name + " EQ " + (cur.name || a.band) + " " + patch.gain.toFixed(1) + " dB");
        break;
      }
      case "trackComp": {
        const tr = engine.tracks.find((t) => t.id === a.trackId);
        if (!tr) break;
        let slot = findInsert(tr, "compressor");
        if (!slot) slot = tr.addInsert("compressor");
        tr.updateInsertParams(slot.id, { ...(a.patch || {}), bypass: false });
        tr.setInsertEnabled(slot.id, true);
        log.push(tr.name + " compressor updated");
        break;
      }
      case "masterChain": {
        if (a.master) applyMasterState(engine, a.master);
        log.push("master chain replaced");
        break;
      }
      default:
        console.warn("Unknown smart suggestion action", a);
    }
  }
  if (typeof engine._notify === "function") engine._notify();
  return log;
}

/** Human-readable description of an action list, for suggestion cards. */
export function describeActions(actions, engine) {
  const nameOf = (id) => {
    const t = engine && engine.tracks.find((x) => x.id === id);
    return t ? t.name : "track";
  };
  return (actions || []).map((a) => {
    switch (a.type) {
      case "eqBand": return "Master EQ band " + a.band + " " + (a.gainDelta >= 0 ? "+" : "") + a.gainDelta + " dB";
      case "eqBandSet": return "Master EQ band " + a.band + " " + JSON.stringify(a.patch);
      case "limiter": return "Limiter " + Object.entries(a.patch || {}).map(([k, v]) => k + "=" + (typeof v === "number" ? v.toFixed(1) : v)).join(", ");
      case "output": return "Output " + (a.deltaDb >= 0 ? "+" : "") + a.deltaDb + " dB";
      case "imager": return "Stereo width " + Math.round(a.width * 100) + "%";
      case "mbBand": return "Multiband band " + a.band + " " + Object.entries(a.patch || {}).map(([k, v]) => k + "=" + v).join(", ");
      case "saturator": return "Saturator " + JSON.stringify(a.patch);
      case "trackGain": return nameOf(a.trackId) + " fader " + (a.deltaDb >= 0 ? "+" : "") + a.deltaDb + " dB";
      case "trackEq": return nameOf(a.trackId) + " EQ " + ["Low", "Mid", "High"][a.band] + " " +
        (typeof a.gainDb === "number" ? a.gainDb : (a.gainDelta >= 0 ? "+" : "") + a.gainDelta) + " dB" +
        (a.frequency ? " @ " + Math.round(a.frequency) + " Hz" : "");
      case "trackComp": return nameOf(a.trackId) + " compressor";
      case "masterChain": return "Apply full master chain";
      default: return a.type;
    }
  });
}
