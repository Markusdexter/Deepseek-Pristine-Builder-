import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("V28-5: tools/dsp-golden-bench.mjs passes all 6 deterministic DSP golden audio-quality checks", () => {
  const out = execFileSync(process.execPath, ["tools/dsp-golden-bench.mjs", "--json"], { encoding: "utf8" });
  const rep = JSON.parse(out);
  assert.equal(rep.ok, true, JSON.stringify(rep));
  assert.equal(rep.checks.length, 6);
  for (const c of rep.checks) {
    assert.equal(c.pass, true, `Golden check failed: ${JSON.stringify(c)}`);
    assert.ok(Number.isFinite(c.ms) && c.ms >= 0);
  }
});

test("V28-5: tools/ci.mjs --help prints usage and exits 0", () => {
  const out = execFileSync(process.execPath, ["tools/ci.mjs", "--help"], { encoding: "utf8" });
  assert.ok(out.includes("AetherMix Pro CI Runner"));
  assert.ok(out.includes("--with-browser"));
});
