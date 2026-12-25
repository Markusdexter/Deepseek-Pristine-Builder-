/** v1.3 interactive / dynamic EQ — pure DSP unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rbjCoefficients,
  butterworthQs,
  bandSections,
  bandResponseDb,
  eqResponseDb,
  dynamicGainComputer,
  normalizeBand,
  EqDspCore,
  timeConstantCoeff
} from "../src/eq-dsp.js";

const SR = 48000;

/** Independent reference implementation of the RBJ peaking filter response. */
function refPeakingDb(f, f0, q, gainDb, sr) {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = 1 + alpha * A, b1 = -2 * Math.cos(w0), b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A, a1 = -2 * Math.cos(w0), a2 = 1 - alpha / A;
  const w = (2 * Math.PI * f) / sr;
  const num = { re: b0 + b1 * Math.cos(w) + b2 * Math.cos(2 * w), im: -(b1 * Math.sin(w) + b2 * Math.sin(2 * w)) };
  const den = { re: a0 + a1 * Math.cos(w) + a2 * Math.cos(2 * w), im: -(a1 * Math.sin(w) + a2 * Math.sin(2 * w)) };
  return 10 * Math.log10((num.re ** 2 + num.im ** 2) / (den.re ** 2 + den.im ** 2));
}

function logFreqs(n = 200) {
  return Array.from({ length: n }, (_, i) => 20 * Math.pow(1000, i / (n - 1)));
}

/** Measure steady-state gain (dB) of the core for a sine at frequency f. */
function measureCoreGainDb(core, f, seconds = 0.5) {
  const n = Math.round(SR * seconds);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.25 * Math.sin((2 * Math.PI * f * i) / SR);
  const outL = new Float32Array(n), outR = new Float32Array(n);
  core.process([x, x], [outL, outR], n);
  let pin = 0, pout = 0;
  for (let i = Math.floor(n / 2); i < n; i++) { pin += x[i] * x[i]; pout += outL[i] * outL[i]; }
  return 10 * Math.log10(pout / pin);
}

test("RBJ bell response matches independent cookbook formula within 0.1 dB", () => {
  const band = normalizeBand({ type: "peaking", frequency: 1000, gain: 6, Q: 1.4 });
  for (const f of logFreqs()) {
    const a = bandResponseDb(band, f, SR);
    const b = refPeakingDb(f, 1000, 1.4, 6, SR);
    assert.ok(Math.abs(a - b) < 0.1, "f=" + f + " " + a + " vs " + b);
  }
  assert.ok(Math.abs(bandResponseDb(band, 1000, SR) - 6) < 0.01);
});

test("summed EQ response equals cascade of analytic bands within 0.1 dB", () => {
  const bands = [
    { type: "highpass", frequency: 30, Q: 0.707, slope: 24 },
    { type: "lowshelf", frequency: 90, gain: 3, Q: 0.707 },
    { type: "peaking", frequency: 320, gain: -4.5, Q: 1.2 },
    { type: "peaking", frequency: 2500, gain: 5, Q: 3 },
    { type: "notch", frequency: 6000, Q: 8 },
    { type: "highshelf", frequency: 10500, gain: 2.5, Q: 0.707 },
    { type: "lowpass", frequency: 18000, Q: 0.707, slope: 48 }
  ].map((b, i) => normalizeBand(b, i));
  const state = { bypass: false, bands };
  for (const f of logFreqs(300)) {
    let sum = 0;
    for (const b of bands) sum += bandResponseDb(b, f, SR);
    assert.ok(Math.abs(eqResponseDb(state, f, SR) - sum) < 0.1);
  }
  // Bypassed band contributes nothing; bypassed EQ is flat.
  bands[2].enabled = false;
  assert.equal(bandResponseDb(bands[2], 320, SR), 0);
  assert.equal(eqResponseDb({ bypass: true, bands }, 1000, SR), 0);
});

test("processed audio matches the analytic summed response within 0.1 dB", () => {
  const bands = [
    { type: "lowshelf", frequency: 120, gain: 4, Q: 0.8 },
    { type: "peaking", frequency: 800, gain: -6, Q: 2 },
    { type: "highshelf", frequency: 6000, gain: 3, Q: 0.707 },
    { type: "highpass", frequency: 40, Q: 0.707, slope: 12 }
  ].map((b, i) => normalizeBand(b, i));
  const state = { bypass: false, bands };
  for (const f of [30, 60, 120, 300, 800, 1500, 4000, 6000, 12000]) {
    const core = new EqDspCore(SR, 2);
    core.setConfig(state);
    const measured = measureCoreGainDb(core, f, 1.0);
    const analytic = eqResponseDb(state, f, SR);
    assert.ok(Math.abs(measured - analytic) < 0.1, "f=" + f + " measured " + measured.toFixed(3) + " analytic " + analytic.toFixed(3));
  }
});

