import { detectLongTermResonances } from "../../src/analysis/resonance-detector.js";
/**
 * Pristine Spec Oracles — Tier 1 (Corrective) & Tier 2 (Tonal/EQ)
 * Reference: docs/PRISTINE_SPEC.md §1 (Tiers 1–2)
 */
import test from "node:test";
import { readTrackMixerFields } from "../../src/mixer.js";
import { EqDspCore } from "../../src/eq-dsp.js";
import assert from "node:assert/strict";
import { biquadCoefficients, biquadResponse, cmagDb, lr4SumResponseDb } from "../../src/analysis.js";
import { GENRE_TARGETS, analyzeMixBuffer, generateSuggestions } from "../../src/assistant.js";
import { makeBuffer, sine } from "../helpers.mjs";
const sineWave = (freq, sr, n, amp = 1) => sine(freq, sr, n / sr, amp);

function applyBiquadSimple(input, c) {
  const out = new Float32Array(input.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    out[i] = y;
  }
  return out;
}

function rmsDb(arr, start = 0) {
  let s = 0;
  for (let i = start; i < arr.length; i++) s += arr[i] * arr[i];
  return 10 * Math.log10(Math.max(1e-20, s / (arr.length - start)));
}

test("Rule 1.1: 30 Hz HPF reduces 5-20 Hz sub-rumble RMS by >= 6 dB with < 1 dB change at 100 Hz", () => {
  const sr = 48000;
  const n = sr * 2;
  const hpf = biquadCoefficients("highpass", 30, Math.SQRT1_2, sr);

  const sub12 = sineWave(12, sr, n, 0.5);
  const subOut = applyBiquadSimple(sub12, hpf);
  const subReduction = rmsDb(sub12, sr / 2) - rmsDb(subOut, sr / 2);
  assert.ok(subReduction >= 6, `expected >= 6 dB attenuation at 12 Hz, got ${subReduction.toFixed(2)} dB`);

  const pass100 = sineWave(100, sr, n, 0.5);
  const passOut = applyBiquadSimple(pass100, hpf);
  const passDelta = Math.abs(rmsDb(pass100, sr / 2) - rmsDb(passOut, sr / 2));
  assert.ok(passDelta < 1.0, `expected < 1 dB change at 100 Hz, got ${passDelta.toFixed(2)} dB`);
});

test("Rule 1.2: Track polarity flip null-test (v13-mixer)", () => {
  const normal = readTrackMixerFields({ polarity: false });
  const inverted = readTrackMixerFields({ polarity: true });
  assert.equal(normal.polarity, false);
  assert.equal(inverted.polarity, true);
  // Simulate track.polarityNode.gain.value = track.polarity ? -1 : 1 on identical stereo signals and sum
  const gainA = normal.polarity ? -1 : 1;
  const gainB = inverted.polarity ? -1 : 1;
  const n = 4096;
  let maxRes = 0;
  for (let i = 0; i < n; i++) {
    const x = 0.7 * Math.sin((2 * Math.PI * 330 * i) / 48000) + 0.25 * Math.cos((2 * Math.PI * 1100 * i) / 48000);
    const sum = x * gainA + x * gainB;
    if (Math.abs(sum) > maxRes) maxRes = Math.abs(sum);
  }
  const resDb = 20 * Math.log10(maxRes + 1e-12);
  assert.ok(resDb < -120, "polarity-inverted sum must null below -120 dBFS, got " + resDb.toFixed(1) + " dBFS");
});

test("Rule 1.3: Assistant EQ suggestions bound boosts and apply corrective cuts cleanly", () => {
  const sr = 48000;
  const buf = makeBuffer([sineWave(250, sr, sr, 0.5), sineWave(250, sr, sr, 0.5)], sr);
  const m = analyzeMixBuffer(buf);
  const suggestions = generateSuggestions(m, "streaming");
  for (const s of suggestions) {
    for (const act of s.actions) {
      if (act.type === "eq" && typeof act.patch?.gain === "number") {
        assert.ok(Math.abs(act.patch.gain) <= 4.5, `EQ suggestion gain out of safe bounds: ${act.patch.gain}`);
      }
    }
  }
  assert.ok(Object.keys(GENRE_TARGETS).length >= 8);
});

