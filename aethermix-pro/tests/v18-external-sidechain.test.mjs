/**
 * AetherMix Pro v1.8 Milestone 1 (V18-1) — External Sidechain Routing into Live AudioWorklet
 * `specproc` (#91) and `mbsidechain` (#73).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createKernel } from "../src/dsp/processors.js";
import { SidechainRouter } from "../src/sidechain-router.js";

function bandEnergy(sig, sr, f0) {
  const N = Math.min(4096, sig.length);
  const start = Math.max(0, sig.length - N);
  let re = 0, im = 0;
  const w = (2 * Math.PI * f0) / sr;
  for (let n = 0; n < N; n++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N);
    const x = sig[start + n] * win;
    re += x * Math.cos(w * n);
    im -= x * Math.sin(w * n);
  }
  return Math.hypot(re, im) / N;
}

test("v1.8 M1 (V18-1): live specproc ducks ONLY frequencies present in external sidechain key", () => {
  const sr = 48000;
  const k = createKernel("specproc", sr);
  k.setParams({
    mode: "duck",
    fftSize: 512,
    thresholdDb: -30,
    ratio: 8,
    maxCutDb: 18,
    minFreqHz: 150,
    maxFreqHz: 10000,
    smoothing: 0.25,
    mix: 1.0,
  });

  // Main signal: 500 Hz + 3000 Hz at equal level
  // External sidechain key: ONLY loud 3000 Hz (silent at 500 Hz)
  const N = 16384;
  const mainL = new Float32Array(N), mainR = new Float32Array(N);
  const scL = new Float32Array(N), scR = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const m = 0.25 * Math.sin((2 * Math.PI * 500 * n) / sr) + 0.25 * Math.sin((2 * Math.PI * 3000 * n) / sr);
    mainL[n] = m; mainR[n] = m;
    const s = 0.6 * Math.sin((2 * Math.PI * 3000 * n) / sr);
    scL[n] = s; scR[n] = s;
  }

  const outL = new Float32Array(N);
  for (let off = 0; off < N; off += 128) {
    const bL = mainL.slice(off, off + 128);
    const bR = mainR.slice(off, off + 128);
    const kL = scL.slice(off, off + 128);
    const kR = scR.slice(off, off + 128);
    k.process([bL, bR], 128, [kL, kR]);
    outL.set(bL, off);
  }

  const cut3kDb = 20 * Math.log10(bandEnergy(mainL, sr, 3000) / Math.max(1e-12, bandEnergy(outL, sr, 3000)));
  const diff500Db = Math.abs(20 * Math.log10(bandEnergy(outL, sr, 500) / Math.max(1e-12, bandEnergy(mainL, sr, 500))));

  assert.ok(cut3kDb >= 6, `expected >= 6 dB external-SC ducking at 3 kHz, got ${cut3kDb.toFixed(2)} dB`);
  assert.ok(diff500Db < 1.5, `expected 500 Hz untouched (<1.5 dB diff), got ${diff500Db.toFixed(2)} dB`);
});

test("v1.8 M1 (V18-1): SidechainRouter connects source track to target insert, blocks self-loops & disconnects cleanly", () => {
  const links = [];
  const mkNode = (name) => ({
    name,
    connect(dst) { links.push([name, dst.name]); },
    disconnect(dst) {
      const idx = links.findIndex(([a, b]) => a === name && (!dst || b === dst.name));
      if (idx >= 0) links.splice(idx, 1);
    },
  });

  const tr1 = { id: "t1", name: "Kick", output: mkNode("t1_out"), inserts: [] };
  const ins2 = { id: "ins2", type: "specproc", processor: { sidechainInput: mkNode("ins2_sc") } };
  const tr2 = { id: "t2", name: "Pad", output: mkNode("t2_out"), inserts: [ins2] };
  const engine = { tracks: [tr1, tr2] };

  const router = new SidechainRouter(engine);
  // Self-loop rejected
  assert.equal(router.connect("t2", "t2", "ins2").ok, false);

  // Valid cross-track route
  const r = router.connect("t1", "t2", "ins2");
  assert.equal(r.ok, true);
  assert.equal(links.length, 1);
  assert.equal(router.listRoutes().length, 1);

  // Clean disconnect
  assert.equal(router.disconnect("t2", "ins2"), true);
  assert.equal(links.length, 0);
  assert.equal(router.listRoutes().length, 0);
});