test("cut slopes 12/24/48 dB/oct follow Butterworth asymptotes", () => {
  assert.equal(butterworthQs(2).length, 1);
  assert.ok(Math.abs(butterworthQs(4)[0] - 0.5411961) < 1e-5);
  assert.ok(Math.abs(butterworthQs(8)[3] - 2.5629154) < 1e-5);
  for (const [slope, order] of [[12, 2], [24, 4], [48, 8]]) {
    const lp = normalizeBand({ type: "lowpass", frequency: 1000, Q: 0.707, slope });
    assert.equal(bandSections(lp, SR).length, order / 2);
    assert.ok(Math.abs(bandResponseDb(lp, 1000, SR) + 3.0103) < 0.05, "cutoff -3 dB");
    // One octave above cutoff the slope approaches 6 dB/oct per order (allow transition curvature).
    const a = bandResponseDb(lp, 2000, SR);
    const b = bandResponseDb(lp, 4000, SR);
    const measuredSlope = a - b;
    assert.ok(Math.abs(measuredSlope - 6 * order) < 1.5, slope + " slope measured " + measuredSlope.toFixed(2));
    const hp = normalizeBand({ type: "highpass", frequency: 1000, Q: 0.707, slope });
    const c = bandResponseDb(hp, 500, SR);
    const d = bandResponseDb(hp, 250, SR);
    assert.ok(Math.abs((c - d) - 6 * order) < 1.5, "HP " + slope);
  }
});

test("notch and band-pass shapes", () => {
  const notch = normalizeBand({ type: "notch", frequency: 1000, Q: 5 });
  assert.ok(bandResponseDb(notch, 1000, SR) < -60);
  assert.ok(Math.abs(bandResponseDb(notch, 100, SR)) < 0.1);
  const bp = normalizeBand({ type: "bandpass", frequency: 1000, Q: 2 });
  assert.ok(Math.abs(bandResponseDb(bp, 1000, SR)) < 0.01);
  assert.ok(bandResponseDb(bp, 50, SR) < -20);
});

test("shelves reach their gain in the shelf region", () => {
  const ls = normalizeBand({ type: "lowshelf", frequency: 200, gain: 8, Q: 0.707 });
  assert.ok(Math.abs(bandResponseDb(ls, 10, SR) - 8) < 0.1);
  assert.ok(Math.abs(bandResponseDb(ls, 200, SR) - 4) < 0.1);
  const hs = normalizeBand({ type: "highshelf", frequency: 5000, gain: -6, Q: 0.707 });
  assert.ok(Math.abs(bandResponseDb(hs, 23000, SR) + 6) < 0.15);
});

test("dynamic gain computer: below threshold 0, ratio law, range limits, both directions", () => {
  assert.equal(Math.abs(dynamicGainComputer(-40, -30, 4, -12, 0)), 0);
  assert.equal(Math.abs(dynamicGainComputer(-30, -30, 4, -12, 0)), 0);
  // 12 dB over threshold at 4:1 -> 9 dB of movement
  assert.ok(Math.abs(dynamicGainComputer(-18, -30, 4, -12, 0) + 9) < 1e-9);
  assert.ok(Math.abs(dynamicGainComputer(-18, -30, 4, 12, 0) - 9) < 1e-9);
  // Limited by range
  assert.equal(dynamicGainComputer(0, -30, 10, -6, 0), -6);
  assert.equal(dynamicGainComputer(0, -30, 10, 6, 0), 6);
  // Ratio 1:1 does nothing
  assert.equal(dynamicGainComputer(0, -30, 1, -6), 0);
  // Soft knee is continuous and monotonic
  let prev = 0;
  for (let l = -40; l <= 0; l += 0.5) {
    const v = dynamicGainComputer(l, -30, 3, -20);
    assert.ok(v <= prev + 1e-12);
    prev = v;
  }
  assert.ok(Math.abs(dynamicGainComputer(-33, -30, 3, -20) - dynamicGainComputer(-33, -30, 3, -20)) < 1e-12);
  assert.ok(dynamicGainComputer(-32, -30, 3, -20) < 0, "knee starts below threshold");
});

