/**
 * AetherMix Pro v2.4 (V24-3) — Broadcast & Dolby/Spatial Downmix QC Suite
 * Supports Lo/Ro (ITU-R BS.775), Lt/Rt (Dolby Pro Logic II 90° surround matrix),
 * mono folddown verification, BS.1770 loudness & true-peak comparison, and
 * windowed mono-collapse / phase-cancellation alert logging.
 */

import { LUFSMeter } from "../metering.js";

function mkStereo(L, R, sampleRate) {
  return {
    sampleRate,
    numberOfChannels: 2,
    length: L.length,
    getChannelData: (c) => (c === 0 ? L : R)
  };
}

function mkMono(M, sampleRate) {
  return {
    sampleRate,
    numberOfChannels: 1,
    length: M.length,
    getChannelData: () => M
  };
}

/** Simple 1st-order all-pass Hilbert-like 90° phase shifter approximation for surround matrixing. */
function phaseShift90(samples) {
  const n = samples.length;
  const out = new Float32Array(n);
  const a1 = 0.6923878, a2 = 0.9360654322959;
  let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
  for (let i = 0; i < n; i++) {
    const x = samples[i];
    const s1 = a1 * (x - y1) + x1; x1 = x; y1 = s1;
    const s2 = a2 * (s1 - y2) + x2; x2 = s1; y2 = s2;
    out[i] = s2;
  }
  return out;
}

/**
 * ITU-R BS.775 Lo/Ro stereo folddown from 1..6 channels (L, R, C, LFE, Ls, Rs).
 */
export function downmixLoRo(buffer, opts = {}) {
  const sr = buffer.sampleRate || 48000;
  const n = buffer.length || 0;
  const ch = buffer.numberOfChannels || 0;
  const Lo = new Float32Array(n);
  const Ro = new Float32Array(n);
  if (n === 0 || ch === 0) return mkStereo(Lo, Ro, sr);

  const cGain = typeof opts.centerGain === "number" ? opts.centerGain : Math.SQRT1_2;
  const sGain = typeof opts.surroundGain === "number" ? opts.surroundGain : Math.SQRT1_2;
  const lfeGain = typeof opts.lfeGain === "number" ? opts.lfeGain : 0;

  const L = buffer.getChannelData(0);
  const R = ch >= 2 ? buffer.getChannelData(1) : L;
  const C = ch >= 3 ? buffer.getChannelData(2) : null;
  const LFE = ch >= 6 ? buffer.getChannelData(3) : null;
  const Ls = ch >= 6 ? buffer.getChannelData(4) : (ch >= 5 ? buffer.getChannelData(3) : null);
  const Rs = ch >= 6 ? buffer.getChannelData(5) : (ch >= 5 ? buffer.getChannelData(4) : null);

  for (let i = 0; i < n; i++) {
    let l = L[i], r = R[i];
    if (C) { l += cGain * C[i]; r += cGain * C[i]; }
    if (LFE && lfeGain > 0) { l += lfeGain * LFE[i]; r += lfeGain * LFE[i]; }
    if (Ls) l += sGain * Ls[i];
    if (Rs) r += sGain * Rs[i];
    Lo[i] = l;
    Ro[i] = r;
  }
  return mkStereo(Lo, Ro, sr);
}

/**
 * Dolby Pro Logic II Lt/Rt matrix stereo folddown with 90° surround phase shift.
 */
export function downmixLtRt(buffer, opts = {}) {
  const sr = buffer.sampleRate || 48000;
  const n = buffer.length || 0;
  const ch = buffer.numberOfChannels || 0;
  const Lt = new Float32Array(n);
  const Rt = new Float32Array(n);
  if (n === 0 || ch === 0) return mkStereo(Lt, Rt, sr);

  const cGain = typeof opts.centerGain === "number" ? opts.centerGain : Math.SQRT1_2;
  const L = buffer.getChannelData(0);
  const R = ch >= 2 ? buffer.getChannelData(1) : L;
  const C = ch >= 3 ? buffer.getChannelData(2) : null;
  const LsRaw = ch >= 6 ? buffer.getChannelData(4) : (ch >= 5 ? buffer.getChannelData(3) : null);
  const RsRaw = ch >= 6 ? buffer.getChannelData(5) : (ch >= 5 ? buffer.getChannelData(4) : null);
  const Ls = LsRaw ? phaseShift90(LsRaw) : null;
  const Rs = RsRaw ? phaseShift90(RsRaw) : null;

  const kMaj = 0.8660254; // sqrt(3)/2
  const kMin = 0.5;

  for (let i = 0; i < n; i++) {
    let l = L[i], r = R[i];
    if (C) { l += cGain * C[i]; r += cGain * C[i]; }
    if (Ls) { l -= kMaj * Ls[i]; r += kMin * Ls[i]; }
    if (Rs) { l -= kMin * Rs[i]; r += kMaj * Rs[i]; }
    Lt[i] = l;
    Rt[i] = r;
  }
  return mkStereo(Lt, Rt, sr);
}

