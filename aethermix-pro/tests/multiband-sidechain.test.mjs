import test from "node:test";
import assert from "node:assert/strict";
import { MultibandSidechainKernel, SIDECHAIN_SOURCES } from "../src/dsp/multiband-sidechain.js";

test("MultibandSidechainKernel: EXT mode responds to external key even with silence on high band", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.35);
  const L = new Float32Array(n), R = new Float32Array(n);
  const extL = new Float32Array(n), extR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // Only quiet bass on main; loud external key
    const bass = 0.08 * Math.sin((2 * Math.PI * 75 * i) / sr);
    L[i] = bass; R[i] = bass;
    const key = 0.8 * Math.sin((2 * Math.PI * 90 * i) / sr);
    extL[i] = key; extR[i] = key;
  }
  const mb = new MultibandSidechainKernel(sr);
  mb.setParams({
    bands: [
      { thresholdDb: -20, ratio: 10, kneeDb: 0, attackMs: 3, releaseMs: 60, sidechainSource: SIDECHAIN_SOURCES.EXT },
      { thresholdDb: 0, ratio: 1, sidechainSource: SIDECHAIN_SOURCES.BAND },
      { thresholdDb: 0, ratio: 1, sidechainSource: SIDECHAIN_SOURCES.BAND },
    ],
  });
  for (let off = 0; off < n; off += 128) {
    const len = Math.min(128, n - off);
    mb.process([L.subarray(off, off + len), R.subarray(off, off + len)], len, [extL.subarray(off, off + len), extR.subarray(off, off + len)]);
  }
  const gr = mb.getBandGainReductionDb();
  assert.ok(gr[0] < -8, `expected heavy EXT ducking on low band, got ${gr[0].toFixed(2)} dB`);
});

test("MultibandSidechainKernel: upward compression mode (Algo #94) lifts quiet signals without crushing loud peaks", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.3);
  const runLevel = (amp) => {
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = amp * Math.sin((2 * Math.PI * 500 * i) / sr);
      L[i] = s; R[i] = s;
    }
    const mb = new MultibandSidechainKernel(sr);
    mb.setParams({
      bands: [
        { thresholdDb: 0, ratio: 1 },
        { thresholdDb: -20, ratio: 3, kneeDb: 4, attackMs: 5, releaseMs: 60, mode: "upward", maxUpwardBoostDb: 12 },
        { thresholdDb: 0, ratio: 1 },
      ],
    });
    for (let off = 0; off < n; off += 128) {
      const len = Math.min(128, n - off);
      mb.process([L.subarray(off, off + len), R.subarray(off, off + len)], len);
    }
    let sq = 0;
    for (let i = n / 2; i < n; i++) sq += L[i] * L[i];
    return 10 * Math.log10(sq / (n / 2) + 1e-24);
  };

  const quietInDb = 20 * Math.log10(0.02 / Math.SQRT2); // ~ -37 dBFS
  const quietOutDb = runLevel(0.02);
  const loudInDb = 20 * Math.log10(0.5 / Math.SQRT2);   // ~ -9 dBFS (above -20 dB threshold)
  const loudOutDb = runLevel(0.5);

  assert.ok(quietOutDb - quietInDb >= 5.0, `upward mode should lift quiet signal >= 5 dB, got ${(quietOutDb - quietInDb).toFixed(2)} dB`);
  assert.ok(Math.abs(loudOutDb - loudInDb) <= 0.8, `upward mode should leave above-threshold loud signal untouched, delta=${(loudOutDb - loudInDb).toFixed(2)} dB`);
});

test("MultibandSidechainKernel: bypass is sample-identical (Algo #100)", () => {
  const sr = 48000;
  const mb = new MultibandSidechainKernel(sr);
  mb.setParams({ bypass: true });
  const L = new Float32Array(256), R = new Float32Array(256);
  for (let i = 0; i < 256; i++) { L[i] = Math.sin(0.07 * i); R[i] = Math.cos(0.11 * i); }
  const L0 = L.slice(), R0 = R.slice();
  mb.process([L, R], 256);
  for (let i = 0; i < 256; i++) {
    assert.equal(L[i], L0[i]);
    assert.equal(R[i], R0[i]);
  }
});
