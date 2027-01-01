/**
 * v1.3 DSP kernel unit tests (DOM-free).
 *  - Clipper transfer curve: ceiling, knee continuity and slope continuity, hard mode
 *  - Oversampler latency and transparency
 *  - Envelope follower time constants
 *  - De-esser gain reduction on a sibilant test signal vs a low tone
 *  - Transient shaper, exciter, tape, mid/side and glue/upward behaviour
 *  - Silence: no NaNs, no denormals, exact zeros
 *  - Parameter validation and state round-trip
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  EnvelopeFollower,
  OnePoleSmoother,
  Oversampler,
  clipTransfer,
  tapeCurve,
  tubeCurve
} from "../src/dsp/kernels.js";
import {
  ClipperKernel,
  DeEsserKernel,
  GlueCompressorKernel,
  DSP_INSERT_TYPES,
  createKernel,
  defaultsFor
} from "../src/dsp/processors.js";

const SR = 48000;

function runKernel(k, L, R) {
  const n = L.length;
  for (let off = 0; off < n; off += 128) {
    const end = Math.min(n, off + 128);
    const chans = R ? [L.subarray(off, end), R.subarray(off, end)] : [L.subarray(off, end)];
    k.process(chans, end - off);
  }
}

function rms(x, from = 0, to = x.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

function peak(x, from = 0, to = x.length) {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

function sine(freq, seconds, amp = 1, sr = SR) {
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return x;
}

function isDenormal(x) {
  return x !== 0 && Math.abs(x) < 1.1754943508222875e-38;
}

/* ---------------- Clipper ---------------- */

test("clipper transfer: never exceeds the ceiling and is unity below the knee", () => {
  const c = Math.pow(10, -1 / 20);
  for (const knee of [0, 0.25, 0.5, 1]) {
    for (const hard of [false, true]) {
      for (let x = -3; x <= 3; x += 0.001) {
        const y = clipTransfer(x, c, knee, hard);
        assert.ok(Math.abs(y) <= c + 1e-12, "ceiling exceeded");
        assert.equal(Math.sign(y) === Math.sign(x) || y === 0, true, "polarity preserved");
      }
      const t = hard ? c : c * (1 - knee);
      assert.ok(Math.abs(clipTransfer(t * 0.5, c, knee, hard) - t * 0.5) < 1e-12);
    }
  }
});

test("clipper transfer: continuous everywhere, soft knee also slope-continuous", () => {
  const c = 0.8;
  const knee = 0.5;
  const eps = 1e-7;
  for (const hard of [false, true]) {
    let prev = clipTransfer(-3, c, knee, hard);
    for (let x = -3 + 1e-4; x <= 3; x += 1e-4) {
      const y = clipTransfer(x, c, knee, hard);
      assert.ok(Math.abs(y - prev) < 2e-4, "jump discontinuity at " + x);
      assert.ok(y >= prev - 1e-12, "curve must be monotonic");
      prev = y;
    }
  }
  // Slope continuity of the soft knee at knee start t and at the ceiling junction c + w.
  const w = c * knee;
  const t = c - w;
  const slope = (f, x) => (f(x + eps) - f(x - eps)) / (2 * eps);
  const soft = (x) => clipTransfer(x, c, knee, false);
  assert.ok(Math.abs(slope(soft, t) - 1) < 1e-3, "slope at knee start");
  assert.ok(Math.abs(slope(soft, t - 1e-5) - slope(soft, t + 1e-5)) < 1e-3);
  assert.ok(Math.abs(slope(soft, c + w - 1e-5) - slope(soft, c + w + 1e-5)) < 1e-3, "slope at ceiling junction");
  // Hard clip is continuous but has a slope break at the ceiling.
  const hard = (x) => clipTransfer(x, c, 0, true);
  assert.ok(Math.abs(hard(c - 1e-9) - hard(c + 1e-9)) < 1e-6);
  assert.ok(Math.abs(slope(hard, c - 1e-5) - slope(hard, c + 1e-5)) > 0.9);
});

test("clipper kernel: output stays at or below ceiling (+ overshoot tolerance) for hot input", () => {
  for (const oversample of [1, 2, 4]) {
    const k = new ClipperKernel(SR);
    k.setParams({ driveDb: 12, ceilingDb: -1, knee: 0.3, oversample, mode: "soft" });
    const L = sine(997, 0.5, 0.9);
    const R = sine(997, 0.5, 0.9);
    runKernel(k, L, R);
    const c = Math.pow(10, -1 / 20);
    const p = peak(L, SR / 4);
    assert.ok(p <= c * 1.03, "oversample " + oversample + " peak " + p);
    assert.ok(p > c * 0.8, "should be driven into clipping");
    assert.ok(k.meter.grDb < 0);
  }
});

