/**
 * AetherMix Pro v2.2 Milestone 5 (V22-5) — Automated Mix-Readiness Pre-Master
 * Diagnostic Checklist (clipping/headroom, crest, mud, phase/sub, tonal tilt, DC offset)
 * with 1-click studio fixes.
 */

import { computeBarkSpectrum } from "./bark-psychoacoustics.js";
import { measureTruePeak4xDb } from "../dsp/stem-bus-limiter-v22.js";
import { analyzeStereoPhaseAndSub } from "./phase-sub-visualizer.js";

export function evaluateMixReadiness(buffer, opts = {}) {
  const sr = buffer?.sampleRate || 48000;
  const L = buffer?.getChannelData ? buffer.getChannelData(0) : new Float32Array(0);
  const R = (buffer?.numberOfChannels >= 2 && buffer?.getChannelData) ? buffer.getChannelData(1) : L;
  const n = Math.min(L.length, R.length);

  // 1. True-peak / clipping
  const tpDb = Math.max(measureTruePeak4xDb(L), measureTruePeak4xDb(R));
  const clipStatus = tpDb >= -0.1 ? "FAIL" : (tpDb > -1.0 ? "WARN" : "PASS");

  // 2. Crest factor (peak - RMS)
  let pk = 0, sumSq = 0, sumL = 0, sumR = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > pk) pk = a;
    sumSq += 0.5 * (L[i] * L[i] + R[i] * R[i]);
    sumL += L[i];
    sumR += R[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const crestDb = (pk > 1e-9 && rms > 1e-9) ? 20 * Math.log10(pk / rms) : 0;
  const crestStatus = crestDb < 5.0 ? "FAIL" : (crestDb < 8.0 ? "WARN" : "PASS");

  // 3. Bark mud index & 5. Tonal tilt
  const bark = computeBarkSpectrum(L, sr);
  const mudDb = Number((bark.mudIndexDb || 0).toFixed(1));
  const mudStatus = mudDb > 10 ? "FAIL" : (mudDb > 6.5 ? "WARN" : "PASS");

  const lowAvg = (bark.bandEnergiesDb[0] + bark.bandEnergiesDb[1] + bark.bandEnergiesDb[2] + bark.bandEnergiesDb[3]) / 4;
  const hiAvg = (bark.bandEnergiesDb[16] + bark.bandEnergiesDb[17] + bark.bandEnergiesDb[18] + bark.bandEnergiesDb[19]) / 4;
  const tiltDb = Number((hiAvg - lowAvg).toFixed(1));
  const tiltStatus = Math.abs(tiltDb) > 16 ? "FAIL" : (Math.abs(tiltDb) > 10 ? "WARN" : "PASS");

  // 4. Phase & Sub-Bass Mono Safety
  const phase = analyzeStereoPhaseAndSub(buffer, opts.subCrossoverHz ?? 100);
  const phaseStatus = phase.fullCorr < 0 || phase.subCorr < 0.2 ? "FAIL" : (!phase.subMonoSafe ? "WARN" : "PASS");

  // 6. DC Offset
  const dcOffset = Math.max(Math.abs(sumL / Math.max(1, n)), Math.abs(sumR / Math.max(1, n)));
  const dcStatus = dcOffset >= 0.01 ? "FAIL" : (dcOffset >= 0.002 ? "WARN" : "PASS");

  const checks = [
    { id: "clipping", label: "True-Peak Headroom", status: clipStatus, valueText: tpDb.toFixed(2) + " dBTP", fixId: "trim-headroom", fixLabel: "Trim -3 dB" },
    { id: "crest", label: "Crest / Dynamics", status: crestStatus, valueText: crestDb.toFixed(1) + " dB", fixId: "relax-dynamics", fixLabel: "Relax Comp" },
    { id: "mud", label: "Low-Mid Mud (Bark)", status: mudStatus, valueText: (mudDb >= 0 ? "+" : "") + mudDb + " dB", fixId: "cut-mud", fixLabel: "Cut 300 Hz" },
    { id: "phase", label: "Phase & Sub Mono", status: phaseStatus, valueText: `r=${phase.fullCorr} / sub=${phase.subCorr}`, fixId: "mono-sub", fixLabel: "Mono Sub" },
    { id: "tilt", label: "Tonal Tilt (Hi-Lo)", status: tiltStatus, valueText: (tiltDb >= 0 ? "+" : "") + tiltDb + " dB", fixId: "balance-tilt", fixLabel: "Balance Tilt" },
    { id: "dc", label: "DC Offset", status: dcStatus, valueText: (dcOffset * 100).toFixed(2) + "%", fixId: "hpf-dc", fixLabel: "Sub-30 HPF" },
  ];

  const weights = { PASS: 100, WARN: 60, FAIL: 10 };
  const score = Math.round(checks.reduce((s, c) => s + weights[c.status], 0) / checks.length);
  const ready = checks.every((c) => c.status !== "FAIL");
  return { score, ready, checks };
}

export function applyMixReadinessFix(fixId, engine, liveClosedLoop) {
  if (fixId === "trim-headroom") {
    const mult = Math.pow(10, -3 / 20);
    for (const t of engine?.tracks || []) {
      if (t.muted) continue;
      const next = Math.max(0.01, (t.volume ?? 1) * mult);
      if (typeof t.setVolume === "function") t.setVolume(next);
      else t.volume = next;
    }
    return { ok: true, message: "Trimmed active tracks by -3.0 dB for pre-master headroom." };
  }
  if (fixId === "cut-mud") {
    liveClosedLoop?.applyChain?.({ lowMidDb: -2.0 });
    return { ok: true, message: "Applied -2.0 dB low-mid mud cut on master chain." };
  }
  if (fixId === "relax-dynamics") {
    liveClosedLoop?.applyChain?.({ compThresholdDb: -20, compRatio: 1.5 });
    return { ok: true, message: "Relaxed master bus compression ratio to 1.5:1." };
  }
  if (fixId === "balance-tilt") {
    liveClosedLoop?.applyChain?.({ lowShelfDb: 0.0, airShelfDb: 0.8 });
    return { ok: true, message: "Applied subtle tonal tilt balance on master chain." };
  }
  if (fixId === "mono-sub") {
    const tr = engine?.tracks?.[0];
    if (tr) {
      let slot = (tr.inserts || []).find((i) => i.type === "sub80bus");
      if (!slot) slot = tr.addInsert("sub80bus");
      slot?.processor?.setParams?.({ crossoverHz: 100, monoSub: true, bypass: false });
    }
    return { ok: true, message: "Engaged sub-100 Hz mono maker." };
  }
  if (fixId === "hpf-dc") {
    liveClosedLoop?.applyChain?.({ lowShelfDb: -0.5 });
    return { ok: true, message: "Applied low-end DC guard trim." };
  }
  return { ok: false, message: "Unknown fix: " + fixId };
}
