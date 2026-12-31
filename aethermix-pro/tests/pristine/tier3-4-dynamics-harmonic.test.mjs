import { measureSaturationCrossoverSweep } from "../../src/pristine-dsp.js";
/**
 * Pristine Spec Oracles — Tier 3 (Dynamics) & Tier 4 (Harmonic/Saturation)
 * Reference: docs/PRISTINE_SPEC.md §1 (Tiers 3–4)
 */
import test from "node:test";
import { GlueCompressorKernel } from "../../src/dsp/processors.js";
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

test("Rule 3.2: Sidechain HPF (100-200 Hz) reduces bass ducking on kick+bass >= 3 dB (v13-dsp)", () => {
  const sr = 48000;
  const n = sr; // 1 second
  const makeMix = () => {
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Strong 50 Hz kick/sub (-3 dBFS) + quiet 1 kHz mid tone (-24 dBFS)
      const s = 0.7 * Math.sin((2 * Math.PI * 50 * i) / sr) + 0.06 * Math.sin((2 * Math.PI * 1000 * i) / sr);
      L[i] = s; R[i] = s;
    }
    return [L, R];
  };
  const run = (scHpfHz) => {
    const k = new GlueCompressorKernel(sr);
    k.setParams({ bypass: false, mode: "glue", thresholdDb: -24, ratio: 8, attackMs: 2, releaseMs: 50, kneeDb: 0, scHpfHz, makeupDb: 0, mix: 1 });
    k.snapBypass();
    const ch = makeMix();
    for (let off = 0; off < n; off += 128) {
      const m = Math.min(128, n - off);
      k.process([ch[0].subarray(off, off + m), ch[1].subarray(off, off + m)], m);
    }
    // Measure 1 kHz component (DFT at 1000 Hz over second half)
    let re = 0, im = 0;
    for (let i = n / 2; i < n; i++) {
      const ph = (2 * Math.PI * 1000 * i) / sr;
      re += ch[0][i] * Math.cos(ph);
      im += ch[0][i] * Math.sin(ph);
    }
    return 20 * Math.log10(Math.hypot(re, im) / (n / 4) + 1e-12);
  };
  const noHpfDb = run(0);
  const withHpfDb = run(180);
  const improvementDb = withHpfDb - noHpfDb;
  assert.ok(improvementDb >= 3.0, "expected >= 3 dB less ducking with 180 Hz SC HPF, got " + improvementDb.toFixed(2) + " dB");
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

test("Rule 3.4: Parallel vs upward compression on percussive transients (v13-dsp)", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.5);
  const makeSig = () => {
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Quiet sustain body (-36 dBFS) with a loud transient burst (-3 dBFS) in the middle
      const amp = (i >= sr * 0.1 && i < sr * 0.12) ? 0.7 : 0.015;
      const s = amp * Math.sin((2 * Math.PI * 440 * i) / sr);
      L[i] = s; R[i] = s;
    }
    return [L, R];
  };
  const rmsRange = (buf, a, b) => {
    let s = 0;
    for (let i = a; i < b; i++) s += buf[i] * buf[i];
    return Math.sqrt(s / (b - a));
  };
  // Upward compression lifts quiet sustain while leaving loud peaks intact
  const up = new GlueCompressorKernel(sr);
  up.setParams({ bypass: false, mode: "upward", thresholdDb: -20, ratio: 4, rangeDb: 12, attackMs: 5, releaseMs: 40, kneeDb: 2, scHpfHz: 0, makeupDb: 0, mix: 1 });
  up.snapBypass();
  const chUp = makeSig();
  for (let off = 0; off < n; off += 128) up.process([chUp[0].subarray(off, off + 128), chUp[1].subarray(off, off + 128)], Math.min(128, n - off));
  const dry = makeSig();
  const quietLiftDb = 20 * Math.log10(rmsRange(chUp[0], Math.round(sr * 0.3), Math.round(sr * 0.45)) / rmsRange(dry[0], Math.round(sr * 0.3), Math.round(sr * 0.45)));
  assert.ok(quietLiftDb > 3.0, "upward comp should lift quiet sustain > 3 dB, got " + quietLiftDb.toFixed(2) + " dB");

  // Parallel downward compression (mix=0.5) preserves more transient peak than 100% wet
  const runPar = (mix) => {
    const k = new GlueCompressorKernel(sr);
    k.setParams({ bypass: false, mode: "glue", thresholdDb: -24, ratio: 8, attackMs: 1, releaseMs: 50, kneeDb: 0, scHpfHz: 0, makeupDb: 0, mix });
    k.snapBypass();
    const ch = makeSig();
    for (let off = 0; off < n; off += 128) k.process([ch[0].subarray(off, off + 128), ch[1].subarray(off, off + 128)], Math.min(128, n - off));
    return rmsRange(ch[0], Math.round(sr * 0.105), Math.round(sr * 0.118));
  };
  assert.ok(runPar(0.5) > runPar(1.0) * 1.3, "parallel mix=0.5 should preserve transient punch over 100% wet");
});

