import test from "node:test";
import assert from "node:assert/strict";
import { auditDeliveryCompliance, renderDeliveryMetrics } from "../src/analysis/delivery-audit.js";
import { normalizeAndVerifyBuffer } from "../src/exporter.js";
import { LUFSMeter, computeTruePeak4x } from "../src/metering.js";

function makeBuffer(amplitude = 0.25, inverted = false, channels = 2) {
  const sampleRate = 48000;
  const left = Float32Array.from({ length: sampleRate * 4 }, (_, i) => {
    const level = [0.12, 1, 0.3, 0.8][Math.floor(i / sampleRate)];
    return amplitude * level * Math.sin(2 * Math.PI * 997 * i / sampleRate);
  });
  const right = inverted ? Float32Array.from(left, (v) => -v) : left.slice();
  return {
    sampleRate, length: left.length, numberOfChannels: channels,
    getChannelData(c) { return c === 0 ? left : right; },
  };
}
function engineFor(buffer) {
  return { tracks: [{ buffer }], masterLimiter: { ceilingDb: -1 }, renderOffline: async () => buffer };
}

test("delivery audit fails every unmeasured requirement", () => {
  const none = auditDeliveryCompliance({}, "spotify");
  assert.equal(none.passed, false);
  assert.equal(none.rules.length, 5);
  assert.equal(none.failCount, 5);
  const partial = auditDeliveryCompliance({ integratedLufs: -14, truePeakDbtp: NaN }, "spotify");
  assert.equal(partial.passed, false);
  assert.equal(partial.passCount, 1);
  assert.equal(partial.failCount, 4);
});

test("delivery audit measures rendered audio and preserves original samples", async () => {
  for (const amplitude of [0.08, 0.25]) {
    const buffer = makeBuffer(amplitude);
    const before = buffer.getChannelData(0).slice();
    const metrics = await renderDeliveryMetrics(engineFor(buffer));
    const expected = new LUFSMeter(buffer.sampleRate).analyzeBuffer(buffer);
    assert.ok(Math.abs(metrics.integratedLufs - expected.integratedLUFS) < 1e-8);
    assert.ok(Math.abs(metrics.truePeakDbtp - computeTruePeak4x(before).dbTP) < 1e-8);
    assert.equal(metrics.lraLu, expected.lraLU);
    assert.ok(metrics.minCorrelation > 0.999);
    let peak = 0, sum = 0;
    for (const v of before) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    assert.ok(Math.abs(metrics.crestDb - 20 * Math.log10(peak / Math.sqrt(sum / before.length))) < 1e-8);
    assert.deepEqual(buffer.getChannelData(0), before);
  }
});

test("delivery audit detects inverted stereo and supports mono", async () => {
  const inverted = await renderDeliveryMetrics(engineFor(makeBuffer(0.25, true)));
  assert.ok(inverted.minCorrelation < -0.999);
  const audit = auditDeliveryCompliance(inverted, "spotify");
  assert.equal(audit.rules.find(r => r.id === "correlation").pass, false);
  const mono = await renderDeliveryMetrics(engineFor(makeBuffer(0.25, false, 1)));
  assert.equal(mono.minCorrelation, 1);
});

test("delivery audit applies the same normalization as export", async () => {
  const buffer = makeBuffer(0.08);
  const metrics = await renderDeliveryMetrics(engineFor(buffer), { normalize: true, targetLUFS: -16 });
  const expected = normalizeAndVerifyBuffer(buffer, { normalize: true, targetLUFS: -16, ceilingDb: -1 });
  const loudness = new LUFSMeter(buffer.sampleRate).analyzeBuffer(expected.buffer);
  assert.ok(Math.abs(metrics.integratedLufs - loudness.integratedLUFS) < 1e-8);
  assert.ok(Math.abs(metrics.truePeakDbtp - expected.verifiedTruePeakDb) < 1e-8);
});

test("delivery audit rejects missing, silent, and invalid audio", async () => {
  await assert.rejects(renderDeliveryMetrics({ tracks: [] }), /Add a track/);
  await assert.rejects(renderDeliveryMetrics(engineFor(null)), /Add a track/);
  await assert.rejects(renderDeliveryMetrics(engineFor(makeBuffer(0))), /silent/);
  for (const invalid of [NaN, Infinity, -Infinity]) {
    const buffer = makeBuffer();
    buffer.getChannelData(1)[100] = invalid;
    await assert.rejects(renderDeliveryMetrics(engineFor(buffer)), /invalid/);
  }
  const engine = engineFor(makeBuffer());
  engine.renderOffline = async () => { throw new Error("Render failed"); };
  await assert.rejects(renderDeliveryMetrics(engine), /Render failed/);
});
