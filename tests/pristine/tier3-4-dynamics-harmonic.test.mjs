/**
 * Pristine Spec Oracles — Tier 3 (Dynamics) & Tier 4 (Harmonic/Saturation)
 * Reference: docs/PRISTINE_SPEC.md §1 (Tiers 3–4)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { averagePowerSpectrum } from "../../src/analysis.js";
import { makeBuffer, sine } from "../helpers.mjs";
const sineWave = (freq, sr, n, amp = 1) => sine(freq, sr, n / sr, amp);

const here = dirname(fileURLToPath(import.meta.url));

test("Rule 3.1: Exponential smoother tau step response reaches 63.2% +- 0.5% at t = tau", async () => {
  const { OnePoleSmoother } = await import("../../src/pristine-dsp.js");
  const sr = 48000;
  for (const tauMs of [1, 10, 50]) {
    const tauSec = tauMs / 1000;
    const sm = new OnePoleSmoother(tauSec, sr);
    const steps = Math.round(tauSec * sr);
    let y = 0;
    for (let i = 0; i < steps; i++) y = sm.processSample(1.0);
    const pct = y * 100;
    assert.ok(Math.abs(pct - 63.212) <= 0.5, `tau=${tauMs}ms reached ${pct.toFixed(3)}% (expected 63.21 +- 0.5%)`);
  }
});

test("Rule 3.2: Sidechain HPF (100-200 Hz) reduces bass ducking on kick+bass >= 3 dB", { skip: "PENDING (v13-dsp): sidechain HPF compressor is being implemented on v13-dsp" }, () => {
  assert.fail("PENDING v13-dsp");
});

test("Rule 3.3: Lookahead limiter worklet prevents overshoot on 0 dBFS step after lookahead window", () => {
  // Load LookaheadLimiterProcessor in a minimal AudioWorkletGlobalScope shim
  const code = readFileSync(join(here, "../../src/worklets/limiter-processor.js"), "utf8");
  let ProcessorCtor = null;
  const sr = 48000;
  class BaseProc {
    constructor() { this.port = { postMessage() {}, onmessage: null }; }
  }
  const fn = new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", code);
  fn(BaseProc, (_name, ctor) => { ProcessorCtor = ctor; }, sr);
  assert.ok(ProcessorCtor, "limiter worklet must register a processor");

  const proc = new ProcessorCtor({ processorOptions: { lookaheadMs: 3.0 } });
  const ceilingDb = -1.0;
  const ceilingLin = Math.pow(10, ceilingDb / 20);
  const blockSize = 128;
  const totalBlocks = 16; // 2048 samples (~42.6 ms > 3 ms lookahead)
  const params = {
    driveDb: new Float32Array([6.0]),
    ceilingDb: new Float32Array([ceilingDb]),
    releaseMs: new Float32Array([80]),
    bypass: new Float32Array([0])
  };

  let maxAfterLookahead = 0;
  for (let b = 0; b < totalBlocks; b++) {
    const inL = new Float32Array(blockSize).fill(b >= 1 ? 1.0 : 0.0);
    const inR = new Float32Array(blockSize).fill(b >= 1 ? 1.0 : 0.0);
    const outL = new Float32Array(blockSize);
    const outR = new Float32Array(blockSize);
    proc.process([[inL, inR]], [[outL, outR]], params);
    if (b >= 3) {
      for (let i = 0; i < blockSize; i++) {
        maxAfterLookahead = Math.max(maxAfterLookahead, Math.abs(outL[i]), Math.abs(outR[i]));
      }
    }
  }
  assert.ok(maxAfterLookahead <= ceilingLin + 1e-6,
    `overshoot detected: max=${maxAfterLookahead} > ceiling=${ceilingLin}`);
  assert.ok(maxAfterLookahead > ceilingLin * 0.9, "limiter output should approach ceiling, not mute");
});

test("Rule 3.4: Parallel vs upward compression on percussive transients", { skip: "PENDING (v13-dsp): parallel/upward compressor modes are being implemented on v13-dsp" }, () => {
  assert.fail("PENDING v13-dsp");
});

test("Rule 3.5: Soft knee gain-slope continuity across threshold", { skip: "PENDING (v13-dsp): soft-knee dynamics curve is being implemented on v13-dsp" }, () => {
  assert.fail("PENDING v13-dsp");
});

test("Rule 4.1: ADAA1 tanh reduces 19-24 kHz aliased energy by >= 12 dB vs naive tanh (5 kHz sine, drive 4)", async () => {
  const { adaa1Tanh } = await import("../../src/pristine-dsp.js");
  const sr = 48000;
  const n = 16384;
  const x = sineWave(5000, sr, n, 1.0);
  const drive = 4.0;

  const naive = new Float32Array(n);
  for (let i = 0; i < n; i++) naive[i] = Math.tanh(drive * x[i]);
  const adaa = adaa1Tanh(x, drive);

  const bandEnergyDb = (buf, lo, hi) => {
    const { power, binHz } = averagePowerSpectrum(makeBuffer([buf], sr), 4096);
    let s = 0;
    for (let k = 1; k < power.length; k++) {
      const f = k * binHz;
      if (f >= lo && f <= hi) s += power[k];
    }
    return 10 * Math.log10(Math.max(1e-20, s));
  };

  const naiveAlias = bandEnergyDb(naive, 19000, 23800);
  const adaaAlias = bandEnergyDb(adaa, 19000, 23800);
  assert.ok(naiveAlias - adaaAlias >= 12,
    `expected ADAA1 19-24 kHz alias reduction >= 12 dB (naive=${naiveAlias.toFixed(1)}, adaa=${adaaAlias.toFixed(1)}, delta=${(naiveAlias - adaaAlias).toFixed(1)} dB)`);
});

test("Rule 4.2: 4x oversampled saturation improves alias suppression over 1x by >= 6 dB", async () => {
  const { oversample4xSaturate } = await import("../../src/pristine-dsp.js");
  const sr = 48000;
  const n = 16384;
  const x = sineWave(4000, sr, n, 0.95);
  const drive = 5.0;

  const y1 = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) y1[i] = Math.tanh(drive * x[i]) / norm;
  const y4 = oversample4xSaturate(x, drive);

  const aliasDb = (buf) => {
    const { power, binHz } = averagePowerSpectrum(makeBuffer([buf], sr), 4096);
    let s = 0;
    for (let k = 1; k < power.length; k++) {
      const f = k * binHz;
      if (f < 500 || f > 23500) continue;
      if (Math.abs(f - 4000) < 300 || Math.abs(f - 12000) < 300 || Math.abs(f - 20000) < 300) continue;
      s += power[k];
    }
    return 10 * Math.log10(Math.max(1e-20, s));
  };

  const d = aliasDb(y1) - aliasDb(y4);
  assert.ok(d >= 6, `expected >= 6 dB alias improvement at 4x, got ${d.toFixed(2)} dB`);
});

test("Rule 4.3: ADAA1 vs ADAA2 vs trivial saturator amplitude crossover sweep", { skip: "PENDING (v13-dsp): ADAA2 saturator mode is being implemented on v13-dsp" }, () => {
  assert.fail("PENDING v13-dsp");
});