/**
 * Mono folddown: M = 0.5 * (Lo + Ro).
 */
export function downmixMono(stereoBuffer) {
  const sr = stereoBuffer.sampleRate || 48000;
  const n = stereoBuffer.length || 0;
  const M = new Float32Array(n);
  if (n === 0 || (stereoBuffer.numberOfChannels || 0) === 0) return mkMono(M, sr);
  const L = stereoBuffer.getChannelData(0);
  const R = stereoBuffer.numberOfChannels >= 2 ? stereoBuffer.getChannelData(1) : L;
  for (let i = 0; i < n; i++) M[i] = 0.5 * (L[i] + R[i]);
  return mkMono(M, sr);
}

/**
 * Run full Broadcast & Spatial Downmix QC Suite on a stereo or surround buffer.
 */
export function runDownmixQcSuite(buffer, opts = {}) {
  const sr = buffer.sampleRate || 48000;
  const meter = new LUFSMeter(sr);
  const loRoBuf = downmixLoRo(buffer, opts);
  const ltRtBuf = downmixLtRt(buffer, opts);
  const monoBuf = downmixMono(loRoBuf);

  const source = meter.analyzeBuffer(buffer);
  const loRo = meter.analyzeBuffer(loRoBuf);
  const ltRt = meter.analyzeBuffer(ltRtBuf);
  const mono = meter.analyzeBuffer(monoBuf);

  // Global & windowed correlation + mono-collapse scan (100 ms hops)
  const L = loRoBuf.getChannelData(0);
  const R = loRoBuf.getChannelData(1);
  const n = L.length;
  let num = 0, denL = 0, denR = 0, stereoEnergy = 0, monoEnergy = 0;
  for (let i = 0; i < n; i++) {
    num += L[i] * R[i];
    denL += L[i] * L[i];
    denR += R[i] * R[i];
    stereoEnergy += 0.5 * (L[i] * L[i] + R[i] * R[i]);
    const m = 0.5 * (L[i] + R[i]);
    monoEnergy += m * m;
  }
  const correlation = denL > 1e-18 && denR > 1e-18 ? num / Math.sqrt(denL * denR) : 1;
  const monoDropDb = stereoEnergy > 1e-18
    ? 10 * Math.log10(stereoEnergy / Math.max(1e-18, monoEnergy))
    : 0;

  const win = Math.max(64, Math.round(sr * 0.1));
  const monoCollapseAlerts = [];
  const dropThreshDb = typeof opts.monoDropThresholdDb === "number" ? opts.monoDropThresholdDb : 3.0;
  for (let start = 0; start + win <= n; start += win) {
    let wn = 0, wL = 0, wR = 0, wSt = 0, wMo = 0;
    for (let i = start; i < start + win; i++) {
      wn += L[i] * R[i]; wL += L[i] * L[i]; wR += R[i] * R[i];
      wSt += 0.5 * (L[i] * L[i] + R[i] * R[i]);
      const m = 0.5 * (L[i] + R[i]); wMo += m * m;
    }
    if (wSt < 1e-8) continue; // ignore silence
    const wCorr = wL > 1e-18 && wR > 1e-18 ? wn / Math.sqrt(wL * wR) : 1;
    const wDrop = 10 * Math.log10(wSt / Math.max(1e-18, wMo));
    if (wCorr < 0 || wDrop > dropThreshDb) {
      monoCollapseAlerts.push({
        timeSec: Number((start / sr).toFixed(2)),
        correlation: Number(wCorr.toFixed(3)),
        monoDropDb: Number(wDrop.toFixed(2)),
        severity: wCorr < -0.25 || wDrop > 6 ? "critical" : "warning"
      });
    }
  }

  const passed = monoCollapseAlerts.length === 0 && correlation >= 0 && monoDropDb <= dropThreshDb;
  return {
    passed,
    correlation: Number(correlation.toFixed(3)),
    monoDropDb: Number(monoDropDb.toFixed(2)),
    source,
    loRo,
    ltRt,
    mono,
    monoCollapseAlerts
  };
}
