import test from "node:test";
import assert from "node:assert/strict";
import {
  divisionToHz,
  evaluateLfo,
  EnvelopeFollower,
  ModulationMatrix
} from "../src/dsp/modulation-matrix.js";

test("V25-4: divisionToHz computes exact tempo-synced frequencies at 120 BPM", () => {
  assert.ok(Math.abs(divisionToHz(120, "1/4") - 2.0) < 1e-6);
  assert.ok(Math.abs(divisionToHz(120, "1bar") - 0.5) < 1e-6);
  assert.ok(Math.abs(divisionToHz(120, "1/8") - 4.0) < 1e-6);
});

test("V25-4: evaluateLfo outputs bounded [-1, +1] waveforms across all shapes", () => {
  for (const wf of ["sine", "triangle", "saw", "square", "sh"]) {
    for (const ph of [0, 0.25, 0.5, 0.75, 0.99]) {
      const v = evaluateLfo(wf, ph);
      assert.ok(v >= -1 && v <= 1, `LFO ${wf}@${ph} out of bounds: ${v}`);
    }
  }
  assert.ok(Math.abs(evaluateLfo("sine", 0.25) - 1.0) < 1e-6);
  assert.equal(evaluateLfo("square", 0.1), 1);
  assert.equal(evaluateLfo("square", 0.6), -1);
});

test("V25-4: EnvelopeFollower & ModulationMatrix route tempo-synced LFO and envelope to clamped insert parameters", () => {
  const env = new EnvelopeFollower(48000, { attackMs: 2, releaseMs: 30, sensitivity: 1.5 });
  const loud = new Float32Array(2400).fill(0.5);
  const level = env.processBlock(loud);
  assert.ok(level > 0.5 && level <= 1.0, `Expected env > 0.5, got ${level}`);

  const mx = new ModulationMatrix({ bpm: 120, sampleRate: 48000 });
  mx.configureLfo("lfo1", { waveform: "sine", division: "1/4" });
  mx.addRoute({ source: "lfo1", targetPath: "master.eq.band2.freq", baseValue: 1000, min: 200, max: 4000, depth: 0.5 });
  mx.addRoute({ source: "env1", targetPath: "track0.tptsvf.cutoff", baseValue: 800, min: 100, max: 8000, depth: 0.5 });

  // At 120 BPM, 1/4 note = 2 Hz => t=0.125s is phase 0.25 => sine = +1.0
  const out = mx.evaluate(0.125, loud);
  assert.ok(out.targets["master.eq.band2.freq"] > 2000 && out.targets["master.eq.band2.freq"] <= 4000);
  assert.ok(out.targets["track0.tptsvf.cutoff"] > 1500 && out.targets["track0.tptsvf.cutoff"] <= 8000);
});