test("clipper kernel: latency reported matches oversampling and dry mix is aligned", () => {
  const k = new ClipperKernel(SR);
  assert.equal(k.latencySamples, 15);
  k.setParams({ oversample: 1 });
  assert.equal(k.latencySamples, 0);
  // With mix = 0 the output equals the (latency compensated) input.
  k.setParams({ oversample: 4, mix: 0, driveDb: 10 });
  const L = sine(500, 0.5, 0.5);
  const ref = Float32Array.from(L);
  runKernel(k, L, null);
  const lat = k.latencySamples;
  let err = 0;
  for (let i = 16000; i < L.length; i++) err = Math.max(err, Math.abs(L[i] - ref[i - lat]));
  assert.ok(err < 1e-4, "dry alignment error " + err);
});

test("oversampler: round trip is transparent in the pass band with the reported delay", () => {
  for (const f of [2, 4]) {
    const os = new Oversampler(f, 16);
    const n = 8192;
    const inp = sine(3000, n / SR, 0.7);
    const up = new Float32Array(n * f);
    const down = new Float32Array(n);
    for (let off = 0; off < n; off += 128) {
      os.upsample(inp.subarray(off, off + 128), 128, up.subarray(off * f, (off + 128) * f));
      os.downsample(up.subarray(off * f, (off + 128) * f), 128, down.subarray(off, off + 128));
    }
    let err = 0;
    for (let i = 1000; i < n; i++) err = Math.max(err, Math.abs(down[i] - inp[i - os.latencySamples]));
    assert.ok(err < 0.01, "factor " + f + " error " + err);
  }
});

/* ---------------- Envelopes ---------------- */

test("envelope follower: attack reaches 1 - 1/e after one attack time", () => {
  const attackMs = 10;
  const env = new EnvelopeFollower(SR, attackMs, 200);
  const steps = Math.round((attackMs / 1000) * SR);
  let v = 0;
  for (let i = 0; i < steps; i++) v = env.process(1);
  assert.ok(Math.abs(v - (1 - Math.exp(-1))) < 0.01, "attack value " + v);
});

test("envelope follower: release decays to 1/e after one release time", () => {
  const releaseMs = 100;
  const env = new EnvelopeFollower(SR, 0.01, releaseMs);
  for (let i = 0; i < SR / 10; i++) env.process(1);
  const start = env.env;
  const steps = Math.round((releaseMs / 1000) * SR);
  let v = start;
  for (let i = 0; i < steps; i++) v = env.process(0);
  assert.ok(Math.abs(v / start - Math.exp(-1)) < 0.01, "release ratio " + v / start);
});

test("one-pole smoother converges to its target without overshoot", () => {
  const s = new OnePoleSmoother(SR, 5, 0);
  s.setTarget(1);
  let prev = 0;
  for (let i = 0; i < SR; i++) {
    const v = s.next();
    assert.ok(v >= prev - 1e-12 && v <= 1 + 1e-12);
    prev = v;
  }
  assert.ok(Math.abs(prev - 1) < 1e-4);
});

/* ---------------- De-esser ---------------- */

function sibilantSignal(seconds) {
  // Voiced low tone plus periodic "ess" bursts of band-limited noise around 7 kHz.
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x3fffffff - 1;
  };
  let bp1 = 0, bp2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const burst = (t % 0.5) > 0.25 ? 1 : 0;
    const noise = rand();
    // crude resonator near 7 kHz
    const w = 2 * Math.PI * 7000 / SR;
    const y = noise + 1.9 * Math.cos(w) * 0.97 * bp1 - 0.94 * bp2;
    bp2 = bp1; bp1 = y;
    x[i] = 0.25 * Math.sin(2 * Math.PI * 220 * t) + burst * 0.35 * y * 0.1;
  }
  return x;
}

test("de-esser: reduces sibilant bursts and reports gain reduction", () => {
  const k = createKernel("deesser", SR);
  k.setParams({ frequency: 7000, thresholdDb: -36, ratio: 6, rangeDb: 18 });
  const L = sibilantSignal(2);
  const before = Float32Array.from(L);
  runKernel(k, L, Float32Array.from(L));
  // Measure high-frequency energy in burst regions via crude difference (HF emphasis).
  const hf = (x) => {
    let s = 0;
    for (let i = SR + 1; i < x.length; i++) {
      const t = i / SR;
      if ((t % 0.5) > 0.3 && (t % 0.5) < 0.48) {
        const d = x[i] - x[i - 1];
        s += d * d;
      }
    }
    return Math.sqrt(s);
  };
  const ratio = hf(L) / hf(before);
  assert.ok(ratio < 0.8, "sibilance ratio " + ratio);
  assert.ok(k.meter.grDb < -1, "gr " + k.meter.grDb);
});

