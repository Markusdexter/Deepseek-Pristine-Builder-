/**
 * AetherMix Pro v1.3 (analysis stream) — Analysis Web Worker.
 *
 * Runs the heavy offline jobs off the UI thread:
 *   analyzeSession  whole-file analysis of every track and the master
 *   spectrogram     log-frequency STFT spectrogram (master or reference)
 *   masking         critical-band masking analysis between tracks
 *   rhythm          onset / tempo estimate for one signal
 *
 * Messages: { id, type, payload } -> { id, ok, result | error, elapsedMs }
 * Audio travels as plain { sampleRate, channels: Float32Array[] } records.
 */

import { bufferLike } from "./dsp-core.js";
import { analyzeSession, analyzeWholeFile } from "./offline-analysis.js";
import { computeSpectrogram } from "./spectrogram.js";
import { analyzeMasking, maskingAgainstRest } from "./masking.js";
import { analyzeRhythm } from "./rhythm.js";
import { monoSum } from "./dsp-core.js";

const toBuffer = (rec) => bufferLike(rec.channels, rec.sampleRate);

const handlers = {
  analyzeSession(payload, progress) {
    const session = {
      tracks: (payload.tracks || []).map((t) => ({ id: t.id, name: t.name, buffer: toBuffer(t) })),
      master: payload.master ? toBuffer(payload.master) : null
    };
    return analyzeSession(session, progress);
  },
  analyzeOne(payload) {
    return analyzeWholeFile(toBuffer(payload), { id: payload.id, name: payload.name, role: payload.role });
  },
  spectrogram(payload) {
    return computeSpectrogram(toBuffer(payload), payload.opts || {});
  },
  masking(payload, progress) {
    const tracks = (payload.tracks || []).map((t) => ({ id: t.id, name: t.name, buffer: toBuffer(t), gainDb: t.gainDb, active: t.active }));
    progress(0.2, "Computing critical-band profiles");
    const pairs = analyzeMasking(tracks, payload.opts || {});
    progress(0.8, "Comparing each track with the rest of the mix");
    const rest = tracks.length > 1 ? maskingAgainstRest(tracks, payload.opts || {}) : [];
    return { ...pairs, againstRest: rest };
  },
  rhythm(payload) {
    const r = analyzeRhythm(monoSum(toBuffer(payload)), payload.sampleRate);
    return { bpm: r.bpm, confidence: r.confidence, onsetCount: r.onsetCount, candidates: r.candidates };
  }
};

self.onmessage = (ev) => {
  const { id, type, payload } = ev.data || {};
  const t0 = Date.now();
  const progress = (p, label) => self.postMessage({ id, progress: p, label });
  try {
    const fn = handlers[type];
    if (!fn) throw new Error("Unknown analysis job: " + type);
    const result = fn(payload || {}, progress);
    const transfer = [];
    if (result && result.data instanceof Uint8Array) transfer.push(result.data.buffer);
    self.postMessage({ id, ok: true, result, elapsedMs: Date.now() - t0 }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err), elapsedMs: Date.now() - t0 });
  }
};