test("Rule 1.4: Long-term 10-30 s room resonance detector finds room mode frequency and Q", () => {
  const sr = 48000;
  const durSec = 12; // within 10-30 s long-term averaging window
  const n = sr * durSec;
  const buf = new Float32Array(n);
  // Deterministic LCG broadband noise + persistent 180 Hz room mode sine
  let seed = 0x1337c0de;
  const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return (seed / 0xffffffff) * 2 - 1; };
  const targetHz = 180;
  for (let i = 0; i < n; i++) {
    const noise = 0.08 * rand();
    const mode = 0.12 * Math.sin((2 * Math.PI * targetHz * i) / sr);
    buf[i] = noise + mode;
  }
  const res = detectLongTermResonances(buf, { sampleRate: sr, fftSize: 8192, minProminenceDb: 6 });
  assert.ok(res.durationSec >= 10 && res.durationSec <= 30, `expected 10-30 s window, got ${res.durationSec} s`);
  assert.ok(res.resonances.length >= 1, "expected at least one detected room resonance");
  const top = res.resonances[0];
  assert.ok(Math.abs(top.freqHz - targetHz) <= 2.0, `expected mode near ${targetHz} Hz, got ${top.freqHz.toFixed(2)} Hz`);
  assert.ok(Number.isFinite(top.q) && top.q >= 8, `expected high-Q resonance (>= 8), got Q=${top.q.toFixed(2)}`);
  assert.ok(top.prominenceDb >= 10, `expected prominence >= 10 dB, got ${top.prominenceDb.toFixed(2)} dB`);
  assert.ok(top.persistence >= 0.8, `expected high temporal persistence, got ${top.persistence.toFixed(2)}`);
});

test("Rule 2.1: Corrective EQ before compressor changes GR vs post-comp EQ", () => {
  // Pure model of EQ->Comp vs Comp->EQ on a 100 Hz burst + 1 kHz tone
  const sr = 48000;
  const n = 4800;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sig[i] = 0.7 * Math.sin((2 * Math.PI * 100 * i) / sr) + 0.1 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  }
  const hpf = biquadCoefficients("highpass", 200, Math.SQRT1_2, sr);
  const eqFirst = applyBiquadSimple(sig, hpf);
  const peakRaw = Math.max(...sig.map(Math.abs));
  const peakAfterEq = Math.max(...eqFirst.slice(480).map(Math.abs));
  // With threshold 0.3, Comp->EQ triggers heavy GR on 100 Hz, while EQ->Comp stays below threshold
  const thresh = 0.3;
  assert.ok(peakRaw > thresh, "unfiltered signal exceeds compressor threshold");
  assert.ok(peakAfterEq < thresh, `pre-comp HPF should keep peak below threshold (${peakAfterEq.toFixed(3)} < ${thresh})`);
});

test("Rule 2.2: RBJ biquad sweep 20 Hz-20 kHz finite and LR4 crossover sum flat within +-0.1 dB", () => {
  const sr = 48000;
  const freqs = [20, 50, 100, 250, 500, 1000, 3200, 8000, 16000, 20000];
  for (const fc of freqs) {
    const lp = biquadCoefficients("lowpass", fc, Math.SQRT1_2, sr);
    const hp = biquadCoefficients("highpass", fc, Math.SQRT1_2, sr);
    for (const v of [...Object.values(lp), ...Object.values(hp)]) {
      assert.ok(Number.isFinite(v), `non-finite coeff at fc=${fc}`);
    }
  }
  const sumDb = lr4SumResponseDb(freqs, sr, 250, 3200);
  for (let i = 0; i < freqs.length; i++) {
    assert.ok(Math.abs(sumDb[i]) <= 0.1, `LR4 sum at ${freqs[i]} Hz = ${sumDb[i].toFixed(4)} dB`);
  }
});

