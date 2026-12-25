/** v1.3 analysis stream — DOM-free tests for the new analysis modules. */
import test from "node:test";
import assert from "node:assert/strict";
import { makeBuffer, sine } from "./helpers.mjs";
import {
  bufferLike, crestFactor, spectralCentroid, spectralFlatness, stftMagnitudes, averagePowerFromStft,
  dcOffset, detectClipping, truePeakScan, criticalBands, hzToBark, barkToHz, hzToErbRate, erbRateToHz,
  bandEnergiesFromPower, rmsDb
} from "../src/analysis/dsp-core.js";
import { analyzeRhythm } from "../src/analysis/rhythm.js";
import { analyzeWholeFile, loudnessHistory, lowEndMonoCheck, stereoWidthPerBand } from "../src/analysis/offline-analysis.js";
import { computeSpectrogram, spectrogramPeakFrequency, colormapLut } from "../src/analysis/spectrogram.js";
import { analyzeMasking, bandOverlap, compareProfiles, trackBandProfile, mergeConflictRanges } from "../src/analysis/masking.js";
import {
  buildSmartSuggestions, rankSuggestions, gainStagingSuggestions, proposeMasterChain, PLATFORM_TARGETS
} from "../src/analysis/smart-assistant.js";
import { averageSpectra, loudnessMatchedSpectrum, differenceReport, MultiReferenceSet, encodeReferenceRecord, decodeReferenceRecord } from "../src/analysis/reference-plus.js";

const SR = 48000;

function noise(n, seed = 1, amp = 0.5) {
  let s = seed;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    x[i] = amp * ((s / 4294967296) * 2 - 1);
  }
  return x;
}

function tones(freqs, seconds = 3, amp = 0.3, sr = SR, phaseR = 0) {
  const n = Math.round(sr * seconds);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const f of freqs) v += amp * Math.sin((2 * Math.PI * f * i) / sr);
    L[i] = v;
    let w = 0;
    for (const f of freqs) w += amp * Math.sin((2 * Math.PI * f * i) / sr + phaseR);
    R[i] = w;
  }
  return bufferLike([L, R], sr);
}

function clickTrack(bpm, seconds = 12, sr = 44100) {
  const n = sr * seconds;
  const x = new Float32Array(n);
  const per = (60 / bpm) * sr;
  let k = 0;
  for (let t = 0; t < n; t += per, k++) {
    const start = Math.round(t);
    for (let i = 0; i < Math.round(sr * 0.03) && start + i < n; i++) {
      x[start + i] += Math.sin((2 * Math.PI * 1000 * i) / sr) * Math.exp(-i / (sr * 0.005)) * (k % 2 ? 0.6 : 0.9);
    }
  }
  return x;
}

/* ---------------- DSP core ---------------- */

test("crest factor of a sine wave is 3.01 dB", () => {
  const x = sine(997, SR, 2, 0.7);
  const c = crestFactor(makeBuffer([x, x], SR));
  assert.ok(Math.abs(c - 3.0103) < 0.01, "crest=" + c);
});

test("crest factor of a square wave is 0 dB", () => {
  const n = SR;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin((2 * Math.PI * 100 * i) / SR) >= 0 ? 0.5 : -0.5;
  assert.ok(Math.abs(crestFactor(makeBuffer([x], SR))) < 0.01);
});

test("RMS of a full-scale sine is -3.01 dBFS", () => {
  const r = rmsDb(makeBuffer([sine(440, SR, 1, 1)], SR));
  assert.ok(Math.abs(r.db + 3.0103) < 0.01, "rms=" + r.db);
});

test("spectral centroid of a pure tone lies at the tone frequency", () => {
  for (const f of [250, 1000, 4000]) {
    const st = stftMagnitudes(sine(f, SR, 2, 0.5), SR, { fftSize: 8192, hop: 4096 });
    const c = spectralCentroid(st.mags[2], st.binHz);
    assert.ok(Math.abs(c - f) / f < 0.02, f + " -> " + c);
  }
});