test("de-esser: low-frequency tone below the detector band is essentially untouched", () => {
  const k = createKernel("deesser", SR);
  k.setParams({ frequency: 7000, thresholdDb: -30 });
  const L = sine(220, 1, 0.5);
  const ref = Float32Array.from(L);
  runKernel(k, L, null);
  const ratio = rms(L, SR / 2) / rms(ref, SR / 2);
  assert.ok(Math.abs(ratio - 1) < 0.01, "low tone level ratio " + ratio);
  assert.ok(Math.abs(k.meter.grDb) < 1e-9);
});

test("de-esser: static gain computer respects threshold, ratio and range", () => {
  assert.equal(DeEsserKernel.gainReductionDb(-30, -20, 4, 12), 0);
  assert.ok(Math.abs(DeEsserKernel.gainReductionDb(-10, -20, 4, 12) - 7.5) < 1e-9);
  assert.equal(DeEsserKernel.gainReductionDb(0, -40, 10, 6), 6);
});

test("de-esser: listen mode outputs the detector band (HF content dominates)", () => {
  const k = createKernel("deesser", SR);
  k.setParams({ listen: true, frequency: 7000 });
  const L = sine(200, 0.5, 0.5);
  runKernel(k, L, null);
  assert.ok(rms(L, SR / 4) < 0.05, "low tone should be rejected by detector band");
});

/* ---------------- Transient shaper ---------------- */

function drumHits(seconds) {
  const n = Math.round(seconds * SR);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i / SR) % 0.25;
    x[i] = 0.8 * Math.exp(-t * 25) * Math.sin(2 * Math.PI * 180 * t);
  }
  return x;
}

test("transient shaper: positive attack boosts hit onsets relative to tails", () => {
  const measure = (attack) => {
    const k = createKernel("transient", SR);
    k.setParams({ attack });
    const L = drumHits(2);
    runKernel(k, L, null);
    let onset = 0, tail = 0;
    for (let i = SR; i < L.length; i++) {
      const t = (i / SR) % 0.25;
      if (t < 0.008) onset = Math.max(onset, Math.abs(L[i]));
      if (t > 0.08 && t < 0.15) tail = Math.max(tail, Math.abs(L[i]));
    }
    return onset / tail;
  };
  const neutral = measure(0);
  const boosted = measure(1);
  const softened = measure(-1);
  assert.ok(boosted > neutral * 1.15, "boosted " + boosted + " neutral " + neutral);
  assert.ok(softened < neutral * 0.95, "softened " + softened + " neutral " + neutral);
});

/* ---------------- Exciter / tape ---------------- */

test("harmonic exciter: adds high-frequency harmonic energy", () => {
  const k = createKernel("exciter", SR);
  k.setParams({ frequency: 2000, drive: 0.8, amount: 1 });
  const L = sine(3000, 1, 0.4);
  const before = rms(L, SR / 2);
  runKernel(k, L, null);
  // Harmonics at 6k, 9k ... increase the crest structure; check the signal changed and grew in HF.
  const hfEnergy = (x) => {
    let s = 0;
    for (let i = SR / 2 + 1; i < x.length; i++) { const d = x[i] - x[i - 1]; s += d * d; }
    return Math.sqrt(s);
  };
  const dry = sine(3000, 1, 0.4);
  assert.ok(hfEnergy(L) > hfEnergy(dry) * 1.02, "HF energy did not increase");
  assert.ok(rms(L, SR / 2) > before * 0.9);
  assert.ok(peak(L) < 1.5, "exciter peak " + peak(L));
});

test("saturation curves are odd/asymmetric as designed and bounded", () => {
  for (let x = -1; x <= 1; x += 0.05) {
    assert.ok(Math.abs(tapeCurve(x, 0.5) + tapeCurve(-x, 0.5)) < 1e-12, "tape curve symmetric");
  }
  assert.ok(Math.abs(tubeCurve(0.5, 0.6, 0.2) + tubeCurve(-0.5, 0.6, 0.2)) > 1e-3, "tube curve asymmetric");
  assert.ok(Math.abs(tapeCurve(1, 0.7)) <= 1 + 1e-9);
});

