import test from "node:test";
import assert from "node:assert/strict";
import { DSP_INSERT_TYPES, DSP_LABELS, createKernel, defaultsFor } from "../src/dsp/processors.js";
import { MASTER_DSP_ORDER, MASTER_DSP_DEFAULTS, isDspInsertType } from "../src/dsp/dsp-host.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { readWavLoudnessMetadata } from "../src/dsp/spectral-delivery-v14.js";

const V15_TYPES = ["fdnreverb", "mbsidechain", "tptsvf", "tilteq", "expander"];

test("v1.5 wiring: all 5 v1.4 kernels are registered in DSP_INSERT_TYPES, DSP_LABELS, createKernel & defaultsFor", () => {
  for (const t of V15_TYPES) {
    assert.ok(DSP_INSERT_TYPES.includes(t), `missing ${t} in DSP_INSERT_TYPES`);
    assert.ok(isDspInsertType(t), `isDspInsertType(${t}) must be true`);
    assert.ok(typeof DSP_LABELS[t] === "string" && DSP_LABELS[t].length > 0, `missing label for ${t}`);
    const def = defaultsFor(t);
    assert.ok(def && typeof def === "object", `missing defaults for ${t}`);
    const k = createKernel(t, 48000);
    assert.equal(typeof k.process, "function");
    assert.equal(typeof k.setParams, "function");
    assert.equal(typeof k.getParams, "function");
    assert.equal(typeof k.reset, "function");
    assert.equal(typeof k.snapBypass, "function");
  }
  assert.ok(MASTER_DSP_ORDER.includes("mbsidechain"), "mbsidechain must be in MASTER_DSP_ORDER");
  assert.ok(MASTER_DSP_ORDER.includes("tilteq"), "tilteq must be in MASTER_DSP_ORDER");
  assert.equal(MASTER_DSP_ORDER[MASTER_DSP_ORDER.length - 1], "clipper", "clipper must remain last before limiter");
  assert.equal(MASTER_DSP_DEFAULTS.mbsidechain.bypass, true, "master mbsidechain defaults bypassed");
  assert.equal(MASTER_DSP_DEFAULTS.tilteq.bypass, true, "master tilteq defaults bypassed");
});

test("v1.5 wiring: each wired kernel processes stereo blocks cleanly & supports bypass null-test", () => {
  const sr = 48000;
  for (const t of V15_TYPES) {
    const k = createKernel(t, sr);
    // Active run
    k.setParams({ bypass: false });
    k.snapBypass();
    const L = new Float32Array(128), R = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      L[i] = 0.4 * Math.sin((2 * Math.PI * 500 * i) / sr);
      R[i] = 0.4 * Math.cos((2 * Math.PI * 500 * i) / sr);
    }
    k.process([L, R], 128);
    for (let i = 0; i < 128; i++) {
      assert.ok(Number.isFinite(L[i]) && Number.isFinite(R[i]), `${t} produced non-finite sample`);
    }

    // Bypass null-test (sample-identical when bypass=true & snapped)
    const kb = createKernel(t, sr);
    kb.setParams({ bypass: true });
    kb.snapBypass();
    const bL = new Float32Array(128), bR = new Float32Array(128);
    for (let i = 0; i < 128; i++) { bL[i] = Math.sin(0.1 * i); bR[i] = Math.cos(0.1 * i); }
    const origL = bL.slice(), origR = bR.slice();
    kb.process([bL, bR], 128);
    for (let i = 0; i < 128; i++) {
      assert.equal(bL[i], origL[i], `${t} bypass L mismatch at ${i}`);
      assert.equal(bR[i], origR[i], `${t} bypass R mismatch at ${i}`);
    }
  }
});

test("v1.5 wiring: tptsvf supports both zero-latency TPT SVF and linear-phase FIR mode (latencySamples=64)", () => {
  const sr = 48000;
  const k = createKernel("tptsvf", sr);
  k.setParams({ bypass: false, mode: "lp", cutoffHz: 800, q: 0.707 });
  k.snapBypass();
  assert.equal(k.latencySamples, 0, "TPT SVF has 0 latency");

  k.setParams({ mode: "linphase_lp", cutoffHz: 1500 });
  assert.equal(k.latencySamples, 64, "129-tap linear-phase FIR reports 64 samples latency");
  const L = new Float32Array(128), R = new Float32Array(128);
  L[0] = 1; R[0] = 1;
  k.process([L, R], 128);
  assert.ok(Number.isFinite(L[64]) && Math.abs(L[64]) > 0.01, "linear-phase FIR impulse peak arrives at group delay 64");
});

test("v1.5 wiring: encodeWavArrayBuffer embeds BWF (bext) + iXML when includeBwf=true", () => {
  const sr = 48000;
  const L = new Float32Array(1024), R = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { L[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / sr); R[i] = L[i]; }
  const buf = { numberOfChannels: 2, sampleRate: sr, length: 1024, getChannelData: (c) => (c === 0 ? L : R) };

  const plain = encodeWavArrayBuffer(buf, 24, "tpdf");
  const tagged = encodeWavArrayBuffer(buf, 24, {
    dither: "tpdf",
    includeBwf: true,
    bwfMetadata: { description: "AetherMix v1.5 Test", integratedLufs: -14.1, maxTruePeakDbTp: -1.05, loudnessRangeLu: 6.2 },
  });
  assert.ok(tagged.byteLength > plain.byteLength + 600);
  const parsed = readWavLoudnessMetadata(tagged);
  assert.ok(parsed.hasBext && parsed.hasIxml);
  assert.ok(Math.abs(parsed.bext.integratedLufs - (-14.1)) < 0.02);
  assert.ok(Math.abs(parsed.bext.maxTruePeakDbTp - (-1.05)) < 0.02);
});
