/**
 * AetherMix Pro v2.0 Milestone 2 (V20-2) — Evolutionary CMA-ES Parameter Optimizer
 *   - Pure-JS separable Covariance Matrix Adaptation Evolution Strategy (sep-CMA-ES)
 *   - Deterministic seeded PRNG, Hansen log-weights, cumulative step-size adaptation (CSA)
 *   - Optimizes 8-D mastering chain parameters against closed-loop target physics
 */

import {
  DEFAULT_CHAIN_PARAMS,
  MASTERING_TARGETS,
  measureMasterState,
  renderMasterChainOffline,
} from "./closed-loop-master.js";

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function makeMulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CmaEsOptimizer {
  constructor(opts = {}) {
    const init = Array.isArray(opts.initialMean) ? opts.initialMean.map(Number) : [0];
    this.dim = init.length;
    this.mean = init.slice();
    this.sigma = Number(opts.sigma ?? 0.5);
    this.lower = Array.isArray(opts.lower) ? opts.lower.map(Number) : new Array(this.dim).fill(-Infinity);
    this.upper = Array.isArray(opts.upper) ? opts.upper.map(Number) : new Array(this.dim).fill(Infinity);
    this.lambda = Math.max(4, Number(opts.populationSize ?? (4 + Math.floor(3 * Math.log(this.dim + 1)))));
    this.mu = Math.max(2, Math.floor(this.lambda / 2));

    // Recombination log weights
    const rawW = [];
    let sumW = 0;
    for (let i = 0; i < this.mu; i++) {
      const w = Math.log(this.mu + 0.5) - Math.log(i + 1);
      rawW.push(w);
      sumW += w;
    }
    this.weights = rawW.map((w) => w / sumW);
    let sumW2 = 0;
    for (const w of this.weights) sumW2 += w * w;
    this.muEff = 1 / sumW2;

    // Strategy parameters (Hansen sep-CMA-ES)
    const n = this.dim;
    this.cSigma = (this.muEff + 2) / (n + this.muEff + 5);
    this.dSigma = 1 + 2 * Math.max(0, Math.sqrt((this.muEff - 1) / (n + 1)) - 1) + this.cSigma;
    this.cc = (4 + this.muEff / n) / (n + 4 + (2 * this.muEff) / n);
    this.c1 = 2 / ((n + 1.3) * (n + 1.3) + this.muEff);
    this.cmu = Math.min(1 - this.c1, (2 * (this.muEff - 2 + 1 / this.muEff)) / ((n + 2) * (n + 2) + this.muEff));
    this.chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

    this.pSigma = new Array(n).fill(0);
    this.pc = new Array(n).fill(0);
    this.covDiag = new Array(n).fill(1);
    this.generation = 0;
    this.bestX = this.mean.slice();
    this.bestLoss = Infinity;
    this.seed = Number(opts.seed ?? 2027);
    this._rng = makeMulberry32(this.seed);
  }

  _randn() {
    const u1 = Math.max(1e-12, this._rng());
    const u2 = this._rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  ask() {
    const pop = [];
    for (let k = 0; k < this.lambda; k++) {
      const x = new Array(this.dim);
      for (let i = 0; i < this.dim; i++) {
        const std = this.sigma * Math.sqrt(Math.max(1e-12, this.covDiag[i]));
        x[i] = clamp(this.mean[i] + std * this._randn(), this.lower[i], this.upper[i]);
      }
      pop.push(x);
    }
    return pop;
  }

  tell(candidates, losses) {
    if (!Array.isArray(candidates) || candidates.length !== losses.length) {
      throw new Error("CMA-ES tell() requires matching candidates and losses arrays.");
    }
    const order = candidates.map((x, idx) => ({ x, loss: Number.isFinite(losses[idx]) ? losses[idx] : 1e12 }));
    order.sort((a, b) => a.loss - b.loss);

    if (order[0].loss < this.bestLoss) {
      this.bestLoss = order[0].loss;
      this.bestX = order[0].x.slice();
    }

    const oldMean = this.mean.slice();
    const n = this.dim;
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let k = 0; k < this.mu; k++) m += this.weights[k] * order[k].x[i];
      this.mean[i] = clamp(m, this.lower[i], this.upper[i]);
    }

    // Update evolution paths & diagonal covariance
    const stepScale = Math.sqrt(this.cSigma * (2 - this.cSigma) * this.muEff);
    const pcScale = Math.sqrt(this.cc * (2 - this.cc) * this.muEff);
    let psNorm2 = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.sqrt(Math.max(1e-12, this.covDiag[i]));
      const y = (this.mean[i] - oldMean[i]) / Math.max(1e-12, this.sigma);
      this.pSigma[i] = (1 - this.cSigma) * this.pSigma[i] + stepScale * (y / d);
      this.pc[i] = (1 - this.cc) * this.pc[i] + pcScale * y;
      psNorm2 += this.pSigma[i] * this.pSigma[i];

      let rankMu = 0;
      for (let k = 0; k < this.mu; k++) {
        const yk = (order[k].x[i] - oldMean[i]) / Math.max(1e-12, this.sigma);
        rankMu += this.weights[k] * yk * yk;
      }
      this.covDiag[i] = clamp(
        (1 - this.c1 - this.cmu) * this.covDiag[i] + this.c1 * this.pc[i] * this.pc[i] + this.cmu * rankMu,
        1e-8,
        1e4
      );
    }

    // Cumulative step-size adaptation (CSA)
    const psNorm = Math.sqrt(psNorm2);
    this.sigma = clamp(
      this.sigma * Math.exp((this.cSigma / this.dSigma) * (psNorm / this.chiN - 1)),
      1e-5,
      10
    );
    this.generation++;
  }

  getState() {
    return {
      dim: this.dim,
      mean: this.mean.slice(),
      sigma: this.sigma,
      lower: this.lower.slice(),
      upper: this.upper.slice(),
      populationSize: this.lambda,
      pSigma: this.pSigma.slice(),
      pc: this.pc.slice(),
      covDiag: this.covDiag.slice(),
      generation: this.generation,
      bestX: this.bestX.slice(),
      bestLoss: this.bestLoss,
      seed: this.seed,
    };
  }

  static fromState(st) {
    const opt = new CmaEsOptimizer({
      initialMean: st.mean,
      sigma: st.sigma,
      lower: st.lower,
      upper: st.upper,
      populationSize: st.populationSize,
      seed: st.seed,
    });
    opt.pSigma = st.pSigma.slice();
    opt.pc = st.pc.slice();
    opt.covDiag = st.covDiag.slice();
    opt.generation = st.generation;
    opt.bestX = st.bestX.slice();
    opt.bestLoss = st.bestLoss;
    return opt;
  }
}

