import test from "node:test";
import assert from "node:assert/strict";
import { runClosedLoopMaster, renderMasterChainOffline } from "../src/analysis/closed-loop-master.js";
import { mountClosedLoopUI } from "../src/analysis/closed-loop-ui.js";
import { ParametricEQ, TruePeakLimiter, StereoImager, MultibandCompressor, Saturator } from "../src/effects.js";
import { eqRuntime } from "../src/dynamic-eq.js";
import { MasterDspRack } from "../src/dsp/dsp-host.js";

function makeBroadbandMix(sr = 48000, durSec = 2.0, amp = 0.15, seedInit = 12345) {
  const n = Math.round(sr * durSec);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  let s = seedInit >>> 0;
  const rand = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return (s / 0xffffffff) * 2 - 1; };
  // Paul Kellet pink-ish broadband mix + musical tones for realistic loudness & spectrum
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = rand();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
    b6 = w * 0.115926;
    const side = 0.03 * Math.sin((2 * Math.PI * 1400 * i) / sr);
    L[i] = amp * (pink + side);
    R[i] = amp * (pink - side);
  }
  return {
    numberOfChannels: 2,
    sampleRate: sr,
    length: n,
    duration: durSec,
    getChannelData: (c) => (c === 0 ? L : R),
  };
}


function makeContext() {
  const param = () => ({
    value: 0,
    setValueAtTime(v) { this.value = v; return this; },
    setTargetAtTime(v) { this.value = v; return this; },
    linearRampToValueAtTime(v) { this.value = v; return this; },
    cancelScheduledValues() { return this; }
  });
  const node = () => {
    const n = { connect(x) { return x; }, disconnect() {}, reduction: 0 };
    for (const k of ["gain", "frequency", "Q", "detune", "threshold", "knee", "ratio", "attack", "release", "delayTime"]) n[k] = param();
    return n;
  };
  return {
    sampleRate: 48000, currentTime: 0,
    createGain: node, createBiquadFilter: node, createDynamicsCompressor: node,
    createWaveShaper: node, createChannelSplitter: node, createChannelMerger: node, createDelay: node
  };
}

function transientMix() {
  const sr = 48000, n = sr;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i % 2400) / sr;
    L[i] = R[i] = 0.8 * Math.exp(-t * 80) * Math.sin(2 * Math.PI * 1000 * t);
  }
  return { numberOfChannels: 2, sampleRate: sr, length: n, duration: 1, getChannelData: c => c === 0 ? L : R };
}

function wideMix() {
  const b = makeBroadbandMix(48000, 1.5, 0.3, 222);
  const L = b.getChannelData(0), R = b.getChannelData(1);
  for (let i = 0; i < L.length; i++) {
    const low = 0.25 * Math.sin(2 * Math.PI * 60 * i / 48000);
    const orig = R[i];
    R[i] = -orig - low;
    L[i] += low;
  }
  return b;
}


import { ClosedLoopStream } from "../src/dsp/closed-loop-stream.js";
import { applyClosedLoopOffline, getClosedLoopLive } from "../src/closed-loop-live.js";
import { captureSessionState, applySessionState } from "../src/presets.js";

class FakeWorkletNode {
  constructor(ctx, name, options) {
    this.options = options;
    this.targets = new Set();
    this.port = { postMessage: () => {}, close() {} };
  }
  connect(x) { this.targets.add(x); return x; }
  disconnect(x) { if (x) this.targets.delete(x); else this.targets.clear(); }
}
globalThis.AudioWorkletNode = FakeWorkletNode;

function makeTrackingNode() {
  const targets = new Set();
  return { targets, connect(x) { targets.add(x); return x; }, disconnect(x) { if (x) targets.delete(x); else targets.clear(); } };
}

