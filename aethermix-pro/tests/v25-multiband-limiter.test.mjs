import test from "node:test";
import assert from "node:assert/strict";
import { MultibandLimiterKernel, MBLIMITER_DEFAULTS } from "../src/dsp/multiband-limiter-v25.js";
import { createKernel, defaultsFor } from "../src/dsp/processors.js";
import { computeTruePeak4x } from "../src/metering.js";

test("V25-1: mblimiter is registered in processors.js with exact lookahead latency reporting", () => {
  const proc = createKernel("mblimiter", 48000);
  const defs = defaultsFor("mblimiter");
  assert.equal(defs.ceilingDb, MBLIMITER_DEFAULTS.ceilingDb);
  assert.equal(proc.getLatencySamples({ ...defs, bypass: false, lookaheadMs: 2.5 }), Math.round(48000 * 0.0025));
});

test("V25-1: 4-band LR4 multiband limiter enforces strict 4x true-peak ceiling on hot transients", () => {
  const sr = 48000;
  const n = 4800;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Hot multi-frequency mix (sub + mid + sharp HF transient)
    const sig = 0.85 * Math.sin(2 * Math.PI * 60 * i / sr)
      + 0.75 * Math.sin(2 * Math.PI * 1000 * i / sr)
      + 0.65 * Math.sin(2 * Math.PI * 8000 * i / sr);
    L[i] = sig;
    R[i] = sig * 0.95;
  }

  const lim = new MultibandLimiterKernel(sr);
  const params = { ...MBLIMITER_DEFAULTS, bypass: false, ceilingDb: -1.0, lookaheadMs: 2.0, bandLink: 0.25 };
  for (let off = 0; off < n; off += 128) {
    const end = Math.min(n, off + 128);
    lim.processBlock([L.subarray(off, end), R.subarray(off, end)], end - off, params);
  }

  const tpL = computeTruePeak4x(L);
  const tpR = computeTruePeak4x(R);
  assert.ok(tpL.dbTP <= -0.85, `Expected L true peak <= -0.85 dBTP, got ${tpL.dbTP}`);
  assert.ok(tpR.dbTP <= -0.85, `Expected R true peak <= -0.85 dBTP, got ${tpR.dbTP}`);
  const m = lim.getMeter();
  assert.equal(m.bandGrDb.length, 4);
  assert.ok(m.grDb > 1.0, `Expected multiband GR > 1 dB, got ${m.grDb}`);
});

test("V25-1: bandLink=0 isolates bass limiting from high-frequency band vs bandLink=1", () => {
  const sr = 48000;
  const n = 4800;
  const makeMix = () => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Very hot 60 Hz sub + quiet 9 kHz chime
      a[i] = 1.4 * Math.sin(2 * Math.PI * 60 * i / sr) + 0.08 * Math.sin(2 * Math.PI * 9000 * i / sr);
    }
    return [a, Float32Array.from(a)];
  };

  const run = (bandLink) => {
    const [L, R] = makeMix();
    const lim = new MultibandLimiterKernel(sr);
    const params = { ...MBLIMITER_DEFAULTS, bypass: false, ceilingDb: -1.0, threshLowDb: -6, threshHighDb: -1, bandLink };
    for (let off = 0; off < n; off += 128) {
      const end = Math.min(n, off + 128);
      lim.processBlock([L.subarray(off, end), R.subarray(off, end)], end - off, params);
    }
    return lim.getMeter();
  };

  const unlinked = run(0);
  const linked = run(1);
  // With bandLink=0, high band (index 3) experiences much less GR than low band (index 0)
  assert.ok(unlinked.bandGrDb[0] > unlinked.bandGrDb[3] + 1.5,
    `Unlinked low GR (${unlinked.bandGrDb[0]}) should exceed high GR (${unlinked.bandGrDb[3]})`);
  // With bandLink=1, high band GR tracks low band GR closely
  assert.ok(linked.bandGrDb[3] > unlinked.bandGrDb[3] + 1.0);
});