test("Rule 3.5: Soft knee gain-slope continuity across threshold (v13-dsp)", () => {
  const sr = 48000;
  const measureOutDb = (inDb, kneeDb) => {
    const k = new GlueCompressorKernel(sr);
    k.setParams({ bypass: false, mode: "glue", thresholdDb: -18, ratio: 4, attackMs: 1, releaseMs: 20, kneeDb, scHpfHz: 0, makeupDb: 0, mix: 1, detector: "rms" });
    k.snapBypass();
    const amp = Math.pow(10, inDb / 20) * Math.SQRT2;
    const n = Math.round(sr * 0.25);
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / sr); R[i] = L[i]; }
    for (let off = 0; off < n; off += 128) k.process([L.subarray(off, off + 128), R.subarray(off, off + 128)], Math.min(128, n - off));
    let s = 0;
    for (let i = n / 2; i < n; i++) s += L[i] * L[i];
    return 10 * Math.log10(s / (n / 2) + 1e-20);
  };
  // Sweep across threshold (-18 dB) with 12 dB soft knee in 1 dB steps; slope must change smoothly (no jump > 0.25 dB/dB per step)
  const pts = [];
  for (let d = -26; d <= -10; d += 1) pts.push(measureOutDb(d, 12));
  const slopes = [];
  for (let i = 1; i < pts.length; i++) slopes.push(pts[i] - pts[i - 1]);
  let maxSlopeJump = 0;
  for (let i = 1; i < slopes.length; i++) maxSlopeJump = Math.max(maxSlopeJump, Math.abs(slopes[i] - slopes[i - 1]));
  assert.ok(maxSlopeJump < 0.25, "soft knee slope must transition smoothly across threshold, max jump=" + maxSlopeJump.toFixed(3));
  // Output must be monotonically non-decreasing
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i] >= pts[i - 1] - 0.05, "transfer curve must be monotonic");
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
  const x = sineWave(4500, sr, n, 0.95);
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
      if (Math.abs(f - 4500) < 300 || Math.abs(f - 13500) < 300 || Math.abs(f - 22500) < 300) continue;
      s += power[k];
    }
    return 10 * Math.log10(Math.max(1e-20, s));
  };

  const d = aliasDb(y1) - aliasDb(y4);
  assert.ok(d >= 6, `expected >= 6 dB alias improvement at 4x, got ${d.toFixed(2)} dB`);
});

test("Rule 4.3: ADAA1 vs ADAA2 vs trivial saturator amplitude crossover sweep (-60 to 0 dBFS)", () => {
  const report = measureSaturationCrossoverSweep({
    sampleRate: 48000,
    freqHz: 4500,
    drive: 4,
    levelsDb: [-60, -48, -36, -24, -12, -6, 0],
    length: 4096,
  });
  assert.equal(report.sweep.length, 7, "expected 7 amplitude sweep points from -60 to 0 dBFS");
  for (const row of report.sweep) {
    assert.ok(Number.isFinite(row.trivialAsrDb), `trivial ASR finite at ${row.levelDb} dBFS`);
    assert.ok(Number.isFinite(row.adaa1AsrDb), `ADAA1 ASR finite at ${row.levelDb} dBFS`);
    assert.ok(Number.isFinite(row.adaa2AsrDb), `ADAA2 ASR finite at ${row.levelDb} dBFS`);
    assert.ok(["trivial", "adaa1", "adaa2"].includes(row.winner), `valid winner at ${row.levelDb} dBFS`);
  }
  // At 0 dBFS high drive, ADAA2 and ADAA1 both strongly beat trivial tanh on aliasing
  const highRow = report.sweep[report.sweep.length - 1];
  assert.ok(highRow.adaa2AsrDb <= highRow.trivialAsrDb - 15,
    `expected ADAA2 >= 15 dB lower alias-to-signal than trivial at 0 dBFS (adaa2=${highRow.adaa2AsrDb.toFixed(1)}, trivial=${highRow.trivialAsrDb.toFixed(1)})`);
  assert.ok(highRow.adaa1AsrDb <= highRow.trivialAsrDb - 10,
    `expected ADAA1 >= 10 dB lower alias-to-signal than trivial at 0 dBFS`);
  // Crossover summary must be documented
  assert.ok(typeof report.crossoverSummary === "string" && report.crossoverSummary.length > 10,
    "crossover point must be documented");
  assert.ok(Number.isFinite(report.adaaCrossoverDb) || report.adaaCrossoverDb === null);
});
