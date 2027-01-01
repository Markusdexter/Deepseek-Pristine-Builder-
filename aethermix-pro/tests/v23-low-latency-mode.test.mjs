import test from "node:test";
import assert from "node:assert/strict";
import { LowLatencyController } from "../src/low-latency-mode.js";

test("V23-2: LowLatencyController bypasses high-latency inserts on enable and restores exact prior states on disable", () => {
  const mkIns = (id, type, lat, bypass = false) => ({
    id, type,
    processor: {
      latencySamples: lat,
      bypass,
      setBypass(b) { this.bypass = Boolean(b); },
      getParams() { return { bypass: this.bypass }; },
    },
  });

  const insZero = mkIns("i1", "tilteq", 0, false);
  const insFir = mkIns("i2", "linphaseeq", 63, false);
  const insStft = mkIns("i3", "specproc", 512, false);
  const insAlreadyByp = mkIns("i4", "linphaseeq", 127, true);

  const fakeEngine = {
    ctx: { sampleRate: 48000 },
    tracks: [{ id: "t1", name: "Vox", inserts: [insZero, insFir, insStft, insAlreadyByp] }],
  };

  const ll = new LowLatencyController(fakeEngine, { maxLatencySamples: 16 });
  const onRes = ll.enable();
  assert.equal(onRes.enabled, true);
  assert.equal(onRes.bypassedCount, 2, "Only active inserts > 16 smp should be bypassed");
  assert.equal(onRes.savedLatencySamples, 575);
  assert.equal(insZero.processor.bypass, false, "Zero-latency insert stays active");
  assert.equal(insFir.processor.bypass, true, "FIR insert bypassed");
  assert.equal(insStft.processor.bypass, true, "STFT insert bypassed");
  assert.equal(insAlreadyByp.processor.bypass, true, "Already-bypassed insert stays bypassed");

  const offRes = ll.disable();
  assert.equal(offRes.enabled, false);
  assert.equal(offRes.restoredCount, 2);
  assert.equal(insFir.processor.bypass, false, "FIR restored to active");
  assert.equal(insStft.processor.bypass, false, "STFT restored to active");
  assert.equal(insAlreadyByp.processor.bypass, true, "Manually bypassed insert stays bypassed!");
});