function vectorToChainParams(x, target) {
  const p = JSON.parse(JSON.stringify(DEFAULT_CHAIN_PARAMS));
  p.eqGainsDb = [x[0], x[1], x[2], x[3], x[4]];
  p.dynamics.enabled = true;
  p.dynamics.thresholdDb = x[5];
  p.dynamics.ratio = 2.0;
  p.stereo.width = x[6];
  p.loudness.gainDb = x[7];
  p.loudness.ceilingDb = Number.isFinite(target.ceilingDb) ? target.ceilingDb : -1.0;
  return p;
}

function computeMasteringLoss(metrics, target) {
  const lufsErr = Number.isFinite(metrics.lufs) ? (metrics.lufs - target.lufs) : 24;
  const tpOver = Number.isFinite(metrics.truePeakDb) ? Math.max(0, metrics.truePeakDb - (target.ceilingDb ?? -1.0)) : 0;
  const corrPen = (metrics.correlation ?? 1) < 0.15 ? (0.15 - metrics.correlation) * 10 : 0;
  return lufsErr * lufsErr + tpOver * tpOver * 16 + corrPen * corrPen;
}

/**
 * Run sep-CMA-ES optimization over the 8-D mastering chain against target physics.
 */
export function optimizeMasterChainCmaEs(sourceBuffer, opts = {}) {
  const target = opts.target || MASTERING_TARGETS.spotify;
  const generations = Math.max(1, Math.min(30, Number(opts.generations ?? 8)));
  const initialMetrics = measureMasterState(sourceBuffer);
  const initialLoss = computeMasteringLoss(initialMetrics, target);

  const lufsDelta = Number.isFinite(initialMetrics.lufs) ? clamp(target.lufs - initialMetrics.lufs, -10, 12) : 0;
  const opt = new CmaEsOptimizer({
    initialMean: [0, 0, 0, 0, 0, -18, 1.0, lufsDelta * 0.6],
    sigma: Number(opts.sigma ?? 1.2),
    lower: [-4.5, -4.5, -4.5, -4.5, -4.5, -30, 0.7, -10],
    upper: [4.5, 4.5, 4.5, 4.5, 4.5, -6, 1.4, 14],
    populationSize: Number(opts.populationSize ?? 8),
    seed: Number(opts.seed ?? 2027),
  });

  let bestMetrics = initialMetrics;
  let bestParams = vectorToChainParams(opt.mean, target);
  const history = [];

  for (let g = 0; g < generations; g++) {
    const pop = opt.ask();
    const losses = [];
    for (const x of pop) {
      const params = vectorToChainParams(x, target);
      const rendered = renderMasterChainOffline(sourceBuffer, params);
      const m = measureMasterState(rendered);
      const loss = computeMasteringLoss(m, target);
      losses.push(loss);
      if (loss < opt.bestLoss) {
        bestMetrics = m;
        bestParams = params;
      }
    }
    opt.tell(pop, losses);
    history.push({ generation: g + 1, bestLoss: Number(opt.bestLoss.toFixed(4)), sigma: Number(opt.sigma.toFixed(4)) });
  }

  return {
    bestParams,
    bestMetrics,
    initialMetrics,
    bestLoss: opt.bestLoss,
    initialLoss,
    generations,
    optimizerState: opt.getState(),
    history,
  };
}