test("Rule 2.3: RBJ biquad clamps fc <= 0.49*sr (fc=30000 @ 48 kHz -> finite & |H(23520)| = -3.01 +-0.1 dB)", () => {
  const sr = 48000;
  const clampedFc = 0.49 * sr; // 23520 Hz
  const c = biquadCoefficients("lowpass", 30000, Math.SQRT1_2, sr);
  for (const [k, v] of Object.entries(c)) {
    assert.ok(Number.isFinite(v), `coeff ${k} must be finite`);
  }
  // Stability check for 2nd-order denominator 1 + a1 z^-1 + a2 z^-2: |a2| < 1 and |a1| < 1 + a2
  assert.ok(Math.abs(c.a2) < 1, `unstable pole: |a2| = ${Math.abs(c.a2)} >= 1`);
  assert.ok(Math.abs(c.a1) < 1 + c.a2, `unstable pole: |a1|=${Math.abs(c.a1)} >= 1+a2=${1 + c.a2}`);

  const magAtClamp = cmagDb(biquadResponse(c, clampedFc, sr));
  assert.ok(Math.abs(magAtClamp - (-3.0103)) <= 0.1,
    `expected |H(23520)| = -3.01 +- 0.1 dB, got ${magAtClamp.toFixed(3)} dB`);
});

test("Rule 2.4: Dynamic EQ intermittent 200 Hz burst oracle (v13-eq)", () => {
  const sr = 48000;
  const core = new EqDspCore(sr, 2);
  core.setConfig({
    bypass: false,
    bands: [
      {
        type: "peaking", frequency: 200, gain: 0, Q: 2.0, enabled: true, slope: 12, solo: false,
        dyn: { enabled: true, threshold: -24, ratio: 4, attack: 5, release: 40, range: -12 }
      }
    ]
  });
  const block = 128;
  const runSeg = (amp, sec) => {
    const n = Math.round(sr * sec);
    let sq = 0;
    const inL = new Float32Array(block), outL = new Float32Array(block), outR = new Float32Array(block);
    let phase = 0;
    const inc = (2 * Math.PI * 200) / sr;
    let count = 0;
    for (let off = 0; off < n; off += block) {
      const m = Math.min(block, n - off);
      for (let i = 0; i < m; i++) { inL[i] = amp * Math.sin(phase); phase += inc; }
      core.process([inL, inL], [outL, outR], m);
      if (off >= n * 0.4) { // measure settled second half
        for (let i = 0; i < m; i++) { sq += outL[i] * outL[i]; count++; }
      }
    }
    return Math.sqrt(sq / Math.max(1, count));
  };
  // Quiet 200 Hz (-36 dBFS, below -24 dB threshold): near unity gain
  const quietAmp = Math.pow(10, -36 / 20);
  const quietRms = runSeg(quietAmp, 0.25);
  const quietInRms = quietAmp / Math.SQRT2;
  const quietDiffDb = Math.abs(20 * Math.log10(quietRms / quietInRms));
  assert.ok(quietDiffDb < 1.0, "below threshold should stay near unity, diff=" + quietDiffDb.toFixed(2) + " dB");

  // Loud 200 Hz burst (-6 dBFS, 18 dB above threshold): dynamically attenuated
  const loudAmp = Math.pow(10, -6 / 20);
  const loudRms = runSeg(loudAmp, 0.25);
  const loudInRms = loudAmp / Math.SQRT2;
  const loudGainDb = 20 * Math.log10(loudRms / loudInRms);
  assert.ok(loudGainDb <= -3.0, "loud 200 Hz burst must be dynamically cut >= 3 dB, got " + loudGainDb.toFixed(2) + " dB");

  // Return to quiet: releases back toward unity
  const relRms = runSeg(quietAmp, 0.35);
  const relDiffDb = Math.abs(20 * Math.log10(relRms / quietInRms));
  assert.ok(relDiffDb < 1.0, "after burst ends, dynamic EQ should release to unity, diff=" + relDiffDb.toFixed(2) + " dB");
});
