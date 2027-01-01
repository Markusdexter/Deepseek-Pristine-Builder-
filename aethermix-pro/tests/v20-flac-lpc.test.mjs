import test from "node:test";
import assert from "node:assert/strict";
import { encodeFlacInt, decodeFlac } from "../src/flac-codec.js";

test("V20-6: FLAC LPC encoder achieves bit-exact 16-bit & 24-bit round-trip and compresses harmonic audio smaller than FIXED-only", () => {
  const sr = 48000, N = 8192;
  const L16 = new Int32Array(N);
  const L24 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    // Rich multi-harmonic musical waveform where LPC outperforms FIXED
    const s = 0.35 * Math.sin(2 * Math.PI * 220 * i / sr)
      + 0.25 * Math.sin(2 * Math.PI * 660 * i / sr + 0.3)
      + 0.15 * Math.sin(2 * Math.PI * 1320 * i / sr + 0.9)
      + 0.10 * Math.sin(2 * Math.PI * 2640 * i / sr + 1.4);
    L16[i] = Math.round(s * 30000);
    L24[i] = Math.round(s * 7000000);
  }

  const flacFixed = encodeFlacInt([L16], sr, 16, { useLpc: false });
  const flacLpc = encodeFlacInt([L16], sr, 16, { useLpc: true });
  assert.ok(flacLpc.length <= flacFixed.length, "LPC (" + flacLpc.length + ") should be <= FIXED (" + flacFixed.length + ")");

  const dec16 = decodeFlac(flacLpc);
  for (let i = 0; i < N; i++) assert.equal(dec16.intChannels[0][i], L16[i], "16-bit LPC mismatch at " + i);

  const flac24 = encodeFlacInt([L24], sr, 24, { useLpc: true });
  const dec24 = decodeFlac(flac24);
  for (let i = 0; i < N; i++) assert.equal(dec24.intChannels[0][i], L24[i], "24-bit LPC mismatch at " + i);
});
