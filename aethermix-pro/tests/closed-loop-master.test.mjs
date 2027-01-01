import test from "node:test";
import assert from "node:assert/strict";
import {
  MASTERING_TARGETS,
  DEFAULT_CHAIN_PARAMS,
  measureMasterState,
  buildTargetFromReference,
  renderMasterChainOffline,
  runClosedLoopMaster,
} from "../src/analysis/closed-loop-master.js";
import { Biquad } from "../src/dsp/kernels.js";

function makeBroadbandMix(sr = 48000, durSec = 2.0, amp = 0.15, seedInit = 12345) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = seedInit >>> 0;
  const rand = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; };
  // Paul Kellet pink-ish broadband mix + musical tones for realistic loudness & spectrum
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rand();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
    b6 = w * 0.115926;
    const side = 0.03 * Math.sin((2 * Math.PI * 1400 * i) / sr);
    L[i] = amp * (pink + side);
    R[i] = amp * (pink - side);
  }
  return {
    numberOfChannels: 2,
    sampleRate: sr,
    length: n,
    duration: durSec,
    getChannelData: (c) => (c === 0 ? L : R),
  };
}

test("Closed-loop master: measureMasterState returns finite physics across all dimensions", () => {
  const buf = makeBroadbandMix(48000, 1.5, 0.18);
  const m = measureMasterState(buf);
  assert.ok(Number.isFinite(m.lufs) && m.lufs < 0 && m.lufs > -50, `unexpected LUFS: ${m.lufs}`);
  assert.ok(Number.isFinite(m.truePeakDb) && m.truePeakDb <= 0, `unexpected truePeakDb: ${m.truePeakDb}`);
  assert.ok(Number.isFinite(m.crestDb) && m.crestDb > 0, `unexpected crestDb: ${m.crestDb}`);
  assert.ok(Number.isFinite(m.plrDb), "PLR must be finite");
  assert.ok(m.correlation >= -1 && m.correlation <= 1, "correlation in [-1, 1]");
  assert.ok(m.bassCorrelation >= -1 && m.bassCorrelation <= 1, "bassCorrelation in [-1, 1]");
  assert.equal(m.barkDb.length, 24, "24 Bark bands");
  assert.equal(m.bandOffsetsDb.length, 5, "5 level-invariant EQ bands");
});

test("Closed-loop master: level-invariant reference comparison ignores pure volume difference (oXygen rule)", () => {
  const mixQuiet = makeBroadbandMix(48000, 1.5, 0.08, 777);
  const refLoud = makeBroadbandMix(48000, 1.5, 0.32, 777); // +12 dB louder, identical tone
  const mixM = measureMasterState(mixQuiet);
  const refTarget = buildTargetFromReference(refLoud, { useReferenceLufs: false, targetLufs: -14 });
  for (let b = 0; b < 5; b++) {
    const diff = Math.abs(mixM.bandOffsetsDb[b] - refTarget.bandOffsetsDb[b]);
    assert.ok(diff < 0.05, `pure volume difference must not appear as EQ error (band ${b}: ${diff.toFixed(4)} dB)`);
  }
});

test("Closed-loop master: converges quiet mix to Spotify -14 LUFS and <= -1.0 dBTP ceiling", () => {
  const quietMix = makeBroadbandMix(48000, 1.5, 0.04, 4242);
  const initial = measureMasterState(quietMix);
  assert.ok(initial.lufs < -20, `expected quiet starting mix < -20 LUFS, got ${initial.lufs.toFixed(2)}`);

  const result = runClosedLoopMaster(quietMix, { target: "spotify", maxIterations: 6 });
  assert.ok(result.iterations.length >= 1 && result.iterations.length <= 6);
  assert.ok(Math.abs(result.finalMetrics.lufs - (-14.0)) <= 1.0,
    `expected final LUFS near -14.0 ± 1.0, got ${result.finalMetrics.lufs.toFixed(2)} LUFS`);
  assert.ok(result.finalMetrics.truePeakDb <= -0.95,
    `expected true peak <= -0.95 dBTP, got ${result.finalMetrics.truePeakDb.toFixed(2)} dBTP`);
  assert.ok(result.finalErrorScore < result.initialErrorScore,
    `closed loop must reduce total error (${result.finalErrorScore.toFixed(2)} < ${result.initialErrorScore.toFixed(2)})`);
});

