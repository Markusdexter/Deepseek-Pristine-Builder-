import test from "node:test";
import assert from "node:assert/strict";
import { measureMasterState, runClosedLoopMaster } from "../src/analysis/closed-loop-master.js";
import { Biquad } from "../src/dsp/kernels.js";

function makeDarkPinkMix(sr = 48000, durSec = 1.6) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n), R = new Float32Array(n);
  let s = 987654321 >>> 0;
  const rand = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; };
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  // Low-pass pink noise at ~6 kHz so it is genuinely dark (not empty)
  const lp1L = new Biquad(sr); lp1L.set("lowpass", 5500, 0.707);
  const lp2L = new Biquad(sr); lp2L.set("lowpass", 5500, 0.707);
  const lp1R = new Biquad(sr); lp1R.set("lowpass", 5500, 0.707);
  const lp2R = new Biquad(sr); lp2R.set("lowpass", 5500, 0.707);
  for (let i = 0; i < n; i++) {
    const w = rand();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.18;
    b6 = w * 0.115926;
    L[i] = lp2L.process(lp1L.process(pink));
    R[i] = lp2R.process(lp1R.process(pink));
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, duration: durSec, getChannelData: (c) => (c === 0 ? L : R) };
}

function makeEmptyAirMix(sr = 48000, durSec = 1.6) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = 0.25 * Math.sin(2 * Math.PI * 220 * i / sr) + 0.18 * Math.sin(2 * Math.PI * 660 * i / sr);
    L[i] = s; R[i] = s;
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, duration: durSec, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V30-M0: genuinely dark mix (LP pink noise @ ~6 kHz) keeps Air band active and gets a bounded air boost", () => {
  const dark = makeDarkPinkMix();
  const m = measureMasterState(dark);
  assert.equal(m.bandActive[4], true, `Dark LP pink mix should have active Air band (offset=${m.bandOffsetsDb[4].toFixed(2)} dB)`);

  const res = runClosedLoopMaster(dark, { target: "spotify", maxIterations: 6 });
  assert.ok(res.chainParams.eqGainsDb[4] > 0.5 && res.chainParams.eqGainsDb[4] <= 4.5,
    `Expected bounded positive Air EQ boost on dark mix, got ${res.chainParams.eqGainsDb[4]} dB`);
});

test("V30-M0: truly empty ultrasonic band (pure low/mid sines) is marked inactive and ignored", () => {
  const emptyAir = makeEmptyAirMix();
  const m = measureMasterState(emptyAir);
  assert.equal(m.bandActive[4], false, "Truly empty 10 kHz band should be inactive");
  const res = runClosedLoopMaster(emptyAir, { target: "spotify", maxIterations: 6 });
  assert.equal(res.chainParams.eqGainsDb[4], 0, "Empty 10 kHz band should not receive EQ boost");
});
