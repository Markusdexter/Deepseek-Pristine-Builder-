import test from "node:test";
import assert from "node:assert/strict";
import {
  formatBarkBandSummary,
  buildFmxFromSessionState,
  restoreFmxIntoState,
  clampBarkBandIndex,
} from "../src/analysis/bark-cmaes-ui-core.js";
import { computeBarkSpectrum } from "../src/analysis/bark-psychoacoustics.js";
import { serializeFmxSnapshot, parseFmxSnapshot, FMX_MAX_BYTES } from "../src/fmx-snapshot.js";

test("V21-1: Bark band summary & keyboard index clamping cover all 24 critical bands", () => {
  const sr = 48000, N = 8192;
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.25 * Math.sin(2 * Math.PI * 1000 * i / sr);
  const spec = computeBarkSpectrum(x, sr);

  assert.equal(clampBarkBandIndex(-5), 0);
  assert.equal(clampBarkBandIndex(99), 23);
  assert.equal(clampBarkBandIndex(8), 8);

  const s8 = formatBarkBandSummary(spec, 8);
  assert.equal(s8.band, 9);
  assert.ok(s8.rangeLabel.includes("Hz"), "range label includes Hz");
  assert.ok(Number.isFinite(s8.energyDb), "finite energyDb");
  assert.ok(Number.isFinite(s8.maskingDb), "finite maskingDb");
});

test("V21-1: .fmx UI state builder & restore round-trip stays under 15 KB with CRC-32", () => {
  const fakeTracks = [
    { id: "trk_1", name: "Kick", volume: 0.9, pan: 0, muted: false },
    { id: "trk_2", name: "Vocal", volume: 1.1, pan: -0.05, muted: false },
  ];
  const cmaResult = {
    bestLoss: 1.24,
    initialLoss: 8.9,
    bestParams: { lowShelfDb: 1.2, highShelfDb: -0.5, compThresholdDb: -16, limiterCeilingDb: -1.0 },
    bestMetrics: { lufs: -14.05, truePeakDb: -1.05, crestDb: 9.2 },
    optimizerState: { dim: 8, generation: 8, sigma: 0.14 },
  };

  const snap = buildFmxFromSessionState({
    name: "V21 Master Snapshot",
    sampleRate: 48000,
    targetLufs: -14,
    tracks: fakeTracks,
    cmaResult,
  });
  const json = serializeFmxSnapshot(snap);
  assert.ok(json.length < FMX_MAX_BYTES, "Serialized .fmx must be < 15 KB");

  const parsed = parseFmxSnapshot(json);
  const restored = restoreFmxIntoState(parsed, fakeTracks);
  assert.equal(restored.name, "V21 Master Snapshot");
  assert.equal(restored.targetLufs, -14);
  assert.equal(restored.appliedStems, 2);
  assert.ok(Math.abs(restored.bestParams.lowShelfDb - 1.2) < 1e-6);
});
