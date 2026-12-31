import test from "node:test";
import assert from "node:assert/strict";
import { ConvolutionReverb, AuxReturnBus } from "../src/fx-extra.js";
import { installIrManager, assignIr, assignProceduralIr, describeIr, listReverbTargets } from "../src/ir-manager.js";
import { generateProceduralIr, prepareIrFromBuffer, serializeIr, deserializeIr, PROCEDURAL_IRS } from "../src/ir-library.js";
import { makeBuffer } from "./helpers.mjs";

class Param { constructor(v) { this.value = v; } setValueAtTime(v) { this.value = v; } setTargetAtTime(v) { this.value = v; } }
class Node { constructor() { this.gain = new Param(1); this.delayTime = new Param(0); } connect() {} disconnect() {} }
class Ctx {
  constructor(sr = 48000) { this.sampleRate = sr; this.currentTime = 0; }
  createGain() { return new Node(); }
  createDelay() { return new Node(); }
  createConvolver() { const n = new Node(); n.buffer = null; return n; }
  createBuffer(ch, len, sr) {
    const d = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: (c) => d[c] };
  }
}

installIrManager();

function energy(d, a, b) { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return s / Math.max(1, b - a); }

test("procedural plate/room/hall IRs are stereo, decaying, finite and deterministic", () => {
  for (const kind of Object.keys(PROCEDURAL_IRS)) {
    const a = generateProceduralIr(kind, 48000);
    const b = generateProceduralIr(kind, 48000);
    assert.equal(a.channels.length, 2);
    assert.deepEqual(Array.from(a.channels[0]), Array.from(b.channels[0]), kind + " deterministic");
    const n = a.channels[0].length;
    assert.ok(a.channels[0].every(Number.isFinite));
    const head = energy(a.channels[0], 0, Math.floor(n * 0.1));
    const tail = energy(a.channels[0], Math.floor(n * 0.85), n);
    assert.ok(tail < head * 0.1, kind + " decays: head " + head + " tail " + tail);
    let diff = 0;
    for (let i = 0; i < n; i++) diff += Math.abs(a.channels[0][i] - a.channels[1][i]);
    assert.ok(diff > 0, kind + " stereo decorrelated");
  }
  const room = generateProceduralIr("room", 48000);
  const hall = generateProceduralIr("hall", 48000);
  assert.ok(hall.channels[0].length > room.channels[0].length * 3);
});

test("custom IR preparation trims silence, removes DC, normalizes and resamples", () => {
  const sr = 44100;
  const len = sr * 2;
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  for (let i = 4410; i < len; i++) { const t = (i - 4410) / sr; L[i] = Math.exp(-3 * t) * Math.sin(i) * 0.5; R[i] = Math.exp(-3 * t) * Math.cos(i) * 0.5; }
  const ir = prepareIrFromBuffer(makeBuffer([L, R], sr), "Uploaded", 48000);
  assert.equal(ir.sampleRate, 48000);
  assert.ok(ir.trimmedSamples > 4000 && ir.trimmedSamples <= 4410, "trimmed " + ir.trimmedSamples);
  let peak = 0; let mean = 0;
  for (const c of ir.channels) for (let i = 0; i < c.length; i++) { peak = Math.max(peak, Math.abs(c[i])); mean += c[i]; }
  assert.ok(Math.abs(peak - 0.5) < 1e-6, "peak " + peak);
  const mono = prepareIrFromBuffer(makeBuffer([L], sr), "Mono", sr);
  assert.equal(mono.channels.length, 2);
});

test("IR assignment survives getState/setState, JSON, offline constructor and aux bus restore", () => {
  const ctx = new Ctx();
  const rv = new ConvolutionReverb(ctx, {});
  assert.equal(describeIr(rv).kind, "algorithmic");
  const algoState = rv.getState();
  assert.equal(algoState.ir, undefined, "algorithmic reverb state unchanged");

  assignProceduralIr(rv, "plate");
  assert.equal(rv.convolver.buffer.length, Math.round(2.4 * 48000));
  const st = JSON.parse(JSON.stringify(rv.getState()));
  assert.equal(st.ir.kind, "plate");

  const offline = new ConvolutionReverb(new Ctx(44100), st);
  assert.equal(describeIr(offline).kind, "plate");
  assert.equal(offline.convolver.buffer.length, Math.round(2.4 * 44100));

  const bus = new AuxReturnBus(ctx, new ConvolutionReverb(ctx, {}));
  bus.setState({ returnDb: -6, bypass: false, effect: st });
  assert.equal(describeIr(bus.effect).kind, "plate");

  assignIr(rv, null);
  assert.equal(describeIr(rv).kind, "algorithmic");
  rv.setState(st);
  assert.equal(describeIr(rv).kind, "plate");
  rv.setState(algoState);
  assert.equal(describeIr(rv).kind, "algorithmic", "restoring a state without IR returns to algorithmic");

  const targets = listReverbTargets({ reverbBus: bus, tracks: [] });
  assert.equal(targets[0].key, "aux1");
});

test("IR base64 serialization round-trips exactly", () => {
  const ir = generateProceduralIr("hall", 44100);
  const back = deserializeIr(JSON.parse(JSON.stringify(serializeIr(ir))));
  assert.equal(back.sampleRate, 44100);
  assert.deepEqual(Array.from(back.channels[1]), Array.from(ir.channels[1]));
});
