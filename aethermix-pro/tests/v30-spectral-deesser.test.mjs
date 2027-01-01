import test from "node:test";
import assert from "node:assert/strict";
import { applySpectralDeesser } from "../src/dsp/spectral-deesser.js";

function rmsDb(a, start = 0, end = a.length) {
  let s = 0;
  for (let i = start; i < end; i++) s += a[i] * a[i];
  return 10 * Math.log10(Math.max(1e-15, s / Math.max(1, end - start)));
}

test("V30-2: applySpectralDeesser tames harsh 7 kHz sibilance by >= 5 dB while preserving 440 Hz vocal body within 0.5 dB", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.5);
  // First 250ms: pure 440 Hz warm vocal body; Second 250ms: harsh 7 kHz 'S' sibilance burst
  const sig = new Float32Array(n);
  const mid = n >> 1;
  for (let i = 0; i < mid; i++) sig[i] = 0.25 * Math.sin(2 * Math.PI * 440 * i / sr);
  for (let i = mid; i < n; i++) sig[i] = 0.35 * Math.sin(2 * Math.PI * 7200 * i / sr);

  const res = applySpectralDeesser(sig, sr, { bandLoHz: 4500, bandHiHz: 10500, thresholdDb: -26, ratio: 8, maxReductionDb: 12 });
  assert.equal(res.output.length, n);
  assert.ok(res.maxGainReductionDb >= 5.0, `Expected >= 5 dB GR on sibilance, got ${res.maxGainReductionDb.toFixed(2)} dB`);

  // 440 Hz body (first half) preserved within 0.5 dB
  const bodyLoss = Math.abs(rmsDb(res.output, 1000, mid - 1000) - rmsDb(sig, 1000, mid - 1000));
  assert.ok(bodyLoss < 0.5, `Vocal body altered by ${bodyLoss.toFixed(2)} dB`);

  // 7.2 kHz sibilance (second half) attenuated >= 5 dB
  const sibAtten = rmsDb(sig, mid + 2000, n - 1000) - rmsDb(res.output, mid + 2000, n - 1000);
  assert.ok(sibAtten >= 5.0, `Expected >= 5 dB sibilance attenuation, got ${sibAtten.toFixed(2)} dB`);
});
