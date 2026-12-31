/**
 * AetherMix Pro v1.7 Milestone 3 (V17-3) — Interactive Multi-Band Dynamic EQ Overlay Helpers Tests
 *   - Decaying Peak-Hold Spectrum Tracker
 *   - 4.5 dB/oct Spectral Tilt Calibration (pink-noise flat reference)
 *   - Analytic Pre-EQ Ghost Spectrum reconstruction
 *   - Dynamic EQ Band Gain-Reduction Overlay telemetry
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  PeakHoldSpectrumTracker,
  applySpectralTiltDb,
  computePreEqSpectrumDb,
  computeDynamicBandOverlay,
} from "../src/eq-overlay-helpers.js";
import { eqResponseDb } from "../src/eq-dsp.js";

test("v1.7 M3 (V17-3): PeakHoldSpectrumTracker holds peaks then decays smoothly and resets", () => {
  const tracker = new PeakHoldSpectrumTracker(4, { holdMs: 500, decayDbPerSec: 12 });
  tracker.update(new Float32Array([-20, -10, -30, -40]), 0);
  assert.deepEqual([...tracker.peaks], [-20, -10, -30, -40]);

  // Within holdMs (300 ms): peak must stay locked at -10 dB even when input drops to -60 dB
  tracker.update(new Float32Array([-60, -60, -60, -60]), 300);
  assert.equal(tracker.peaks[1], -10);

  // After holdMs + 1000 ms (at t = 1500 ms): decays by ~12 dB from -10 -> -22 dB
  tracker.update(new Float32Array([-60, -60, -60, -60]), 1500);
  assert.ok(tracker.peaks[1] < -18 && tracker.peaks[1] > -26, `expected decay near -22 dB, got ${tracker.peaks[1]}`);

  // Reset clears peaks to floor
  tracker.reset();
  assert.ok(tracker.peaks[1] <= -120);
});

test("v1.7 M3 (V17-3): applySpectralTiltDb applies exact 4.5 dB/oct tilt around 1 kHz pivot", () => {
  const freqs = new Float32Array([250, 500, 1000, 2000, 4000]);
  const flat = new Float32Array([-30, -30, -30, -30, -30]);
  const tilted = applySpectralTiltDb(flat, freqs, 4.5, 1000);

  assert.ok(Math.abs(tilted[0] - (-39.0)) < 1e-5, `250 Hz should be -39 dB, got ${tilted[0]}`);
  assert.ok(Math.abs(tilted[1] - (-34.5)) < 1e-5, `500 Hz should be -34.5 dB, got ${tilted[1]}`);
  assert.ok(Math.abs(tilted[2] - (-30.0)) < 1e-5, `1000 Hz pivot should be -30 dB, got ${tilted[2]}`);
  assert.ok(Math.abs(tilted[3] - (-25.5)) < 1e-5, `2000 Hz should be -25.5 dB, got ${tilted[3]}`);
  assert.ok(Math.abs(tilted[4] - (-21.0)) < 1e-5, `4000 Hz should be -21 dB, got ${tilted[4]}`);
});

test("v1.7 M3 (V17-3): computePreEqSpectrumDb reconstructs Pre-EQ spectrum by inverting eqResponseDb", () => {
  const sr = 48000;
  const bands = [{ type: "peaking", frequency: 1000, gain: 6, Q: 1.4, enabled: true }];
  const freqs = new Float32Array([100, 500, 1000, 4000]);
  const preTrue = new Float32Array([-24, -24, -24, -24]);
  const post = new Float32Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    post[i] = preTrue[i] + eqResponseDb({ bypass: false, bands }, freqs[i], sr);
  }

  const preEst = computePreEqSpectrumDb(post, freqs, bands, sr);
  for (let i = 0; i < freqs.length; i++) {
    assert.ok(Math.abs(preEst[i] - preTrue[i]) < 1e-5, `bin ${i} mismatch: ${preEst[i]} vs ${preTrue[i]}`);
  }
});

test("v1.7 M3 (V17-3): computeDynamicBandOverlay computes live GR fill and direction", () => {
  const band = { gain: 2.0, enabled: true, dyn: { enabled: true, threshold: -18, range: -6 } };
  const ov = computeDynamicBandOverlay(band, -3.5);
  assert.equal(ov.active, true);
  assert.equal(ov.staticGainDb, 2.0);
  assert.equal(ov.liveGainDb, -1.5);
  assert.equal(ov.deltaDb, -3.5);
  assert.equal(ov.direction, "cut");
});
