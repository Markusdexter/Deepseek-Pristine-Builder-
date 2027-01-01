import test from "node:test";
import assert from "node:assert/strict";
import { BlindABTransportAdapter } from "../src/analysis/bark-ref-match.js";

test("V22-6: BlindABTransportAdapter drives real-time dual-buffer Reference A/B transport with hidden mapping & loudness match", () => {
  const calls = [];
  const fakeReference = {
    buffer: { duration: 10 },
    levelMatch: false,
    monitor: "A",
    setMonitor(m) { this.monitor = m; calls.push(m); },
    toggleAB() { const n = this.monitor === "A" ? "B" : "A"; this.setMonitor(n); return n; },
  };
  const adapter = new BlindABTransportAdapter(fakeReference, { seed: 99 });
  const r = adapter.startBlindRound();
  assert.equal(fakeReference.levelMatch, true, "Loudness matching must be enabled for blind A/B");
  assert.equal(r.activeSlot, "A");

  adapter.auditionSlot("A");
  const monA = fakeReference.monitor;
  adapter.auditionSlot("B");
  const monB = fakeReference.monitor;
  assert.notEqual(monA, monB, "Auditioning Slot A vs Slot B must switch underlying A/B transport source");

  const rev = adapter.revealAndVote("A");
  assert.ok(rev.record.preferredSource === "mix" || rev.record.preferredSource === "ref");
  assert.equal(rev.summary.rounds, 1);
  assert.ok(calls.length >= 2);
});