test("tape: hysteresis makes the output depend on signal history; wow changes timing", () => {
  const render = (hyst) => {
    const k = createKernel("tape", SR);
    k.setParams({ drive: 0.6, hysteresis: hyst, mode: "tape" });
    const L = sine(400, 0.5, 0.7);
    runKernel(k, L, null);
    return L;
  };
  const a = render(0);
  const b = render(1);
  let diff = 0;
  for (let i = SR / 4; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - b[i]));
  assert.ok(diff > 1e-3, "hysteresis had no effect");

  const k = createKernel("tape", SR);
  assert.equal(k.latencySamples, Math.round(SR * 0.004));
  k.setParams({ wow: 1, flutter: 0.5, drive: 0 });
  const L = sine(1000, 1, 0.3);
  runKernel(k, L, null);
  for (let i = 0; i < L.length; i++) assert.ok(Number.isFinite(L[i]));
});

/* ---------------- Mid/side ---------------- */

test("mid/side: default settings are transparent, width 0 collapses to mono", () => {
  const k = createKernel("midside", SR);
  const L = sine(500, 0.5, 0.4);
  const R = sine(700, 0.5, 0.3);
  const L0 = Float32Array.from(L), R0 = Float32Array.from(R);
  runKernel(k, L, R);
  // LR4 band sums are all-pass, so compare levels rather than sample values.
  assert.ok(Math.abs(rms(L, SR / 4) / rms(L0, SR / 4) - 1) < 0.01, "L level changed");
  assert.ok(Math.abs(rms(R, SR / 4) / rms(R0, SR / 4) - 1) < 0.01, "R level changed");

  const m = createKernel("midside", SR);
  m.setParams({ widthLow: 0, widthMid: 0, widthHigh: 0 });
  const L2 = sine(500, 0.5, 0.4);
  const R2 = sine(700, 0.5, 0.3);
  runKernel(m, L2, R2);
  let d = 0;
  for (let i = SR / 4; i < L2.length; i++) d = Math.max(d, Math.abs(L2[i] - R2[i]));
  assert.ok(d < 1e-4, "mono collapse difference " + d);
});

test("mid/side: mono-maker removes low side content but keeps high side content", () => {
  const sideEnergy = (freq, monoBelow) => {
    const k = createKernel("midside", SR);
    k.setParams({ monoBelowHz: monoBelow });
    const L = sine(freq, 1, 0.5);
    const R = sine(freq, 1, -0.5); // pure side
    runKernel(k, L, R);
    let s = 0;
    for (let i = SR / 2; i < L.length; i++) s += ((L[i] - R[i]) / 2) ** 2;
    return Math.sqrt(s / (L.length - SR / 2));
  };
  assert.ok(sideEnergy(60, 150) < 0.05, "low side not removed");
  assert.ok(sideEnergy(5000, 150) > 0.3, "high side removed");
});

/* ---------------- Glue / upward ---------------- */

test("glue compressor: reduces loud signal, side-chain HPF ignores deep bass", () => {
  const k = createKernel("glue", SR);
  k.setParams({ thresholdDb: -24, ratio: 4, scHpfHz: 20, attackMs: 5 });
  const L = sine(1000, 1, 0.5);
  runKernel(k, L, null);
  assert.ok(rms(L, SR / 2) < 0.5 / Math.SQRT2 * 0.8, "no compression");
  assert.ok(k.meter.grDb < -1);

  const bass = createKernel("glue", SR);
  bass.setParams({ thresholdDb: -24, ratio: 4, scHpfHz: 300, attackMs: 5 });
  const B = sine(40, 1, 0.5);
  runKernel(bass, B, null);
  const ref = createKernel("glue", SR);
  ref.setParams({ thresholdDb: -24, ratio: 4, scHpfHz: 20, attackMs: 5 });
  const B2 = sine(40, 1, 0.5);
  runKernel(ref, B2, null);
  assert.ok(rms(B, SR / 2) > rms(B2, SR / 2) * 1.2, "SC HPF did not reduce bass-triggered compression");
});

