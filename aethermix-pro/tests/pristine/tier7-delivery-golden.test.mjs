/**
 * Pristine Spec Oracles — Tier 7 (Delivery), Golden Curves & Numerical Discipline
 * Reference: docs/PRISTINE_SPEC.md §1 (Tier 7), §2, §3
 */
import test from "node:test";
import assert from "node:assert/strict";
import { encodeWavArrayBuffer, normalizeAndVerifyBuffer } from "../../src/exporter.js";
import { LUFSMeter } from "../../src/metering.js";
import { averagePowerSpectrum } from "../../src/analysis.js";
import { GENRE_TARGETS, genreTargetCurve } from "../../src/assistant.js";
import { makeBuffer, sine } from "../helpers.mjs";
const sineWave = (freq, sr, n, amp = 1) => sine(freq, sr, n / sr, amp);

function decode16BitMono(wav) {
  const view = new DataView(wav);
  const frames = (wav.byteLength - 44) / 2;
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = view.getInt16(44 + i * 2, true) / 32767;
  return out;
}

test("Rule 7.1a: 16-bit TPDF dither suppresses quantization distortion sidebands >= 10 dB on -80 dBFS sine", () => {
  const sr = 48000;
  const n = 65536;
  const amp = Math.pow(10, -80 / 20);
  const s = sineWave(997, sr, n, amp);
  const buf = makeBuffer([s], sr);

  const noDither = decode16BitMono(encodeWavArrayBuffer(buf, 16, "none"));
  const withTpdf = decode16BitMono(encodeWavArrayBuffer(buf, 16, "tpdf"));

  // Measure peak spurious harmonic distortion (3rd harmonic ~2991 Hz)
  const harmonicPeakDb = (arr, targetHz) => {
    const { power, binHz } = averagePowerSpectrum(makeBuffer([arr], sr), 8192);
    const k = Math.round(targetHz / binHz);
    let pk = 0;
    for (let i = Math.max(1, k - 2); i <= Math.min(power.length - 1, k + 2); i++) {
      if (power[i] > pk) pk = power[i];
    }
    return 10 * Math.log10(Math.max(1e-20, pk));
  };

  const h3NoDither = harmonicPeakDb(noDither, 2991);
  const h3Tpdf = harmonicPeakDb(withTpdf, 2991);
  assert.ok(h3NoDither - h3Tpdf >= 10,
    `expected >= 10 dB distortion sideband reduction with TPDF (noDither=${h3NoDither.toFixed(1)}, tpdf=${h3Tpdf.toFixed(1)})`);
});

test("Rule 7.1b: Noise shaping is ONLY legal at sampleRate >= 44100 Hz (falls back to TPDF at 22050 Hz)", () => {
  const sr = 22050;
  const n = 16384;
  const silence = new Float32Array(n);
  const buf = makeBuffer([silence], sr);

  const shapedAtLowSr = decode16BitMono(encodeWavArrayBuffer(buf, 16, "noise-shaped"));
  const tpdfAtLowSr = decode16BitMono(encodeWavArrayBuffer(buf, 16, "tpdf"));

  // If noise shaping ran at 22050 Hz, HF (7-10.5 kHz) noise power would be ~6-9 dB higher than flat TPDF
  const hfPowerDb = (arr) => {
    const { power, binHz } = averagePowerSpectrum(makeBuffer([arr], sr), 2048);
    let s = 0;
    for (let k = 1; k < power.length; k++) {
      const f = k * binHz;
      if (f >= 7000 && f <= 10500) s += power[k];
    }
    return 10 * Math.log10(Math.max(1e-20, s));
  };

  const diffDb = Math.abs(hfPowerDb(shapedAtLowSr) - hfPowerDb(tpdfAtLowSr));
  assert.ok(diffDb < 2.0,
    `noise shaping must be disabled below 44.1 kHz (HF diff vs TPDF = ${diffDb.toFixed(2)} dB, expected < 2 dB)`);
});

