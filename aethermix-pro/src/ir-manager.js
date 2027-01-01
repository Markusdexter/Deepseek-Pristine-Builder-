/**
 * AetherMix Pro — Impulse Response Manager (v1.3 platform)
 *
 * Connects the IR library to ConvolutionReverb instances (track inserts and the Aux 1 reverb):
 *  - assigns uploaded or procedural IRs, or returns to the built-in algorithmic IR
 *  - persists the IR inside the reverb state (base64 Float32) so IndexedDB sessions, JSON session
 *    export, undo snapshots and offline renders all carry it
 *  - tracks every live reverb so the UI can list and refresh them
 */

import { setReverbIrHooks, onReverbCreated, rebuildReverbIr } from "./fx-extra.js";
import {
  generateProceduralIr,
  prepareIrFromBuffer,
  serializeIr,
  deserializeIr,
  irToAudioBuffer,
  PROCEDURAL_IRS
} from "./ir-library.js";

/** Live reverb instance -> IR record ({ name, kind, sampleRate, channels }) */
const assignments = new WeakMap();
/** AudioBuffer cache per (reverb, context) */
const bufferCache = new WeakMap();
/** All live reverb instances (weak). */
const liveReverbs = new Set();
const listeners = new Set();

let installed = false;

function provider(reverb) {
  const ir = assignments.get(reverb);
  if (!ir) return null;
  let cached = bufferCache.get(reverb);
  if (!cached || cached.ir !== ir || cached.sampleRate !== reverb.ctx.sampleRate) {
    cached = { ir, sampleRate: reverb.ctx.sampleRate, buffer: irToAudioBuffer(reverb.ctx, ir) };
    bufferCache.set(reverb, cached);
  }
  return cached.buffer;
}

function decorate(reverb, state) {
  const ir = assignments.get(reverb);
  if (ir) state.ir = serializeIr(ir);
}

function restore(reverb, state) {
  if (!state || typeof state !== "object") return;
  if (state.ir) {
    const ir = deserializeIr(state.ir);
    if (ir) {
      assignments.set(reverb, ir);
      rebuildReverbIr(reverb);
    }
  } else if (assignments.has(reverb) && (state.ir === null || "size" in state || "decay" in state)) {
    // A full reverb state without an IR means the built-in algorithmic IR (e.g. undo of an IR load).
    assignments.delete(reverb);
    rebuildReverbIr(reverb);
  }
}

/** Install hooks into fx-extra (idempotent). */
export function installIrManager() {
  if (installed) return;
  installed = true;
  setReverbIrHooks({ provider, decorate, restore });
  onReverbCreated((reverb) => {
    liveReverbs.add(new WeakRef(reverb));
  });
}

function emit(detail) {
  for (const fn of listeners) {
    try { fn(detail); } catch (err) { console.warn(err); }
  }
}

export function onIrChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Assign an IR record to a reverb. Pass null to return to the built-in algorithmic IR. */
export function assignIr(reverb, ir) {
  if (!reverb) throw new Error("No reverb to assign an IR to.");
  if (ir) assignments.set(reverb, ir);
  else assignments.delete(reverb);
  rebuildReverbIr(reverb);
  emit({ reverb, ir: ir || null });
  return ir || null;
}

export function assignProceduralIr(reverb, kind) {
  const ir = generateProceduralIr(kind, reverb.ctx.sampleRate);
  return assignIr(reverb, ir);
}

export function getAssignedIr(reverb) {
  return assignments.get(reverb) || null;
}

export function describeIr(reverb) {
  const ir = assignments.get(reverb);
  if (!ir) return { kind: "algorithmic", name: "Algorithmic (size/decay)", durationSec: reverb.decay };
  return { kind: ir.kind, name: ir.name, durationSec: ir.channels[0].length / ir.sampleRate, sampleRate: ir.sampleRate };
}

/**
 * Decode an uploaded IR file (WAV, AIFF, FLAC, MP3, OGG... anything decodeAudioData supports).
 * @param {BaseAudioContext} ctx
 * @param {File | Blob | ArrayBuffer} file
 */
export async function decodeIrFile(ctx, file) {
  const arrayBuffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const name = (file && file.name) ? file.name.replace(/\.[^.]+$/, "") : "Custom IR";
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  } catch (err) {
    throw new Error("Could not decode impulse response" + (file && file.name ? " \"" + file.name + "\"" : "") + ": unsupported or corrupt audio file.");
  }
  if (!decoded.length) throw new Error("Impulse response file is empty.");
  return prepareIrFromBuffer(decoded, name, ctx.sampleRate);
}

/**
 * Enumerate reverb targets in an engine: Aux 1 plus every track reverb insert.
 * @returns {Array<{ key: string, label: string, reverb: any, trackId?: string, insertId?: string }>}
 */
export function listReverbTargets(engine) {
  const out = [];
  if (engine && engine.reverbBus && engine.reverbBus.effect) {
    out.push({ key: "aux1", label: "Aux 1 Reverb", reverb: engine.reverbBus.effect });
  }
  if (engine) {
    for (const tr of engine.tracks) {
      for (const slot of tr.inserts || []) {
        if (slot.type === "reverb") {
          out.push({ key: tr.id + ":" + slot.id, label: tr.name + " / Reverb", reverb: slot.processor, trackId: tr.id, insertId: slot.id });
        }
      }
    }
  }
  return out;
}

export function findReverbTarget(engine, key) {
  return listReverbTargets(engine).find((t) => t.key === key) || null;
}

export { PROCEDURAL_IRS, liveReverbs };