test("spectral centroid of two equal tones lies between them", () => {
  const a = sine(1000, SR, 2, 0.4);
  const b = sine(3000, SR, 2, 0.4);
  const x = a.map((v, i) => v + b[i]);
  const st = stftMagnitudes(x, SR, { fftSize: 8192, hop: 4096 });
  const c = spectralCentroid(st.mags[2], st.binHz);
  assert.ok(c > 1700 && c < 2300, "centroid=" + c);
});

test("spectral flatness: tone is near 0, white noise is high", () => {
  const tone = stftMagnitudes(sine(1000, SR, 2, 0.5), SR, { fftSize: 4096, hop: 2048 });
  const nz = stftMagnitudes(noise(SR * 2), SR, { fftSize: 4096, hop: 2048 });
  const ft = spectralFlatness(averagePowerFromStft(tone), tone.binHz);
  const fn = spectralFlatness(averagePowerFromStft(nz), nz.binHz);
  assert.ok(ft < 0.01, "tone flatness " + ft);
  assert.ok(fn > 0.4, "noise flatness " + fn);
});

test("DC offset and clipping detection", () => {
  const x = sine(200, SR, 1, 0.5);
  for (let i = 0; i < x.length; i++) x[i] += 0.05;
  const dc = dcOffset(makeBuffer([x], SR));
  assert.ok(Math.abs(dc.maxAbs - 0.05) < 0.001, "dc=" + dc.maxAbs);
  const y = sine(100, SR, 1, 1.5).map((v) => Math.max(-1, Math.min(1, v)));
  const clip = detectClipping(makeBuffer([y], SR));
  assert.ok(clip.clippedSamples > 1000, "clipped=" + clip.clippedSamples);
  // 100 Hz for 1 s: each half-cycle produces one clipped flat-top run.
  assert.ok(clip.runs >= 190 && clip.runs <= 210, "runs=" + clip.runs);
});

test("true-peak scan finds inter-sample peaks of an fs/4 sine at 45 degrees", () => {
  const n = 4800;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.9 * Math.sin((Math.PI / 2) * i + Math.PI / 4);
  const r = truePeakScan(x, 0);
  assert.ok(Math.abs(r.truePeak - 0.9) < 0.02, "tp=" + r.truePeak);
  assert.ok(r.samplePeakDb < r.truePeakDb - 2.5, "sample peak should be ~3 dB lower");
  const hot = x.map((v) => v * 1.2);
  const r2 = truePeakScan(hot, 0);
  assert.ok(r2.interSampleOvers > 0, "ISP overs expected");
});

test("Bark and ERB scales round-trip and critical bands cover 20 Hz - 20 kHz", () => {
  for (const f of [50, 200, 1000, 5000, 12000]) {
    assert.ok(Math.abs(barkToHz(hzToBark(f)) - f) < 0.5);
    assert.ok(Math.abs(erbRateToHz(hzToErbRate(f)) - f) < 0.5);
  }
  const bark = criticalBands("bark");
  assert.equal(bark.count, 24);
  assert.equal(bark.edges[0], 20);
  assert.equal(bark.edges[24], 20000);
  for (let i = 1; i <= bark.count; i++) assert.ok(bark.edges[i] > bark.edges[i - 1]);
  const erb = criticalBands("erb");
  assert.equal(erb.count, 40);
});

test("critical-band integration puts a 1 kHz tone in the band containing 1 kHz", () => {
  const st = stftMagnitudes(sine(1000, SR, 2, 0.5), SR, { fftSize: 4096, hop: 2048 });
  const bands = criticalBands("bark");
  const e = bandEnergiesFromPower(averagePowerFromStft(st), st.binHz, bands);
  let best = 0;
  for (let b = 1; b < bands.count; b++) if (e[b] > e[best]) best = b;
  assert.ok(bands.edges[best] <= 1000 && bands.edges[best + 1] >= 1000);
});

