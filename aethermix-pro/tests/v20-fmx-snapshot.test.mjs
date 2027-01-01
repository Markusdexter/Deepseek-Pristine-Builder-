import test from "node:test";
import assert from "node:assert/strict";
import { buildFmxSnapshot, serializeFmxSnapshot, parseFmxSnapshot, FMX_MAX_BYTES } from "../src/fmx-snapshot.js";
import { CmaEsOptimizer } from "../src/analysis/cmaes-master.js";

test("V20-3: .fmx 4-layer snapshot round-trips under 15 KB with CRC-32 integrity verification", () => {
  const opt = new CmaEsOptimizer({ initialMean: [0, 0, 0, 0, 0, -18, 1.0, 2.0], sigma: 0.5, seed: 99 });
  const pop = opt.ask();
  opt.tell(pop, pop.map((_, i) => i + 1));

  const snap = buildFmxSnapshot({
    name: "Club Master DNA",
    immutableDna: {
      profile: "modern_electronic",
      targetLufs: -9.0,
      ceilingDb: -1.0,
      crestTargetDb: 7.5,
      barkCurveDb: Array.from({ length: 24 }, (_, i) => -12 - i * 0.4),
    },
    optimizationMemory: opt.getState(),
    stemDeltas: [
      { id: "trk_1", name: "Kick", gainDb: 0.5, panOffset: 0, eqOffsetsDb: [1.0, -0.5, 0, 0, 0] },
      { id: "trk_2", name: "Vox", gainDb: 1.2, panOffset: 0, eqOffsetsDb: [0, 0, 0.8, 1.1, 0.5] },
    ],
    runtimeHeuristics: { maxEqStepDb: 1.5, monoSubBelowHz: 100, ceilingGuardDb: -1.0, autoDitherMinSr: 44100 },
  });

  const json = serializeFmxSnapshot(snap);
  const bytes = new TextEncoder().encode(json);
  assert.ok(bytes.length < FMX_MAX_BYTES, "FMX snapshot must stay under 15 KB, got " + bytes.length);

  const parsed = parseFmxSnapshot(json);
  assert.equal(parsed.format, "aethermix-fmx-v1");
  assert.equal(parsed.immutableDna.barkCurveDb.length, 24);
  assert.equal(parsed.optimizationMemory.generation, 1);
  assert.equal(parsed.stemDeltas.length, 2);
  assert.equal(parsed.runtimeHeuristics.monoSubBelowHz, 100);
});

test("V20-3: parseFmxSnapshot rejects tampered CRC-32 and serializeFmxSnapshot enforces 15 KB cap", () => {
  const snap = buildFmxSnapshot({
    name: "Tamper Test",
    immutableDna: { profile: "spotify", targetLufs: -14, ceilingDb: -1, barkCurveDb: new Array(24).fill(-18) },
    optimizationMemory: { mean: [0], sigma: 0.5, covDiag: [1], generation: 0 },
    stemDeltas: [],
    runtimeHeuristics: { monoSubBelowHz: 80 },
  });
  const json = serializeFmxSnapshot(snap);
  const tampered = json.replace("Tamper Test", "Hacked Test");
  assert.throws(() => parseFmxSnapshot(tampered), /CRC-32|integrity/i);

  const huge = buildFmxSnapshot({
    name: "Oversize",
    immutableDna: { profile: "x", targetLufs: -14, ceilingDb: -1, barkCurveDb: new Array(24).fill(-18) },
    optimizationMemory: { mean: [0], sigma: 0.5, covDiag: [1], generation: 0 },
    stemDeltas: Array.from({ length: 400 }, (_, i) => ({ id: "t" + i, name: "Track_" + i + "_padding_padding_padding", gainDb: 0 })),
    runtimeHeuristics: {},
  });
  assert.throws(() => serializeFmxSnapshot(huge), /15 KB|exceeds|limit/i);
});