async function setup(mix, target = "spotify") {
  const ctx = makeContext();
  ctx.audioWorklet = { addModule: async () => {} };
  const eq = new ParametricEQ(ctx);
  eqRuntime.attach(eq);
  await eqRuntime.prepareContext(ctx);
  const engine = {
    ctx, tracks: [{}], masterEQ: eq,
    masterSaturator: new Saturator(ctx),
    masterLimiter: new TruePeakLimiter(ctx),
    masterImager: new StereoImager(ctx),
    masterMultiband: new MultibandCompressor(ctx),
    masterDsp: new MasterDspRack(ctx),
    masterVolumeDb: 0,
    masterGain: makeTrackingNode(),
    mixMonitorGain: makeTrackingNode(),
    init() {},
    setMasterVolume(db) { this.masterVolumeDb = db; },
    async renderOffline() {
      const b = {
        numberOfChannels: 2, sampleRate: mix.sampleRate, length: mix.length, duration: mix.duration,
        data: [mix.getChannelData(0).slice(), mix.getChannelData(1).slice()],
        getChannelData(c) { return this.data[c]; }
      };
      return applyClosedLoopOffline(b, this.closedLoopMaster?.getState() || []);
    }
  };
  engine.masterGain.connect(engine.mixMonitorGain);
  const els = new Map();
  const host = {
    innerHTML: "",
    querySelector(k) {
      if (!els.has(k)) els.set(k, {
        value: "", textContent: "", innerHTML: "", disabled: false, listeners: {},
        addEventListener(n, f) { this.listeners[n] = f; }
      });
      return els.get(k);
    }
  };
  mountClosedLoopUI(host, { engine, setStatus() {}, syncUIFromEngine() {} });
  host.querySelector("#clTargetSelect").value = target;
  host.querySelector("#clMaxIter").value = "6";
  const run = () => host.querySelector("#btnClRun").listeners.click();
  const apply = () => host.querySelector("#btnClApply").listeners.click();
  const master = () => JSON.parse(JSON.stringify({
    eq: engine.masterEQ.getState(), saturator: engine.masterSaturator.getState(),
    limiter: engine.masterLimiter.getState(), imager: engine.masterImager.getState(),
    multiband: engine.masterMultiband.getState(), dsp: engine.masterDsp.getState(),
    volume: engine.masterVolumeDb
  }));
  return { engine, host, run, apply, master };
}

for (const [name, make, target] of [
  ["EQ and loudness", () => makeBroadbandMix(48000, 1.5, 0.12, 4242), "spotify"],
  ["compression", transientMix, "club"],
  ["stereo and bass mono", wideMix, "spotify"]
]) {
  test(`closed-loop apply reproduces preview for ${name}`, async () => {
    const mix = make();
    const h = await setup(mix, target);
    const before = h.master();
    const preview = runClosedLoopMaster(mix, { target, maxIterations: 6 });
    await h.run();
    h.apply();
    assert.match(h.host.querySelector("#clStatusText").textContent, /^Applied/);
    assert.deepEqual(h.engine.closedLoopMaster.getState(), [preview.chainParams]);
    assert.deepEqual(h.master(), before);
    const rendered = await h.engine.renderOffline();
    for (let c = 0; c < 2; c++) assert.deepEqual(rendered.getChannelData(c), preview.renderedBuffer.getChannelData(c));
    assert.equal(h.engine.masterGain.targets.has(h.engine.closedLoopMaster.node), true);
    assert.equal(h.engine.masterGain.targets.has(h.engine.mixMonitorGain), false);
    assert.equal(h.host.querySelector("#btnClApply").disabled, true);
    h.apply();
    assert.equal(h.engine.closedLoopMaster.stages.length, 1);
  });
}

test("closed-loop apply refuses a result after master settings change", async () => {
  const h = await setup(makeBroadbandMix(48000, 1.5, 0.12, 4242));
  await h.run();
  h.engine.masterImager.setWidth(0.8);
  h.apply();
  assert.match(h.host.querySelector("#clStatusText").textContent, /changed after analysis/);
  assert.equal(h.engine.closedLoopMaster.stages.length, 0);
});

test("closed-loop corrections survive session save and restore", async () => {
  const h = await setup(transientMix(), "club");
  const capture = () => {
    const tracks = h.engine.tracks;
    h.engine.tracks = [];
    try { return captureSessionState(h.engine); }
    finally { h.engine.tracks = tracks; }
  };
  const initial = capture();
  await h.run();
  h.apply();
  const saved = JSON.parse(JSON.stringify(capture()));
  assert.equal(saved.master.closedLoop.length, 1);
  const stage = getClosedLoopLive(h.engine);
  stage.setState([]);
  assert.equal(h.engine.masterGain.targets.has(h.engine.mixMonitorGain), true);
  h.engine.tracks = [];
  h.engine.updateMuteSolo = () => {};
  h.engine._notify = () => {};
  applySessionState(h.engine, saved);
  assert.deepEqual(stage.getState(), saved.master.closedLoop);
  applySessionState(h.engine, initial);
  assert.deepEqual(stage.getState(), []);
  assert.equal(h.engine.masterGain.targets.has(h.engine.mixMonitorGain), true);
});

test("live closed-loop processing matches preview before limiting", () => {
  const mix = wideMix();
  const preview = runClosedLoopMaster(mix, { target: "spotify", maxIterations: 6 });
  const p = JSON.parse(JSON.stringify(preview.chainParams));
  p.loudness.limiterEnabled = false;
  const expected = renderMasterChainOffline(mix, p);
  const L = mix.getChannelData(0).slice(), R = mix.getChannelData(1).slice();
  const stream = new ClosedLoopStream(48000, [p]);
  for (let off = 0; off < L.length; off += 128) {
    const end = Math.min(L.length, off + 128);
    stream.process([L.subarray(off, end), R.subarray(off, end)], end - off);
  }
  assert.deepEqual(L, expected.getChannelData(0));
  assert.deepEqual(R, expected.getChannelData(1));
});