/* ---------------- Rhythm ---------------- */

test("tempo estimation on synthetic click tracks is within ±1 BPM", () => {
  for (const bpm of [75, 90, 100, 120, 128, 140, 160, 180]) {
    const r = analyzeRhythm(clickTrack(bpm), 44100);
    assert.ok(Math.abs(r.bpm - bpm) <= 1, bpm + " -> " + r.bpm);
  }
});

test("onset detection counts the clicks of a 120 BPM click track", () => {
  const r = analyzeRhythm(clickTrack(120, 12), 44100);
  assert.ok(r.onsetCount >= 21 && r.onsetCount <= 25, "onsets=" + r.onsetCount);
});

/* ---------------- Whole-file analysis ---------------- */

test("whole-file analysis reports consistent loudness, crest and history", () => {
  const buf = makeBuffer([sine(440, SR, 6, 0.5), sine(440, SR, 6, 0.5)], SR);
  const r = analyzeWholeFile(buf, { name: "sine" });
  assert.ok(Math.abs(r.levels.crestDb - 3.0103) < 0.01);
  assert.ok(r.loudness.integratedLUFS < 0 && r.loudness.integratedLUFS > -20);
  assert.ok(r.loudness.history.shortTerm.length > 40);
  assert.ok(Math.abs(r.spectrum.centroidHz - 440) / 440 < 0.05, "centroid " + r.spectrum.centroidHz);
  assert.ok(r.stereo.correlation > 0.999);
  assert.equal(r.stereo.widthPerBand.length, 24);
  assert.ok(Math.abs(r.levels.plrDb - (r.levels.truePeakDb - r.loudness.integratedLUFS)) < 1e-9);
});

test("loudness history follows a level step", () => {
  const n = SR * 8;
  const x = sine(1000, SR, 8, 0.5);
  for (let i = n / 2; i < n; i++) x[i] *= 0.1; // -20 dB step
  const h = loudnessHistory(makeBuffer([x, x], SR));
  const early = h.shortTerm[Math.floor(h.shortTerm.length * 0.45)];
  const late = h.shortTerm[h.shortTerm.length - 1];
  assert.ok(early - late > 17 && early - late < 23, "drop=" + (early - late));
});

test("low-end mono check flags wide bass and passes mono bass", () => {
  const mono = tones([60, 80], 2, 0.3);
  assert.equal(lowEndMonoCheck(mono).verdict, "mono-compatible");
  const wide = tones([60, 80], 2, 0.3, SR, Math.PI); // inverted right channel
  const w = lowEndMonoCheck(wide);
  assert.ok(w.lowCorrelation < 0, "corr=" + w.lowCorrelation);
  assert.notEqual(w.verdict, "mono-compatible");
  const width = stereoWidthPerBand(wide);
  assert.ok(width[0].width > 0.9);
});

/* ---------------- Spectrogram ---------------- */

test("spectrogram places tones on the correct log-frequency rows", () => {
  const n = SR * 4;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    x[i] = 0.5 * Math.sin(2 * Math.PI * (t < 2 ? 440 : 3000) * t);
  }
  const s = computeSpectrogram(bufferLike([x, x], SR));
  assert.equal(s.data.length, s.columns * s.rows);
  const p1 = spectrogramPeakFrequency(s, Math.floor(s.columns * 0.25));
  const p2 = spectrogramPeakFrequency(s, Math.floor(s.columns * 0.75));
  assert.ok(Math.abs(p1 - 440) / 440 < 0.03, "p1=" + p1);
  assert.ok(Math.abs(p2 - 3000) / 3000 < 0.03, "p2=" + p2);
  const lut = colormapLut("magma");
  assert.equal(lut.length, 768);
  assert.ok(lut[765] > 200 && lut[0] < 10);
});

/* ---------------- Masking ---------------- */

