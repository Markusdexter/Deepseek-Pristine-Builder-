#!/usr/bin/env node
/**
 * AetherMix Pro v2.8 (V28-5) — Single-Command Local & CI Verification Runner
 * Usage:
 *   node tools/ci.mjs                 # Unit tests + Golden DSP benchmarks + Metrics
 *   node tools/ci.mjs --with-browser  # Also runs headless Chromium browser checks
 *   node tools/ci.mjs --help
 */
import { spawnSync, spawn } from "node:child_process";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`AetherMix Pro CI Runner (v2.8)
Usage:
  node tools/ci.mjs                 Run full unit test suite, golden DSP benchmarks, and line metrics
  node tools/ci.mjs --with-browser  Also run headless Chromium browser checks against an ephemeral server
  node tools/ci.mjs --help          Show this help text`);
  process.exit(0);
}

function step(label, cmd, args) {
  console.log(`\n=== [CI] ${label} ===`);
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`[CI] FAILED at step: ${label} (exit ${r.status})`);
    process.exit(r.status || 1);
  }
}

step("Unit Tests", process.execPath, ["--test", "tests/*.test.mjs", "tests/pristine/*.test.mjs"]);
step("DSP Golden Audio-Quality Benchmarks", process.execPath, ["tools/dsp-golden-bench.mjs"]);
step("Reproducible Codebase Metrics", process.execPath, ["tools/metrics.mjs"]);

if (process.argv.includes("--with-browser")) {
  console.log("\n=== [CI] Headless Browser Checks ===");
  const srv = spawn("python3", ["-m", "http.server", "8770"], { stdio: "ignore" });
  const stop = () => { try { srv.kill("SIGTERM"); } catch {} };
  process.on("exit", stop);
  await new Promise((r) => setTimeout(r, 600));
  const br = spawnSync(process.execPath, ["tools/browser-check.mjs", "http://127.0.0.1:8770/"], { stdio: "inherit" });
  stop();
  if (br.status !== 0) process.exit(br.status || 1);
}

console.log("\n=== [CI] ALL CHECKS PASSED ===");
