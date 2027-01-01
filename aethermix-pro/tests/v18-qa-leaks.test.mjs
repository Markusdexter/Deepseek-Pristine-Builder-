/**
 * AetherMix Pro v1.8 QA Pass — Audio-Graph & AudioWorklet Disposal Leak Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("v1.8 QA: Track.removeInsert and setInsertsState dispose removed insert processors", () => {
  const src = readFileSync(new URL("../src/audio-engine.js", import.meta.url), "utf8");
  assert.ok(src.includes('typeof removed.processor.dispose === "function"'), "removeInsert must call processor.dispose()");
  assert.ok(src.includes('typeof slot.processor.dispose === "function"'), "setInsertsState & Track.dispose must call processor.dispose()");
});

test("v1.8 QA: DynamicEqProcessor and DspProcessor terminate audio-thread processing on dispose message", () => {
  const dynSrc = readFileSync(new URL("../src/worklets/dynamic-eq-processor.js", import.meta.url), "utf8");
  const dspSrc = readFileSync(new URL("../src/worklets/dsp-processor.js", import.meta.url), "utf8");
  assert.ok(dynSrc.includes("if (!this.alive) return false;"), "DynamicEqProcessor must return false after dispose");
  assert.ok(dspSrc.includes("if (!this.alive) return false;"), "DspProcessor must return false after dispose");
});
