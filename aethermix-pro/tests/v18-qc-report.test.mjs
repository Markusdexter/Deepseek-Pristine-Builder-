/**
 * AetherMix Pro v1.8 Milestone 8 (V18-8) — Mastering Quality-Control (QC) & Mix Diagnostics
 * Report Generator Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMasterQC, formatQCReportMarkdown } from "../src/qc-report.js";

test("v1.8 M8 (V18-8): analyzeMasterQC detects DC offset, clipping, stereo correlation & 6-platform compliance", () => {
  const sr = 48000;
  const N = sr * 1;
  const L = new Float32Array(N), R = new Float32Array(N);
  // 1 kHz sine with +0.02 DC offset and 5 clipped samples
  for (let i = 0; i < N; i++) {
    const s = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr) + 0.02;
    L[i] = s; R[i] = s;
  }
  for (let i = 100; i < 105; i++) L[i] = 1.0;

  const buf = { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
  const qc = analyzeMasterQC(buf, { title: "Test Master" });

  assert.equal(qc.title, "Test Master");
  assert.ok(Number.isFinite(qc.integratedLufs));
  assert.ok(Number.isFinite(qc.truePeakDbtp));
  assert.ok(qc.dcOffsetMax >= 0.015, `expected DC offset >= 0.015, got ${qc.dcOffsetMax}`);
  assert.equal(qc.dcOffsetPass, false);
  assert.equal(qc.clippedSamples, 5);
  assert.ok(qc.correlation > 0.95);
  assert.equal(Object.keys(qc.platforms).length, 6);

  const md = formatQCReportMarkdown(qc);
  assert.ok(md.includes("# AetherMix Pro — Mastering QC Report"));
  assert.ok(md.includes("Spotify Streaming"));
  assert.ok(md.includes("Broadcast EBU R128"));
});
