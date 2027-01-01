import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFmxSnapshot, serializeFmxSnapshot } from "../src/fmx-snapshot.js";

const CLI = join(process.cwd(), "tools", "aethermix-cli.mjs");

test("V26-5: aethermix-cli.mjs --help prints usage and exits 0", () => {
  const out = execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.ok(out.includes("Usage: node tools/aethermix-cli.mjs"));
  assert.ok(out.includes("--platforms"));
  assert.ok(out.includes("--qc-json"));
});

test("V26-5: aethermix-cli.mjs runs .fmx chain, renders multi-platform FLAC/RF64 masters & writes QC JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "aethermix-cli-"));
  try {
    const fmxPath = join(dir, "chain.fmx");
    const snap = buildFmxSnapshot({
      name: "CLI Test Chain",
      master: { ceilingDb: -1.0, targetLUFS: -14.0 }
    });
    const ser = serializeFmxSnapshot(snap);
    writeFileSync(fmxPath, typeof ser === "string" ? ser : (ser.json || ser.text), "utf8");

    const qcPath = join(dir, "qc.json");
    const out = execFileSync(process.execPath, [
      CLI,
      "--input", "synth",
      "--fmx", fmxPath,
      "--platforms", "spotify,apple",
      "--format", "flac",
      "--out-dir", dir,
      "--qc-json", qcPath
    ], { encoding: "utf8" });

    assert.ok(out.includes("AetherMix CLI complete"));
    assert.ok(existsSync(qcPath));
    const qc = JSON.parse(readFileSync(qcPath, "utf8"));
    assert.equal(qc.fmxName, "CLI Test Chain");
    assert.equal(qc.platforms.length, 2);
    assert.ok(qc.platforms.every((p) => p.ceilingPassed === true));
    assert.ok(existsSync(join(dir, "master-spotify.flac")));
    assert.ok(existsSync(join(dir, "master-apple.flac")));
    assert.equal(qc.downmixQc.passed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