test("dynamic EQ reduces a loud bell band and leaves quiet signals alone", () => {
  const mk = (range) => ({
    bypass: false,
    bands: [normalizeBand({ type: "peaking", frequency: 1000, gain: 0, Q: 1.5, dyn: { enabled: true, threshold: -30, ratio: 4, attack: 5, release: 100, range } })]
  });
  const run = (amp, range) => {
    const core = new EqDspCore(SR, 2);
    core.setConfig(mk(range));
    const n = SR;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * 1000 * i) / SR);
    const oL = new Float32Array(n), oR = new Float32Array(n);
    core.process([x, x], [oL, oR], n);
    let pin = 0, pout = 0;
    for (let i = n / 2; i < n; i++) { pin += x[i] * x[i]; pout += oL[i] * oL[i]; }
    return { gainDb: 10 * Math.log10(pout / pin), delta: core.getDynamicDeltas()[0] };
  };
  const loudDown = run(0.5, -9);     // about -9 dBFS RMS -> well above -30
  assert.ok(loudDown.delta < -3, "downward delta " + loudDown.delta);
  assert.ok(loudDown.delta >= -9.001, "limited by range");
  assert.ok(Math.abs(loudDown.gainDb - loudDown.delta) < 0.3, "audio follows delta");
  const loudUp = run(0.5, 6);
  assert.ok(loudUp.delta > 2 && loudUp.delta <= 6.001, "upward delta " + loudUp.delta);
  const quiet = run(0.001, -9);      // -60 dBFS, below threshold
  assert.ok(Math.abs(quiet.delta) < 0.05, "quiet delta " + quiet.delta);
  // Out-of-band loud tone should not trigger the detector much
  const core = new EqDspCore(SR, 2);
  core.setConfig(mk(-9));
  const n = SR;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 60 * i) / SR);
  core.process([x, x], [new Float32Array(n), new Float32Array(n)], n);
  assert.ok(core.getDynamicDeltas()[0] > -1.5, "out of band delta " + core.getDynamicDeltas()[0]);
});

test("solo auditions the band as a band-pass; bypass passes through", () => {
  const bands = [
    normalizeBand({ type: "peaking", frequency: 200, gain: 6, Q: 1 }),
    normalizeBand({ type: "peaking", frequency: 3000, gain: -6, Q: 1, solo: true })
  ];
  const core = new EqDspCore(SR, 2);
  core.setConfig({ bypass: false, bands });
  const atSolo = measureCoreGainDb(core, 3000, 1);
  const core2 = new EqDspCore(SR, 2);
  core2.setConfig({ bypass: false, bands });
  const far = measureCoreGainDb(core2, 150, 1);
  assert.ok(Math.abs(atSolo) < 0.3, "solo centre " + atSolo);
  assert.ok(far < -15, "solo rejects far frequencies " + far);

  const byp = new EqDspCore(SR, 2);
  byp.setConfig({ bypass: true, bands: [normalizeBand({ type: "peaking", frequency: 1000, gain: 12 })] });
  assert.ok(Math.abs(measureCoreGainDb(byp, 1000)) < 1e-6);
});

test("band normalisation keeps v1.x sessions compatible and clamps values", () => {
  const old = normalizeBand({ name: "Low Mid", type: "peaking", frequency: 320, gain: 2, Q: 1.2, enabled: true }, 2);
  assert.equal(old.slope, 12);
  assert.equal(old.solo, false);
  assert.equal(old.dyn.enabled, false);
  assert.equal(old.gain, 2);
  const weird = normalizeBand({ type: "bogus", frequency: 1e9, Q: -3, slope: 36, dyn: { ratio: 100, range: -99 } });
  assert.equal(weird.type, "peaking");
  assert.equal(weird.frequency, 22000);
  assert.equal(weird.slope, 12);
  assert.equal(weird.dyn.ratio, 20);
  assert.equal(weird.dyn.range, -30);
  const c = timeConstantCoeff(10, SR);
  assert.ok(c > 0.99 && c < 1);
});

test("denormal safety: decaying tail stays finite and silent", () => {
  const core = new EqDspCore(SR, 2);
  core.setConfig({ bypass: false, bands: [normalizeBand({ type: "lowpass", frequency: 30, slope: 48, Q: 0.707 })] });
  const n = SR * 2;
  const x = new Float32Array(n);
  x[0] = 1;
  const oL = new Float32Array(n), oR = new Float32Array(n);
  core.process([x, x], [oL, oR], n);
  for (let i = 0; i < n; i++) assert.ok(Number.isFinite(oL[i]));
  assert.ok(Math.abs(oL[n - 1]) < 1e-15, "tail " + oL[n - 1]);
  void rbjCoefficients;
});
