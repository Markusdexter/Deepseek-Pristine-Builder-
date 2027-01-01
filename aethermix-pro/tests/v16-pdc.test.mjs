/**
 * AetherMix Pro v1.6 — Milestone 3: Automatic Plugin Delay Compensation (PDC)
 * across Tracks, Buses, and Master (#89 + BP-2 Sub-Sample Alignment).
 *
 * Proves:
 *   1. Exact PDC plan computation across tracks, group buses, and master rack.
 *   2. Sample-accurate null-test & cross-correlation alignment proof when parallel
 *      tracks have unequal insert latencies (e.g. 64-sample Linear-Phase FIR vs 0-sample dry).
 *   3. BP-2 fractional-sample track alignment reduces sub-sample lag to < 0.1 samples.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  computeSessionPdcPlan,
  compensateParallelBuffers,
  alignTrackBufferSubsample,
  getTrackLatencySamples,
} from "../src/pdc.js";
import { createKernel } from "../src/dsp/processors.js";
import { estimateSubsampleDelay, alignBufferFractionalDelay } from "../src/dsp/reverbs-alignment-v15.js";

test("v1.6 M3 (#89): computeSessionPdcPlan aligns tracks & group buses to max parallel path latency", () => {
  const sr = 48000;
  const firProc = createKernel("tptsvf", sr);
  firProc.setParams({ mode: "linphase_lp", cutoffHz: 4000 });
  assert.equal(firProc.latencySamples, 64);

  const mockEngine = {
    pdcEnabled: true,
    ctx: { sampleRate: sr },
    tracks: [
      { id: "trk_1", name: "Lead", groupId: null, inserts: [{ enabled: true, processor: firProc }] },
      { id: "trk_2", name: "Dry", groupId: null, inserts: [{ enabled: true, processor: { latencySamples: 0, bypass: false } }] },
      { id: "trk_3", name: "Grouped", groupId: "grp_1", inserts: [{ enabled: true, processor: { latencySamples: 16, bypass: false } }] },
    ],
    groups: [
      { id: "grp_1", name: "Bus A", inserts: [{ enabled: true, processor: { latencySamples: 32, bypass: false } }] },
    ],
    masterDsp: { getTotalLatencySamples: () => 12 },
    limiterKind: "worklet-lookahead",
    masterLimiter: { bypass: false, lookaheadMs: 5 },
  };

  assert.equal(getTrackLatencySamples(mockEngine.tracks[0]), 64);
  const plan = computeSessionPdcPlan(mockEngine);
  assert.equal(plan.maxBusLatencySamples, 64);
  assert.equal(plan.tracks.get("trk_1").compensationSamples, 0);
  assert.equal(plan.tracks.get("trk_2").compensationSamples, 64);
  // trk_3 has 16 + group 32 = 48 -> needs 16 samples compensation to match 64
  assert.equal(plan.tracks.get("trk_3").compensationSamples, 16);
  // master = 12 + 5ms*48 = 252
  assert.equal(plan.masterLatencySamples, 12 + 240);
  assert.equal(plan.totalSessionLatencySamples, 64 + 252);
});

test("v1.6 M3 (#89): PDC null-test proof — unequal latency parallel tracks cancel below -120 dB when compensated", () => {
  const sr = 48000;
  const n = 4096;
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-Math.pow((i - 1000) / 140, 2));
    src[i] = env * (0.5 * Math.sin((2 * Math.PI * 440 * i) / sr) + 0.3 * Math.cos((2 * Math.PI * 1320 * i) / sr));
  }

  // Track A passes through a 64-sample pure delay (simulating linear-phase processor group delay)
  const delaySamples = 64;
  const trackA = new Float32Array(n);
  for (let i = delaySamples; i < n; i++) trackA[i] = src[i - delaySamples];
  // Track B is zero-latency dry
  const trackB = src.slice();

  // Before PDC: inverted sum has huge residual
  let uncompErr = 0;
  for (let i = 0; i < n; i++) uncompErr = Math.max(uncompErr, Math.abs(trackA[i] - trackB[i]));
  assert.ok(uncompErr > 0.3, `expected large uncompensated difference, got ${uncompErr}`);

  // Apply PDC compensation for latencies [64, 0]
  const aligned = compensateParallelBuffers([trackA, trackB], [delaySamples, 0]);
  let maxResidual = 0;
  for (let i = delaySamples; i < n; i++) {
    maxResidual = Math.max(maxResidual, Math.abs(aligned[0][i] - aligned[1][i]));
  }
  const residualDb = 20 * Math.log10(maxResidual + 1e-18);
  assert.ok(residualDb < -120, `expected PDC null residual < -120 dB, got ${residualDb.toFixed(2)} dB`);

  // Also prove linear-phase FIR (tptsvf linphase_lp, 64 samples) + PDC aligns impulse peak to 0.00 samples
  const fir = createKernel("tptsvf", sr);
  fir.setParams({ mode: "linphase_lp", cutoffHz: 6000 });
  const firL = src.slice(), firR = src.slice();
  for (let off = 0; off < n; off += 128) {
    fir.process([firL.subarray(off, off + 128), firR.subarray(off, off + 128)], 128);
  }
  const dryRef = src.slice();
  const firAligned = compensateParallelBuffers([firL, dryRef], [fir.latencySamples, 0]);
  const est = estimateSubsampleDelay(firAligned[1], firAligned[0], 128);
  assert.ok(Math.abs(est.delaySamples) < 0.15, `expected FIR+PDC lag < 0.15 samples, got ${est.delaySamples.toFixed(4)}`);
});

test("v1.6 M3 (BP-2): alignTrackBufferSubsample aligns fractional-delayed track within < 0.1 samples", () => {
  const sr = 48000;
  const n = 4096;
  const refL = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.exp(-Math.pow((i - 1200) / 150, 2));
    refL[i] = env * (0.6 * Math.sin((2 * Math.PI * 600 * i) / sr) + 0.3 * Math.sin((2 * Math.PI * 1900 * i) / sr));
  }
  const shiftedL = alignBufferFractionalDelay(refL, 14.35);

  const makeBuf = (L) => ({
    numberOfChannels: 2,
    sampleRate: sr,
    length: L.length,
    duration: L.length / sr,
    getChannelData: () => L,
  });

  const trRef = { id: "trk_ref", name: "Mic A", buffer: makeBuf(refL.slice()) };
  const trTgt = { id: "trk_tgt", name: "Mic B", buffer: makeBuf(shiftedL.slice()) };
  const mockEngine = {
    tracks: [trRef, trTgt],
    ctx: {
      sampleRate: sr,
      createBuffer: (ch, len, rate) => {
        const data = Array.from({ length: ch }, () => new Float32Array(len));
        return { numberOfChannels: ch, sampleRate: rate, length: len, duration: len / rate, getChannelData: (c) => data[c] };
      },
    },
    _notify() {},
  };

  const res = alignTrackBufferSubsample(mockEngine, "trk_tgt", "trk_ref", 64);
  assert.ok(res.ok);
  assert.ok(Math.abs(res.detectedDelaySamples - 14.35) < 0.1, `detected ${res.detectedDelaySamples}`);
  const after = estimateSubsampleDelay(trRef.buffer.getChannelData(0), trTgt.buffer.getChannelData(0), 64);
  assert.ok(Math.abs(after.delaySamples) < 0.1, `residual lag after BP-2 alignment: ${after.delaySamples}`);
});
