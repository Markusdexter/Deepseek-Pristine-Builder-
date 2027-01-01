import test from "node:test";
import assert from "node:assert/strict";
import { analyzeStereoPhaseAndSub } from "../src/analysis/phase-sub-visualizer.js";

test("V22-2: analyzeStereoPhaseAndSub detects wide/out-of-phase sub-bass vs mono-safe sub-bass", () => {
  const sr = 48000, N = 16384;
  // Case A: Mono-safe sub (60 Hz in-phase) + wide highs (2500 Hz opposite phase)
  const aL = new Float32Array(N), aR = new Float32Array(N);
  // Case B: Out-of-phase sub (60 Hz inverted in R)
  const bL = new Float32Array(N), bR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const sub = 0.3 * Math.sin(2 * Math.PI * 60 * i / sr);
    const hi = 0.2 * Math.sin(2 * Math.PI * 2500 * i / sr);
    aL[i] = sub + hi; aR[i] = sub - hi;
    bL[i] = sub + hi; bR[i] = -sub + hi;
  }
  const repA = analyzeStereoPhaseAndSub({ sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? aL : aR) }, 120);
  const repB = analyzeStereoPhaseAndSub({ sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? bL : bR) }, 120);

  assert.ok(repA.subCorr > 0.9, "Mono sub should have subCorr > 0.9, got " + repA.subCorr);
  assert.equal(repA.subMonoSafe, true);
  assert.ok(repB.subCorr < -0.5, "Inverted sub should have subCorr < -0.5, got " + repB.subCorr);
  assert.equal(repB.subMonoSafe, false);
});

test("V22-2: analyzeStereoPhaseAndSub estimates sub-sample L/R phase lag accurately", () => {
  const sr = 48000, N = 16384, lagSmp = 12;
  const L = new Float32Array(N), R = new Float32Array(N);
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  for (let i = 0; i < N; i++) L[i] = 0.25 * rand();
  for (let i = lagSmp; i < N; i++) R[i] = L[i - lagSmp];

  const rep = analyzeStereoPhaseAndSub({ sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) }, 100);
  assert.ok(Math.abs(rep.lagSamples - lagSmp) < 0.6, "Expected lag ~12 smp, got " + rep.lagSamples);
});
