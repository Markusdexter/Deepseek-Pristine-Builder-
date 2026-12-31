/**
 * Pristine Spec Oracles — Tier 0: Signal Integrity (Rules 0.1 – 0.4)
 * Reference: docs/PRISTINE_SPEC.md §1 (Tier 0)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { encodeWavArrayBuffer } from "../../src/exporter.js";
import { stereoCorrelation } from "../../src/analysis.js";
import { Saturator } from "../../src/effects.js";
import { makeBuffer, sine } from "../helpers.mjs";
const sineWave = (freq, sr, n, amp = 1) => sine(freq, sr, n / sr, amp);

// Minimal mock AudioContext for inspecting Web Audio node graphs in Node
function createMockAudioContext(sampleRate = 48000) {
  const nodes = [];
  const makeParam = (v = 0) => ({
    value: v,
    setValueAtTime(val) { this.value = val; },
    setTargetAtTime(val) { this.value = val; }
  });
  const makeNode = (kind) => {
    const n = {
      kind,
      connections: [],
      connect(dest) { this.connections.push(dest); return dest; },
      disconnect() { this.connections = []; }
    };
    nodes.push(n);
    return n;
  };
  return {
    sampleRate,
    currentTime: 0,
    nodes,
    createGain() { const n = makeNode("gain"); n.gain = makeParam(1); return n; },
    createBiquadFilter() {
      const n = makeNode("biquad");
      n.type = "lowpass";
      n.frequency = makeParam(350);
      n.Q = makeParam(1);
      n.gain = makeParam(0);
      return n;
    },
    createWaveShaper() {
      const n = makeNode("waveshaper");
      n.curve = null;
      n.oversample = "none";
      return n;
    }
  };
}

test("Rule 0.1: 32-bit float headroom recovery (+12 dBFS -> -12 dB recovers bit-exact)", () => {
  const sr = 48000;
  const n = 2048;
  const gainUp = Math.pow(10, 12 / 20); // +12 dB (~3.981)
  const gainDown = Math.pow(10, -12 / 20);
  const src = sineWave(1000, sr, n, 1.0);
  const hot = new Float32Array(n);
  let maxHot = 0;
  for (let i = 0; i < n; i++) {
    hot[i] = src[i] * gainUp;
    if (Math.abs(hot[i]) > maxHot) maxHot = Math.abs(hot[i]);
  }
  assert.ok(maxHot > 3.9, `expected hot float buffer peak > 3.9, got ${maxHot}`);

  // Round-trip through 32-bit IEEE float WAV encoder without clamping to +-1.0
  const wav = encodeWavArrayBuffer(makeBuffer([hot], sr), 32, "none");
  const view = new DataView(wav);
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    const recovered = view.getFloat32(44 + i * 4, true) * gainDown;
    const err = Math.abs(recovered - src[i]);
    if (err > maxErr) maxErr = err;
  }
  assert.ok(maxErr < 1e-6, `32-bit float recovery error too high: ${maxErr}`);
});

test("Rule 0.2: DCBlocker(48000) blows up (pole radius trap) & DCBlocker(0.995) attenuates DC < -60 dB in 2 s", async () => {
  const { DCBlocker } = await import("../../src/pristine-dsp.js");
  const sr = 48000;

  // Trap oracle: passing sampleRate (48000) instead of pole radius R must produce Inf/NaN within 1 s
  const bad = new DCBlocker(sr);
  let blewUp = false;
  for (let i = 0; i < sr; i++) {
    const y = bad.processSample(Math.sin((2 * Math.PI * 1000 * i) / sr));
    if (!Number.isFinite(y)) { blewUp = true; break; }
  }
  assert.equal(blewUp, true, "DCBlocker(48000) must diverge to NaN/Inf within 1 s");

  // Valid oracle: R = 0.995 removes DC offset to < -60 dB within 2 s
  const good = new DCBlocker(0.995);
  const total = sr * 2;
  let tailSum = 0;
  const tailLen = 4096;
  for (let i = 0; i < total; i++) {
    const x = 0.5 + 0.1 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    const y = good.processSample(x);
    assert.ok(Number.isFinite(y), "DCBlocker(0.995) must remain finite");
    if (i >= total - tailLen) tailSum += y;
  }
  const dcResidual = Math.abs(tailSum / tailLen);
  const dcDb = 20 * Math.log10(Math.max(1e-12, dcResidual / 0.5));
  assert.ok(dcDb < -60, `expected DC attenuation < -60 dB after 2 s, got ${dcDb.toFixed(2)} dB`);
});

test("Rule 0.2: Saturator inserts a DC-blocking highpass filter before its nonlinear WaveShaperNode", () => {
  const ctx = createMockAudioContext(48000);
  const sat = new Saturator(ctx);
  assert.ok(sat.dcBlocker, "Saturator must instantiate a dcBlocker node before shaper");
  assert.equal(sat.dcBlocker.type, "highpass");
  assert.ok(sat.dcBlocker.frequency.value >= 5 && sat.dcBlocker.frequency.value <= 25,
    `DC blocker frequency should be 5..25 Hz, got ${sat.dcBlocker.frequency.value}`);
  assert.ok(sat.dcBlocker.connections.includes(sat.shaper), "dcBlocker must feed directly into shaper");
});

test("Rule 0.3: 4x oversampled nonlinear saturation produces >= 6 dB lower aliasing than 1x", async () => {
  const { oversample4xSaturate } = await import("../../src/pristine-dsp.js");
  const { averagePowerSpectrum } = await import("../../src/analysis.js");
  const sr = 48000;
  const n = 16384;
  const freq = 5000;
  const drive = 4.0;
  const x = sineWave(freq, sr, n, 0.9);

  // 1x naive hard-ish tanh clip
  const y1x = new Float32Array(n);
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) y1x[i] = Math.tanh(drive * x[i]) / norm;

  // 4x oversampled
  const y4x = oversample4xSaturate(x, drive);

  // Measure non-harmonic aliased energy across 1 kHz..23 kHz excluding fundamental (5k) & true odd harmonics (15k)
  const measureAliasDb = (buf) => {
    const { power, binHz } = averagePowerSpectrum(makeBuffer([buf], sr), 4096);
    let aliasSum = 0;
    for (let k = 1; k < power.length; k++) {
      const f = k * binHz;
      if (f < 500 || f > 23500) continue;
      if (Math.abs(f - 5000) < 300 || Math.abs(f - 15000) < 300) continue;
      aliasSum += power[k];
    }
    return 10 * Math.log10(Math.max(1e-20, aliasSum));
  };

  const alias1x = measureAliasDb(y1x);
  const alias4x = measureAliasDb(y4x);
  assert.ok(alias1x - alias4x >= 6, `expected 4x aliasing >= 6 dB lower than 1x (1x=${alias1x.toFixed(1)} dB, 4x=${alias4x.toFixed(1)} dB)`);
});

test("Rule 0.4: Mono-sum check detects in-phase (0 dB), 90 deg (-3 dB), and inverted (-inf dB) cancellation", async () => {
  const { monoSumCheck } = await import("../../src/pristine-dsp.js");
  const sr = 48000;
  const n = 4096;
  const L = sineWave(1000, sr, n, 0.5);
  const R_same = new Float32Array(L);
  const R_inv = L.map((v) => -v);
  const R_90 = new Float32Array(n);
  for (let i = 0; i < n; i++) R_90[i] = 0.5 * Math.cos((2 * Math.PI * 1000 * i) / sr);

  const inPhase = monoSumCheck(L, R_same);
  assert.ok(Math.abs(inPhase.lossDb) < 0.05, `in-phase loss should be ~0 dB, got ${inPhase.lossDb}`);
  assert.equal(inPhase.phaseWarning, false);

  const quad = monoSumCheck(L, R_90);
  assert.ok(Math.abs(quad.lossDb - (-3.01)) < 0.15, `90 deg loss should be ~-3.01 dB, got ${quad.lossDb}`);

  const inverted = monoSumCheck(L, R_inv);
  assert.ok(inverted.lossDb < -60, `inverted loss should be < -60 dB, got ${inverted.lossDb}`);
  assert.equal(inverted.phaseWarning, true);
  assert.ok(stereoCorrelation(makeBuffer([L, R_inv], sr)) < -0.99);
});
