import test from "node:test";
import assert from "node:assert/strict";
import { AbcMasterComparator } from "../src/analysis/abc-comparator.js";

function mkToneBuf(freq, amp, sr = 48000, n = 24000) {
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = amp * Math.sin(2 * Math.PI * freq * i / sr);
    L[i] = s; R[i] = s;
  }
  return { sampleRate: sr, length: n, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? L : R) };
}

test("V23-4: AbcMasterComparator captures A/B/C slots, computes loudness-matched trim & 24-band Bark spectral diff", () => {
  const cmp = new AbcMasterComparator();
  const sA = cmp.captureSlot("A", { label: "Warm", chain: { lowShelfDb: 2 }, buffer: mkToneBuf(150, 0.20) });
  const sB = cmp.captureSlot("B", { label: "Bright", chain: { airShelfDb: 3 }, buffer: mkToneBuf(3000, 0.40) });
  const sC = cmp.captureSlot("C", { label: "Balanced", chain: { lowShelfDb: 0 }, buffer: mkToneBuf(800, 0.25) });

  assert.equal(sA.barkEnergiesDb.length, 24);
  assert.equal(sB.barkEnergiesDb.length, 24);
  assert.equal(sC.barkEnergiesDb.length, 24);

  const applied = [];
  const selB = cmp.selectSlot("B", { applyChain: (c) => applied.push(c) });
  assert.equal(selB.activeSlot, "B");
  assert.ok(selB.loudnessTrimDb < 0, "Louder slot B should receive negative loudness-match trim vs A, got " + selB.loudnessTrimDb);
  assert.equal(applied.length, 1);

  const diff = cmp.computeBarkDiff("A", "B");
  assert.equal(diff.deltaDb.length, 24);
  assert.ok(diff.rmsDiffDb > 1.0, "Spectrally distinct A vs B should have RMS Bark diff > 1 dB");
  assert.ok(Number.isFinite(diff.lufsDelta));
});
