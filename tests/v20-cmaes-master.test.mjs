import test from "node:test";
import assert from "node:assert/strict";
import { CmaEsOptimizer, optimizeMasterChainCmaEs } from "../src/analysis/cmaes-master.js";
import { MASTERING_TARGETS } from "../src/analysis/closed-loop-master.js";

test("V20-2: CmaEsOptimizer converges on 6-D Rosenbrock/Sphere bowl and serializes/restores state deterministically", () => {
  const target = [1.5, -0.8, 2.2, -1.1, 0.5, 1.0];
  const opt = new CmaEsOptimizer({
    initialMean: [0, 0, 0, 0, 0, 0],
    sigma: 1.0,
    lower: [-5, -5, -5, -5, -5, -5],
    upper: [5, 5, 5, 5, 5, 5],
    seed: 1337,
  });
  const lossFn = (x) => {
    let s = 0;
    for (let i = 0; i < target.length; i++) s += (x[i] - target[i]) ** 2;
    return s;
  };
  const initLoss = lossFn(opt.mean);
  for (let g = 0; g < 60; g++) {
    const pop = opt.ask();
    opt.tell(pop, pop.map(lossFn));
  }
  assert.ok(opt.bestLoss < initLoss * 1e-3, "expected >1000x loss reduction, got " + opt.bestLoss + " vs " + initLoss);

  // State round-trip
  const saved = opt.getState();
  const restored = CmaEsOptimizer.fromState(saved);
  assert.equal(restored.generation, opt.generation);
  assert.deepEqual(restored.mean, opt.mean);
  assert.equal(restored.bestLoss, opt.bestLoss);
});

test("V20-2: optimizeMasterChainCmaEs reduces mastering target error on a quiet audio buffer", () => {
  const sr = 48000, N = sr * 1; // 1 second stereo test signal
  const L = new Float32Array(N), R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const s = 0.08 * Math.sin(2 * Math.PI * 100 * t) + 0.05 * Math.sin(2 * Math.PI * 1000 * t) + 0.03 * Math.sin(2 * Math.PI * 6000 * t);
    L[i] = s;
    R[i] = s * 0.92 + 0.02 * Math.cos(2 * Math.PI * 2000 * t);
  }
  const buf = { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: (c) => (c === 0 ? L : R) };
  const res = optimizeMasterChainCmaEs(buf, {
    target: MASTERING_TARGETS.spotify,
    generations: 6,
    populationSize: 6,
    seed: 42,
  });
  assert.ok(res.bestLoss < res.initialLoss, "CMA-ES should improve loss: " + res.bestLoss + " vs " + res.initialLoss);
  assert.ok(res.bestMetrics.lufs > res.initialMetrics.lufs, "quiet mix should move closer to -14 LUFS");
  assert.ok(res.optimizerState && Array.isArray(res.optimizerState.covDiag));
});
