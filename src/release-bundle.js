/**
 * AetherMix Pro v3.0 (V30-5) — End-to-End Mastering Pipeline Presets
 * & One-Click Release Bundle Generator (WAV + FLAC + ADM BWF + HTML/SVG Certificate + QC JSON in one ZIP).
 * Hardened in v3.1 (V31-1): measures real LRA, Crest Factor, Stereo Correlation, and FLAC STREAMINFO MD5
 * so every exported artifact agrees with live meters.
 */

import { encodeWavArrayBuffer, measureBufferTruePeak } from "./exporter.js";
import { encodeFlac } from "./flac-codec.js";
import { embedAdmBwfChunks, verifyAdmBwf } from "./adm-bwf.js";
import { buildMasteringCertificate, renderCertificateHtml } from "./mastering-certificate.js";
import { auditBroadcastCompliance } from "./broadcast-compliance.js";
import { buildStoreZip } from "./stem-batch-export.js";
import { LUFSMeter } from "./metering.js";

export const RELEASE_PIPELINE_PRESETS = Object.freeze({
  streaming: Object.freeze({ id: "streaming", name: "Streaming Release (-14 LUFS / -1 dBTP)", targetLufs: -14.0, ceilingDb: -1.0, bitDepth: 24, broadcastStd: "EBU_R128" }),
  broadcast: Object.freeze({ id: "broadcast", name: "Broadcast Delivery (EBU R128 -23 LUFS / -1 dBTP)", targetLufs: -23.0, ceilingDb: -1.0, bitDepth: 24, broadcastStd: "EBU_R128" }),
  club:      Object.freeze({ id: "club",      name: "Club / DJ Master (-8.5 LUFS / -0.8 dBTP)", targetLufs: -8.5,  ceilingDb: -0.8, bitDepth: 24, broadcastStd: "ATSC_A85" })
});

function measureBufferDynamicsAndStereo(buffer) {
  const n = buffer.length || 0;
  if (!n) return { crestDb: 0, correlation: 1 };
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  let sumSq = 0, peak = 0, dot = 0, sumL2 = 0, sumR2 = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i], r = R[i];
    sumSq += 0.5 * (l * l + r * r);
    const al = Math.abs(l), ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    dot += l * r;
    sumL2 += l * l;
    sumR2 += r * r;
  }
  const rms = Math.sqrt(sumSq / n);
  const crestDb = Number((20 * Math.log10((peak + 1e-12) / (rms + 1e-12))).toFixed(2));
  const correlation = Number((dot / (Math.sqrt(sumL2 * sumR2) + 1e-12)).toFixed(3));
  return { crestDb, correlation };
}

function extractFlacStreaminfoMd5Hex(flacBytes) {
  // fLaC (4) + METADATA_BLOCK_HEADER (4) + STREAMINFO (34); MD5 is bytes 18..33 inside STREAMINFO (offset 26..41)
  if (!flacBytes || flacBytes.length < 42) return "";
  return Array.from(flacBytes.subarray(26, 42), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Generate a complete, verified 5-artifact release ZIP bundle from a master AudioBuffer:
 *   1. master_24bit.wav
 *   2. master_lossless.flac
 *   3. master_adm_bwf.wav
 *   4. mastering_certificate.html
 *   5. qc_report.json
 */
export function generateReleaseBundle(buffer, meta = {}) {
  const preset = RELEASE_PIPELINE_PRESETS[meta.preset] || RELEASE_PIPELINE_PRESETS.streaming;
  const title = String(meta.title || "AetherMix Master");
  const artist = String(meta.artist || "Studio Artist");

  // 1. 24-bit WAV
  const wavAb = encodeWavArrayBuffer(buffer, preset.bitDepth, "tpdf");
  const wavBytes = new Uint8Array(wavAb);

  // 2. Pure-JS Lossless FLAC
  const flacBytes = encodeFlac(buffer, { bitsPerSample: preset.bitDepth });
  const flacMagic = String.fromCharCode(flacBytes[0], flacBytes[1], flacBytes[2], flacBytes[3]);
  const flacMd5 = extractFlacStreaminfoMd5Hex(flacBytes);

  // 3. Verified ITU-R BS.2076 ADM BWF
  const admAb = embedAdmBwfChunks(wavAb, {
    programmeName: title,
    bedLayout: "5.1",
    objects: [{ name: "Lead", azimuth: 0, elevation: 0, distance: 1.0 }]
  });
  const admBytes = new Uint8Array(admAb);
  const admVerification = verifyAdmBwf(admAb);

  // 4. Loudness, Dynamics, Stereo & Compliance QC JSON (all measured from buffer)
  const lufsAnalysis = new LUFSMeter(buffer.sampleRate || 48000).analyzeBuffer(buffer);
  const integratedLufs = Number((Number.isFinite(lufsAnalysis.integratedLUFS) ? lufsAnalysis.integratedLUFS : -70).toFixed(2));
  const lraLu = Number((Number.isFinite(lufsAnalysis.lraLU) ? lufsAnalysis.lraLU : 0).toFixed(2));
  const truePeakDbTP = Number(measureBufferTruePeak(buffer).truePeakDb.toFixed(2));
  const { crestDb, correlation } = measureBufferDynamicsAndStereo(buffer);
  const broadcastAudit = auditBroadcastCompliance(buffer, preset.broadcastStd);

  const qcReport = {
    schema: "aethermix-release-qc/3.1",
    title,
    artist,
    preset: preset.id,
    sampleRate: buffer.sampleRate,
    bitDepth: preset.bitDepth,
    integratedLufs,
    truePeakDbTP,
    lraLu,
    crestDb,
    correlation,
    admValid: admVerification.valid,
    flacMagic,
    flacMd5,
    broadcastAudit,
    generatedAt: new Date().toISOString()
  };
  const qcBytes = new TextEncoder().encode(JSON.stringify(qcReport, null, 2));

  // 5. Printable HTML/SVG Mastering Certificate (exact match to live meters & QC JSON)
  const certificate = buildMasteringCertificate({
    title,
    artist,
    sampleRate: buffer.sampleRate,
    bitDepth: preset.bitDepth,
    integratedLufs,
    truePeakDbTP,
    lraLu,
    crestDb,
    correlation
  });
  const certBytes = new TextEncoder().encode(renderCertificateHtml(certificate));

  const files = [
    { name: "master_24bit.wav", data: wavBytes },
    { name: "master_lossless.flac", data: flacBytes },
    { name: "master_adm_bwf.wav", data: admBytes },
    { name: "mastering_certificate.html", data: certBytes },
    { name: "qc_report.json", data: qcBytes }
  ];
  const zipBytes = buildStoreZip(files);
  const manifest = files.map((f) => ({ name: f.name, bytes: f.data.byteLength }));

  return {
    zipBytes,
    manifest,
    flacMagic,
    flacMd5,
    admVerification,
    certificate,
    qcReport
  };
}
