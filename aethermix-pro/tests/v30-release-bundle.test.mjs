import test from "node:test";
import assert from "node:assert/strict";
import { RELEASE_PIPELINE_PRESETS, generateReleaseBundle } from "../src/release-bundle.js";
import { verifyAdmBwf } from "../src/adm-bwf.js";

function makeMasterBuf(sr = 48000, durSec = 0.5) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr);
    R[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr + 0.1);
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V30-5: generateReleaseBundle creates verified ZIP with WAV, FLAC, ADM BWF, HTML/SVG Certificate & QC JSON", () => {
  assert.ok(RELEASE_PIPELINE_PRESETS.streaming && RELEASE_PIPELINE_PRESETS.broadcast);
  const buf = makeMasterBuf();
  const res = generateReleaseBundle(buf, { title: "v3.0 Launch Master", artist: "Markus Dexter", preset: "streaming" });

  assert.equal(res.zipBytes[0], 0x50); // 'P'
  assert.equal(res.zipBytes[1], 0x4B); // 'K'
  assert.equal(res.manifest.length, 5);
  const names = res.manifest.map((m) => m.name);
  assert.deepEqual(names, [
    "master_24bit.wav",
    "master_lossless.flac",
    "master_adm_bwf.wav",
    "mastering_certificate.html",
    "qc_report.json"
  ]);
  assert.equal(res.admVerification.valid, true);
  assert.equal(res.flacMagic, "fLaC");
  assert.ok(res.certificate.certificateId.startsWith("AMP-CERT-"));
  assert.ok(Number.isFinite(res.qcReport.integratedLufs));
});