test("masking overlap math: equal levels overlap fully, distant levels do not", () => {
  assert.equal(bandOverlap(-20, -20), 1);
  assert.equal(bandOverlap(-20, -38), 0);
  assert.ok(Math.abs(bandOverlap(-20, -29) - 0.5) < 1e-9);
  assert.equal(bandOverlap(-60, -10), 0);
});

test("masking detects overlapping tracks and ignores spectrally separate tracks", () => {
  const bass = tones([110, 220, 330], 3, 0.3);
  const keys = tones([220, 277, 330, 440], 3, 0.2);
  const hat = tones([8000, 11000], 3, 0.1);
  const res = analyzeMasking([
    { id: "b", name: "Bass", buffer: bass },
    { id: "k", name: "Keys", buffer: keys },
    { id: "h", name: "Hat", buffer: hat }
  ]);
  const pair = (x, y) => res.pairs.find((p) => (p.a === x && p.b === y) || (p.a === y && p.b === x));
  assert.ok(pair("b", "k").score > 0.3, "bass/keys " + pair("b", "k").score);
  assert.ok(pair("b", "h").score < 0.05, "bass/hat " + pair("b", "h").score);
  assert.ok(pair("k", "h").score < 0.1, "keys/hat " + pair("k", "h").score);
  const ranges = pair("b", "k").ranges;
  assert.ok(ranges.length >= 1);
  assert.ok(ranges[0].loHz < 330 && ranges[0].hiHz > 220, JSON.stringify(ranges[0]));
  const sug = pair("b", "k").suggestions[0];
  assert.ok(sug.gainDb < 0 && sug.gainDb >= -4.5);
  assert.ok(["Bass", "Keys"].includes(sug.trackName));
});

test("identical tracks mask each other completely in their active bands", () => {
  const a = tones([500, 1000], 3, 0.3);
  const pa = trackBandProfile(a);
  const cmp = compareProfiles(pa, trackBandProfile(a));
  assert.ok(Math.max(...cmp.overlap) > 0.95);
});

test("mergeConflictRanges groups adjacent bands", () => {
  const bands = criticalBands("bark");
  const overlap = new Float64Array(bands.count);
  const masked = new Int8Array(bands.count);
  for (const b of [3, 4, 5, 10]) { overlap[b] = 0.6; masked[b] = 1; }
  const ranges = mergeConflictRanges(overlap, masked, { bands }, { bands }, 0.35);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].bands, 3);
  assert.equal(ranges[0].maskedTrack, "A");
});

/* ---------------- Smart assistant ---------------- */

test("suggestion ranking orders by priority and caps categories", () => {
  const mk = (id, category, severity, score) => ({ id, category, severity, score, title: id, actions: [] });
  const ranked = rankSuggestions([
    mk("a", "Tone", "low", 30),
    mk("b", "Clipping", "high", 80),
    mk("c", "Tone", "medium", 50),
    mk("d", "Loudness", "ok", 5),
    mk("b", "Clipping", "high", 80)
  ]);
  assert.equal(ranked.length, 4, "duplicate ids removed");
  assert.equal(ranked[0].id, "b");
  assert.equal(ranked[ranked.length - 1].id, "d");
  assert.deepEqual(ranked.map((s) => s.rank), [1, 2, 3, 4]);
  const many = rankSuggestions(Array.from({ length: 8 }, (_, i) => mk("t" + i, "Tone", "low", 20 - i)), { maxPerCategory: 3 });
  assert.equal(many.length, 3);
});

test("gain staging suggests moving tracks toward -18 dBFS RMS", () => {
  const quiet = analyzeWholeFile(makeBuffer([sine(300, SR, 3, 0.05), sine(300, SR, 3, 0.05)], SR), { id: "q", name: "Quiet", rhythm: false });
  const s = gainStagingSuggestions([quiet]);
  assert.equal(s.length, 1);
  const delta = s[0].actions[0].deltaDb;
  const expected = -18 - quiet.levels.rmsDb;
  assert.ok(Math.abs(delta - expected) < 0.11, delta + " vs " + expected);
});