test("Rule 7.2 & 7.3: True-peak ceiling <= -1.0 dBTP across 10 test signals & -14 +-1 LUFS streaming target", () => {
  const sr = 48000;
  const n = sr * 2;
  const signals = [
    [440, 0.5], [997, 0.9], [100, 0.7], [3000, 0.4], [8000, 0.8],
    [200, 0.25], [1500, 0.6], [6000, 0.3], [60, 0.85], [1000, 0.15]
  ];
  for (const [freq, amp] of signals) {
    const ch = sineWave(freq, sr, n, amp);
    const res = normalizeAndVerifyBuffer(makeBuffer([ch, new Float32Array(ch)], sr), {
      normalize: true,
      targetLUFS: -14,
      ceilingDb: -1.0
    });
    assert.ok(res.verifiedTruePeakDb <= -0.95,
      `signal ${freq} Hz exceeded -1.0 dBTP ceiling: ${res.verifiedTruePeakDb.toFixed(3)} dBTP`);
    if (res.ceilingTrimDb === 0) {
      assert.ok(Math.abs(res.finalLUFS - (-14)) <= 1.0,
        `signal ${freq} Hz LUFS out of target: ${res.finalLUFS.toFixed(2)}`);
    }
  }

  // BS.1770-4 calibration check: 1 kHz mono sine at -23 dBFS RMS -> -23.0 +- 0.15 LUFS
  const calAmp = Math.pow(10, -23 / 20) * Math.SQRT2;
  const cal = sineWave(1000, sr, sr * 2, calAmp);
  const meter = new LUFSMeter(sr);
  const monoCal = meter.analyzeBuffer(makeBuffer([cal], sr));
  assert.ok(Math.abs(monoCal.integratedLUFS - (-23.0)) <= 0.15,
    `1 kHz mono -23 dBFS RMS should read -23.0 +- 0.15 LUFS, got ${monoCal.integratedLUFS.toFixed(3)}`);
});

test("Golden Curves: Modern_Electronic & Audiophile_Acoustic integrated into GENRE_TARGETS + Bark scale", async () => {
  const { GOLDEN_CURVES, hzToBark, barkBandEnergies } = await import("../../src/golden-curves.js");
  assert.ok(GOLDEN_CURVES.Modern_Electronic, "Modern_Electronic golden curve present");
  assert.ok(GOLDEN_CURVES.Audiophile_Acoustic, "Audiophile_Acoustic golden curve present");
  assert.equal(GOLDEN_CURVES.Modern_Electronic.barkTarget.length, 24);
  assert.equal(GOLDEN_CURVES.Audiophile_Acoustic.barkTarget.length, 24);

  // Zwicker-Terhardt formula verification: z(1000 Hz) ~= 8.51 Bark
  const z1k = hzToBark(1000);
  assert.ok(Math.abs(z1k - 8.51) < 0.05, `expected z(1000) ~= 8.51 Bark, got ${z1k.toFixed(3)}`);

  // Existing 8 targets preserved + 2 golden curve targets registered
  for (const k of ["pop", "edm", "hiphop", "rock", "acoustic", "podcast", "lofi", "streaming"]) {
    assert.ok(GENRE_TARGETS[k], `existing target ${k} must remain intact`);
  }
  assert.ok(GENRE_TARGETS.modern_electronic, "modern_electronic registered in GENRE_TARGETS");
  assert.ok(GENRE_TARGETS.audiophile_acoustic, "audiophile_acoustic registered in GENRE_TARGETS");
  assert.equal(GENRE_TARGETS.modern_electronic.lufs, -9.0);
  assert.equal(GENRE_TARGETS.audiophile_acoustic.lufs, -14.0);

  const curve = genreTargetCurve("modern_electronic");
  assert.ok(curve.length > 20 && curve.every(Number.isFinite));

  const sr = 48000;
  const { power, binHz } = averagePowerSpectrum(makeBuffer([sineWave(1000, sr, 8192, 0.5)], sr), 4096);
  const barkDb = barkBandEnergies(power, binHz);
  assert.equal(barkDb.length, 24);
});

test("Rule N.1: Kahan compensated summation keeps error < 0.01% over 1e6 float32 samples of 0.1", async () => {
  const { kahanSum } = await import("../../src/pristine-dsp.js");
  const n = 1_000_000;
  const arr = new Float32Array(n).fill(0.1);
  const expected = arr[0] * n;
  const sum = kahanSum(arr);
  const relErrPct = (Math.abs(sum - expected) / expected) * 100;
  assert.ok(relErrPct < 0.01, `Kahan sum relative error ${relErrPct}% >= 0.01%`);
});