test("Closed-loop master: EQ specialist corrects a +7 dB tonal imbalance against reference within safe bounds", () => {
  const refBuf = makeBroadbandMix(48000, 1.5, 0.16, 9001);
  // Create a muddy mix by adding a +7 dB peaking boost at 180 Hz
  const mixL = refBuf.getChannelData(0).slice();
  const mixR = refBuf.getChannelData(1).slice();
  const bqL = new Biquad(48000); bqL.set("peaking", 180, 1.0, 7.0);
  const bqR = new Biquad(48000); bqR.set("peaking", 180, 1.0, 7.0);
  for (let i = 0; i < mixL.length; i++) { mixL[i] = bqL.process(mixL[i]); mixR[i] = bqR.process(mixR[i]); }
  const muddyMix = {
    numberOfChannels: 2, sampleRate: 48000, length: mixL.length, duration: 1.5,
    getChannelData: (c) => (c === 0 ? mixL : mixR),
  };

  const refTarget = buildTargetFromReference(refBuf, { useReferenceLufs: true });
  const result = runClosedLoopMaster(muddyMix, { target: refTarget, maxIterations: 6 });

  const eqSteps = result.iterations.filter((it) => it.specialist === "EQ");
  assert.ok(eqSteps.length >= 1, "expected EQ specialist to be routed for +7 dB tonal error");
  // Low band (80-250 Hz, index 1) should receive a bounded negative cut
  assert.ok(result.chainParams.eqGainsDb[1] < -1.0 && result.chainParams.eqGainsDb[1] >= -4.5,
    `expected bounded cut in Low band, got ${result.chainParams.eqGainsDb[1].toFixed(2)} dB`);
  const initLowErr = Math.abs(result.initialMetrics.bandOffsetsDb[1] - refTarget.bandOffsetsDb[1]);
  const finalLowErr = Math.abs(result.finalMetrics.bandOffsetsDb[1] - refTarget.bandOffsetsDb[1]);
  assert.ok(finalLowErr < initLowErr - 1.5,
    `expected Low band error to drop >= 1.5 dB (init=${initLowErr.toFixed(2)}, final=${finalLowErr.toFixed(2)})`);
});

test("Closed-loop master: Stereo specialist engages bass-mono on out-of-phase sub-bass", () => {
  const sr = 48000;
  const n = Math.round(sr * 1.5);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const sub = 0.25 * Math.sin((2 * Math.PI * 60 * i) / sr);
    const mid = 0.12 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    L[i] = mid + sub;
    R[i] = mid - sub; // inverted sub-bass -> negative bass correlation
  }
  const badBassBuf = { numberOfChannels: 2, sampleRate: sr, length: n, duration: 1.5, getChannelData: (c) => (c === 0 ? L : R) };
  const result = runClosedLoopMaster(badBassBuf, { target: "spotify", maxIterations: 5 });
  assert.ok(result.chainParams.stereo.monoBelowHz >= 100, "Stereo specialist must engage bass-mono >= 100 Hz");
  assert.ok(result.finalMetrics.bassCorrelation > result.initialMetrics.bassCorrelation + 0.5,
    `expected bass correlation improvement (${result.initialMetrics.bassCorrelation.toFixed(2)} -> ${result.finalMetrics.bassCorrelation.toFixed(2)})`);
});

test("Closed-loop master: deterministic cassette replay & Golden Curve targets", () => {
  const buf = makeBroadbandMix(48000, 1.2, 0.12, 31415);
  const r1 = runClosedLoopMaster(buf, { target: "modern_electronic", maxIterations: 4 });
  const r2 = runClosedLoopMaster(buf, { target: "modern_electronic", maxIterations: 4 });
  assert.deepEqual(r1.chainParams, r2.chainParams, "cassette must be deterministic");
  assert.equal(r1.iterations.length, r2.iterations.length);
  assert.ok(MASTERING_TARGETS.modern_electronic.lufs === -9.0);
  assert.ok(MASTERING_TARGETS.audiophile_acoustic.lufs === -14.0);
  // Also verify offline chain renderer respects bypass / default cleanly
  const passthru = renderMasterChainOffline(buf, DEFAULT_CHAIN_PARAMS);
  assert.equal(passthru.length, buf.length);
});