test("smart suggestions include platform loudness and true-peak advice", () => {
  const loud = analyzeWholeFile(makeBuffer([sine(100, SR, 6, 0.9), sine(100, SR, 6, 0.9)], SR), { id: "m", name: "Master", role: "master" });
  const list = buildSmartSuggestions({ tracks: [], master: loud }, null, { platform: "ebu", genre: "streaming" });
  assert.ok(list.some((s) => s.id === "platform-loudness" && /EBU/.test(s.title)), JSON.stringify(list.map((s) => s.id)));
  assert.equal(PLATFORM_TARGETS.atsc.lufs, -24);
  assert.equal(PLATFORM_TARGETS.apple.lufs, -16);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].rankScore >= list[i].rankScore);
});

test("mastering assistant proposes a full chain aimed at the platform target", () => {
  const m = analyzeWholeFile(tones([80, 200, 1000, 5000], 6, 0.2), { role: "master", rhythm: false });
  const p = proposeMasterChain(m, { genre: "pop", platform: "apple" });
  assert.equal(p.targetLufs, -16);
  assert.equal(p.master.limiter.ceilingDb, -1);
  assert.equal(p.master.eq.bands.length, 6);
  assert.equal(p.master.multiband.bands.length, 3);
  assert.ok(p.explanation.length >= 4);
  assert.equal(p.actions[0].type, "masterChain");
  const diff = -16 - m.loudness.integratedLUFS;
  assert.ok(Math.abs(p.master.limiter.driveDb - Math.max(-12, Math.min(18, diff * 1.1))) < 0.11);
});

/* ---------------- Reference upgrades ---------------- */

test("loudness-matched spectra align references at different levels", () => {
  const a = tones([100, 1000, 5000], 4, 0.1);
  const b = tones([100, 1000, 5000], 4, 0.4);
  const sa = loudnessMatchedSpectrum(a);
  const sb = loudnessMatchedSpectrum(b);
  const idx = sa.centers.indexOf(1000);
  assert.ok(Math.abs(sa.db[idx] - sb.db[idx]) < 0.2, sa.db[idx] + " vs " + sb.db[idx]);
  const avg = averageSpectra([sa, sb]);
  assert.ok(Math.abs(avg.db[idx] - sa.db[idx]) < 0.2);
});

test("multi-reference set averages and difference report compares mix to references", () => {
  const set = new MultiReferenceSet();
  set.add(tones([100, 1000], 4, 0.3), "Ref A");
  set.add(tones([100, 1000, 8000], 4, 0.2), "Ref B");
  assert.equal(set.length, 2);
  const avg = set.averaged();
  const metrics = set.averagedMetrics();
  assert.equal(avg.normalized.length, 31);
  const mix = analyzeWholeFile(tones([100, 1000], 4, 0.3), { role: "master", rhythm: false });
  const rep = differenceReport(mix, avg, metrics);
  assert.equal(rep.spectral.length, 7);
  assert.equal(rep.dynamics.length, 5);
  assert.ok(rep.notes.length >= 1);
  const air = rep.spectral.find((s) => s.region === "Air" || s.region === "Presence");
  assert.ok(air.deltaDb < 0, "mix lacks the reference's highs: " + air.deltaDb);
});

test("reference records round-trip through encode/decode", () => {
  const ctx = { createBuffer: (ch, len, sr) => makeBuffer(Array.from({ length: ch }, () => new Float32Array(len)), sr) };
  const buf = tones([440], 1, 0.3);
  const rec = encodeReferenceRecord("k", { buffer: buf, name: "Primary" }, [{ buffer: buf, name: "Extra", weight: 2 }]);
  const dec = decodeReferenceRecord(ctx, rec);
  assert.equal(dec.primary.name, "Primary");
  assert.equal(dec.extras[0].weight, 2);
  assert.equal(dec.primary.buffer.length, buf.length);
  assert.ok(Math.abs(dec.primary.buffer.getChannelData(0)[100] - buf.getChannelData(0)[100]) < 1e-7);
});
