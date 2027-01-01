/**
 * AetherMix Pro v1.8 Milestone 8 (V18-8) — Mastering Quality-Control (QC) & Mix Diagnostics
 * Report Generator (ITU-R BS.1770-4, 4x True Peak, DC Offset, Clipping, Correlation, 6-Platform Audit).
 */

import { LUFSMeter, computeTruePeak4x } from "./metering.js";
import { DELIVERY_PROFILES, auditDeliveryCompliance } from "./analysis/delivery-audit.js";

export function analyzeMasterQC(audioBuffer, opts = {}) {
  const sr = audioBuffer.sampleRate || 48000;
  const N = audioBuffer.length || 0;
  const L = audioBuffer.getChannelData(0);
  const R = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : L;

  const lufsRes = new LUFSMeter(sr).analyzeBuffer(audioBuffer);
  const integratedLufs = Number.isFinite(lufsRes.integratedLUFS) ? lufsRes.integratedLUFS : -70;
  const tpL = computeTruePeak4x(L).dbTP;
  const tpR = computeTruePeak4x(R).dbTP;
  const truePeakDbtp = Math.max(tpL, tpR);

  let sumL = 0, sumR = 0, sqL = 0, sqR = 0, cross = 0, maxAbs = 0, clippedSamples = 0;
  for (let i = 0; i < N; i++) {
    const a = L[i], b = R[i];
    sumL += a; sumR += b;
    sqL += a * a; sqR += b * b;
    cross += a * b;
    const m = Math.max(Math.abs(a), Math.abs(b));
    if (m > maxAbs) maxAbs = m;
    if (Math.abs(a) >= 0.9999) clippedSamples++;
    if (audioBuffer.numberOfChannels > 1 && Math.abs(b) >= 0.9999) clippedSamples++;
  }

  const dcL = N > 0 ? sumL / N : 0;
  const dcR = N > 0 ? sumR / N : 0;
  const dcOffsetMax = Math.max(Math.abs(dcL), Math.abs(dcR));
  const rmsLin = Math.sqrt((sqL + sqR) / Math.max(1, 2 * N));
  const samplePeakDbfs = 20 * Math.log10(Math.max(1e-12, maxAbs));
  const rmsDbfs = 20 * Math.log10(Math.max(1e-12, rmsLin));
  const crestDb = samplePeakDbfs - rmsDbfs;
  const correlation = (sqL > 1e-18 && sqR > 1e-18) ? cross / Math.sqrt(sqL * sqR) : 1.0;

  // Silence head / tail detection (-60 dBFS threshold)
  const silThresh = 1e-3;
  let headSamples = 0;
  while (headSamples < N && Math.max(Math.abs(L[headSamples]), Math.abs(R[headSamples])) < silThresh) headSamples++;
  let tailSamples = 0;
  while (tailSamples < N && Math.max(Math.abs(L[N - 1 - tailSamples]), Math.abs(R[N - 1 - tailSamples])) < silThresh) tailSamples++;

  const metrics = {
    integratedLufs,
    truePeakDbtp,
    lraLu: Number.isFinite(opts.lraLu) ? opts.lraLu : 7.0,
    minCorrelation: correlation,
    crestDb,
  };

  const platforms = {};
  for (const id of Object.keys(DELIVERY_PROFILES)) {
    platforms[id] = auditDeliveryCompliance(metrics, id);
  }

  return {
    title: opts.title || "Master Bounce",
    timestamp: new Date().toISOString(),
    sampleRate: sr,
    durationSec: Number((N / sr).toFixed(3)),
    integratedLufs: Number(integratedLufs.toFixed(2)),
    truePeakDbtp: Number(truePeakDbtp.toFixed(2)),
    samplePeakDbfs: Number(samplePeakDbfs.toFixed(2)),
    rmsDbfs: Number(rmsDbfs.toFixed(2)),
    crestDb: Number(crestDb.toFixed(2)),
    correlation: Number(correlation.toFixed(3)),
    dcOffsetMax: Number(dcOffsetMax.toFixed(5)),
    dcOffsetPass: dcOffsetMax < 0.005,
    clippedSamples,
    headSilenceSec: Number((headSamples / sr).toFixed(3)),
    tailSilenceSec: Number((tailSamples / sr).toFixed(3)),
    platforms,
  };
}

export function formatQCReportMarkdown(qc) {
  const lines = [
    "# AetherMix Pro — Mastering QC Report",
    "",
    "- **Title**: " + qc.title,
    "- **Generated**: " + qc.timestamp,
    "- **Format**: " + qc.sampleRate + " Hz | " + qc.durationSec + " s",
    "",
    "## Technical Measurements",
    "| Metric | Value | Status |",
    "|---|---|---|",
    "| Integrated Loudness (BS.1770-4) | " + qc.integratedLufs.toFixed(2) + " LUFS | Measured |",
    "| True Peak (4x Oversampled) | " + qc.truePeakDbtp.toFixed(2) + " dBTP | " + (qc.truePeakDbtp <= -1.0 ? "PASS" : "WARN") + " |",
    "| Crest Factor | " + qc.crestDb.toFixed(2) + " dB | " + (qc.crestDb >= 6.0 ? "PASS" : "WARN") + " |",
    "| Stereo Phase Correlation | " + qc.correlation.toFixed(3) + " | " + (qc.correlation >= 0 ? "PASS" : "FAIL") + " |",
    "| Max DC Offset | " + qc.dcOffsetMax.toFixed(5) + " | " + (qc.dcOffsetPass ? "PASS" : "FAIL") + " |",
    "| Clipped Samples (>= 0 dBFS) | " + qc.clippedSamples + " | " + (qc.clippedSamples === 0 ? "PASS" : "FAIL") + " |",
    "| Head / Tail Silence | " + qc.headSilenceSec + "s / " + qc.tailSilenceSec + "s | Info |",
    "",
    "## Platform Delivery Compliance",
    "| Platform | Verdict | Rules Passed |",
    "|---|---|---|",
  ];
  for (const res of Object.values(qc.platforms)) {
    lines.push("| " + res.profile.name + " | **" + (res.passed ? "PASS" : "FAIL") + "** | " + res.passCount + "/" + res.rules.length + " |");
  }
  return lines.join("\n") + "\n";
}