test("upward compressor: lifts quiet passages, leaves loud passages and silence alone", () => {
  const quiet = createKernel("glue", SR);
  quiet.setParams({ mode: "upward", thresholdDb: -20, ratio: 4, rangeDb: 12 });
  const Q = sine(500, 1.5, 0.02);
  runKernel(quiet, Q, null);
  assert.ok(rms(Q, SR) > 0.02 / Math.SQRT2 * 1.5, "quiet signal not lifted: " + rms(Q, SR));

  const loud = createKernel("glue", SR);
  loud.setParams({ mode: "upward", thresholdDb: -20, ratio: 4, rangeDb: 12 });
  const Lo = sine(500, 1.5, 0.5);
  runKernel(loud, Lo, null);
  assert.ok(Math.abs(rms(Lo, SR) - 0.5 / Math.SQRT2) < 0.02, "loud signal changed");

  const g = GlueCompressorKernel.computeGainDb(-120, -20, 4, 6, "upward", 12);
  assert.equal(g, 0);
});

test("glue compressor: parallel mix blends dry and compressed signals", () => {
  const wet = createKernel("glue", SR);
  wet.setParams({ thresholdDb: -30, ratio: 8, mix: 1 });
  const a = sine(800, 1, 0.6);
  runKernel(wet, a, null);
  const par = createKernel("glue", SR);
  par.setParams({ thresholdDb: -30, ratio: 8, mix: 0.5 });
  const b = sine(800, 1, 0.6);
  runKernel(par, b, null);
  const dry = rms(sine(800, 1, 0.6), SR / 2);
  const rw = rms(a, SR / 2), rp = rms(b, SR / 2);
  assert.ok(rw < rp && rp < dry, "parallel blend " + rw + " " + rp + " " + dry);
});

/* ---------------- Robustness ---------------- */

test("silence produces no NaNs, no denormals and exact zeros for every processor", () => {
  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, SR);
    // Excite first so recursive states are charged, then feed decaying and silent audio.
    const L = sine(300, 0.3, 0.5);
    const R = sine(310, 0.3, 0.5);
    runKernel(k, L, R);
    const n = SR * 2;
    const Z1 = new Float32Array(n);
    const Z2 = new Float32Array(n);
    for (let i = 0; i < 2000; i++) { Z1[i] = 0.3 * Math.exp(-i / 50); Z2[i] = Z1[i]; }
    runKernel(k, Z1, Z2);
    for (let i = 0; i < n; i++) {
      assert.ok(Number.isFinite(Z1[i]) && Number.isFinite(Z2[i]), type + " produced non-finite output");
      assert.ok(!isDenormal(Z1[i]) && !isDenormal(Z2[i]), type + " produced a denormal at " + i);
    }
    for (let i = n - 1000; i < n; i++) {
      assert.equal(Z1[i], 0, type + " did not settle to zero");
    }
    // Pure silence from a fresh instance
    const fresh = createKernel(type, SR);
    const S1 = new Float32Array(4096), S2 = new Float32Array(4096);
    runKernel(fresh, S1, S2);
    for (let i = 0; i < S1.length; i++) assert.equal(S1[i], 0, type + " silence not silent");
  }
});

test("non-finite input samples are sanitised", () => {
  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, SR);
    const L = sine(500, 0.1, 0.3);
    L[100] = NaN;
    L[200] = Infinity;
    runKernel(k, L, null);
    for (let i = 0; i < L.length; i++) assert.ok(Number.isFinite(L[i]), type + " leaked NaN");
  }
});

test("bypass passes audio through (latency aligned) for every processor", () => {
  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, SR);
    k.setParams({ driveDb: 12, drive: 1, thresholdDb: -50, attack: 1 });
    k.setBypass(true);
    const L = sine(440, 0.5, 0.4);
    const ref = Float32Array.from(L);
    runKernel(k, L, null);
    const lat = k.latencySamples;
    let err = 0;
    for (let i = SR / 4; i < L.length; i++) err = Math.max(err, Math.abs(L[i] - ref[i - lat]));
    assert.ok(err < 1e-4, type + " bypass error " + err);
  }
});

test("parameters are clamped and state round-trips through JSON", () => {
  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, SR);
    const defs = defaultsFor(type);
    k.setParams({ ...defs });
    const json = JSON.parse(JSON.stringify(k.getParams()));
    const k2 = createKernel(type, SR);
    k2.setParams(json);
    assert.deepEqual(k2.getParams(), json, type + " round trip");
    k.setParams({ mix: 7, driveDb: 100, thresholdDb: 50, frequency: -10, mode: "bogus", drive: "x" });
    const p = k.getParams();
    if ("mix" in p) assert.ok(p.mix <= 1);
    if ("driveDb" in p) assert.ok(p.driveDb <= 24);
    if ("thresholdDb" in p) assert.ok(p.thresholdDb <= 0);
    if ("frequency" in p) assert.ok(p.frequency > 0);
    if ("mode" in p) assert.ok(typeof p.mode === "string" && p.mode !== "bogus");
  }
});
