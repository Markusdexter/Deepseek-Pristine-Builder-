/**
 * AetherMix Pro v1.3 (analysis stream) — Offline whole-file analysis of tracks and the master.
 *
 * Produces a structured report per signal:
 *   - Loudness: BS.1770-4 integrated, short-term max, momentary max, LRA, loudness history
 *   - Levels: sample peak, RMS, crest factor, PLR (peak-to-loudness), PSR (peak-to-short-term)
 *   - Spectrum: centroid, spread, rolloff, flatness, tilt, 1/3-octave curve
 *   - Stereo: correlation, side/mid ratio, stereo width per band, low-end mono check
 *   - Faults: sample clipping, inter-sample overs (4x true peak), DC offset
 *   - Rhythm: spectral-flux onsets and tempo estimate
 */

import {
  averagePowerSpectrum,
  thirdOctaveBands,
  smoothArray,
  spectralTilt,
  THIRD_OCTAVE_CENTERS
} from "../analysis.js";
import { LUFSMeter, computeKWeightingCoefficients } from "../metering.js";
import {
  monoSum,
  midSide,
  stftMagnitudes,
  averagePowerFromStft,
  spectralCentroid,
  spectralSpread,
  spectralRolloff,
  spectralFlatness,
  rmsDb,
  crestFactor,
  dcOffset,
  detectClipping,
  truePeakScanBuffer,
  criticalBands,
  bandEnergiesFromPower,
  ampToDb,
  powerToDb
} from "./dsp-core.js";
import { analyzeRhythm } from "./rhythm.js";

function applyBiquadLocal(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
}

/**
 * Loudness history: momentary (400 ms) and short-term (3 s) LUFS on a 100 ms grid,
 * computed on K-weighted audio exactly as BS.1770-4 defines the windows.
 * @returns {{ times: number[], momentary: number[], shortTerm: number[], hopSec: number }}
 */
export function loudnessHistory(buffer, hopSec = 0.1) {
  const sr = buffer.sampleRate;
  const coeffs = computeKWeightingCoefficients(sr);
  const chCount = Math.min(2, buffer.numberOfChannels);
  const filtered = [];
  for (let ch = 0; ch < chCount; ch++) {
    const s1 = applyBiquadLocal(buffer.getChannelData(ch), coeffs.stage1);
    filtered.push(applyBiquadLocal(s1, coeffs.stage2));
  }
  const hop = Math.max(1, Math.round(sr * hopSec));
  const win400 = Math.round(sr * 0.4);
  const win3000 = Math.round(sr * 3.0);
  const n = buffer.length;
  // Prefix sums of K-weighted energy for O(1) window queries.
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let ch = 0; ch < filtered.length; ch++) e += filtered[ch][i] * filtered[ch][i];
    prefix[i + 1] = prefix[i] + e;
  }
  const lufsOf = (a, b, len) => {
    const e = (prefix[b] - prefix[a]) / Math.max(1, len);
    return e > 1e-10 ? -0.691 + 10 * Math.log10(e) : -70;
  };
  const times = [];
  const momentary = [];
  const shortTerm = [];
  for (let end = hop; end <= n + hop - 1 && end - hop < n; end += hop) {
    const b = Math.min(n, end);
    const aM = Math.max(0, b - win400);
    const aS = Math.max(0, b - win3000);
    times.push(Math.round((b / sr) * 1000) / 1000);
    momentary.push(b - aM >= win400 / 2 ? lufsOf(aM, b, b - aM) : -70);
    shortTerm.push(b - aS >= win3000 / 2 ? lufsOf(aS, b, b - aS) : -70);
  }
  return { times, momentary, shortTerm, hopSec: hop / sr };
}

/**
 * PSR: minimum and median of (short-term max true peak - short-term loudness) over 3 s windows.
 * Approximated with the overall true peak per window from sample data at 1x plus the global
 * true-peak offset, which is accurate enough for a dynamics descriptor.
 */
export function peakToShortTerm(buffer, history, truePeakOffsetDb) {
  const sr = buffer.sampleRate;
  const n = buffer.length;
  const win = Math.round(sr * 3);
  const hop = Math.round(sr * history.hopSec);
  const values = [];
  const chs = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chs.push(buffer.getChannelData(c));
  let idx = 0;
  for (let end = hop; end - hop < n; end += hop) {
    const b = Math.min(n, end);
    const a = Math.max(0, b - win);
    let peak = 0;
    for (const d of chs) for (let i = a; i < b; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
    const st = history.shortTerm[idx++];
    if (st > -60 && peak > 1e-6 && b - a >= win / 2) values.push(ampToDb(peak) + truePeakOffsetDb - st);
  }
  if (!values.length) return { minPsr: 0, medianPsr: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  return { minPsr: sorted[0], medianPsr: sorted[Math.floor(sorted.length / 2)] };
}

/**
 * Stereo width per critical band: side/mid energy ratio (dB) and a 0..1 width index
 * (0 = mono, 0.5 = side equals mid, 1 = side only).
 */
export function stereoWidthPerBand(buffer, bands = criticalBands("bark")) {
  const { mid, side } = midSide(buffer);
  const sr = buffer.sampleRate;
  const mStft = stftMagnitudes(mid, sr, { fftSize: 4096, hop: 2048, maxFrames: 500 });
  const sStft = stftMagnitudes(side, sr, { fftSize: 4096, hop: 2048, maxFrames: 500 });
  const mBand = bandEnergiesFromPower(averagePowerFromStft(mStft), mStft.binHz, bands);
  const sBand = bandEnergiesFromPower(averagePowerFromStft(sStft), sStft.binHz, bands);
  const out = [];
  for (let b = 0; b < bands.count; b++) {
    const ratio = sBand[b] / Math.max(mBand[b], 1e-20);
    out.push({
      center: Math.round(bands.centers[b]),
      lo: Math.round(bands.edges[b]),
      hi: Math.round(bands.edges[b + 1]),
      sideMidDb: mBand[b] > 1e-18 ? powerToDb(ratio) : -100,
      width: sBand[b] / Math.max(sBand[b] + mBand[b], 1e-20),
      energyDb: powerToDb(mBand[b] + sBand[b])
    });
  }
  return out;
}

/**
 * Low-end mono check: compares side and mid energy below cutoffHz and measures the
 * correlation of L and R after a simple one-pole low-pass.
 */
export function lowEndMonoCheck(buffer, cutoffHz = 120) {
  if (buffer.numberOfChannels < 2) {
    return { mono: true, lowSideMidDb: -100, lowCorrelation: 1, lowSideShare: 0, verdict: "mono" };
  }
  const sr = buffer.sampleRate;
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);
  const a = Math.exp((-2 * Math.PI * cutoffHz) / sr);
  let l1 = 0, r1 = 0, l2 = 0, r2 = 0;
  let midE = 0, sideE = 0, ll = 0, rr = 0, lr = 0;
  for (let i = 0; i < L.length; i++) {
    // Two cascaded one-pole low-passes (12 dB/oct) per channel.
    l1 = (1 - a) * L[i] + a * l1;
    l2 = (1 - a) * l1 + a * l2;
    r1 = (1 - a) * R[i] + a * r1;
    r2 = (1 - a) * r1 + a * r2;
    const m = 0.5 * (l2 + r2);
    const s = 0.5 * (l2 - r2);
    midE += m * m;
    sideE += s * s;
    ll += l2 * l2;
    rr += r2 * r2;
    lr += l2 * r2;
  }
  const lowSideMidDb = midE > 1e-18 ? powerToDb(sideE / midE) : -100;
  const den = Math.sqrt(ll * rr);
  const lowCorrelation = den > 1e-18 ? lr / den : 1;
  const lowSideShare = sideE / Math.max(sideE + midE, 1e-20);
  let verdict = "mono-compatible";
  if (lowCorrelation < 0.2 || lowSideMidDb > -3) verdict = "low end out of phase / very wide";
  else if (lowCorrelation < 0.7 || lowSideMidDb > -9) verdict = "low end noticeably wide";
  return { mono: false, cutoffHz, lowSideMidDb, lowCorrelation, lowSideShare, verdict };
}

/**
 * Analyse one AudioBuffer-like object completely.
 * @param {object} buffer
 * @param {{ name?: string, id?: string, role?: string, rhythm?: boolean }} [meta]
 */
export function analyzeWholeFile(buffer, meta = {}) {
  const sr = buffer.sampleRate;
  const mono = monoSum(buffer);
  const loud = new LUFSMeter(sr).analyzeBuffer(buffer);
  const history = loudnessHistory(buffer);
  const rms = rmsDb(buffer);
  const crest = crestFactor(buffer);
  const tp = truePeakScanBuffer(buffer, 0);
  const tpOffset = tp.truePeakDb - tp.samplePeakDb;
  const psr = peakToShortTerm(buffer, history, Math.max(0, tpOffset));
  const clip = detectClipping(buffer);
  const dc = dcOffset(buffer);

  const ps = averagePowerSpectrum(buffer, 8192);
  const tob = thirdOctaveBands(ps.power, ps.binHz);
  const third = smoothArray(tob.db, 1);
  const stft = stftMagnitudes(mono, sr, { fftSize: 8192, hop: 4096, maxFrames: 400 });
  const power = averagePowerFromStft(stft);
  // Magnitude-weighted centroid (the standard definition) of the average magnitude spectrum.
  const mag = new Float64Array(power.length);
  for (const m of stft.mags) for (let k = 0; k < m.length; k++) mag[k] += m[k];
  const centroid = spectralCentroid(mag, stft.binHz);

  // Frame-wise centroid statistics show how much the timbre moves over time.
  const frameCentroids = stft.mags.map((m) => spectralCentroid(m, stft.binHz)).filter((v) => v > 0);
  frameCentroids.sort((a, b) => a - b);

  let correlation = 1;
  let sideMidDb = -100;
  if (buffer.numberOfChannels >= 2) {
    const L = buffer.getChannelData(0);
    const R = buffer.getChannelData(1);
    let lr = 0, ll = 0, rr = 0, mE = 0, sE = 0;
    for (let i = 0; i < L.length; i++) {
      lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i];
      const m = 0.5 * (L[i] + R[i]);
      const s = 0.5 * (L[i] - R[i]);
      mE += m * m; sE += s * s;
    }
    const den = Math.sqrt(ll * rr);
    correlation = den > 1e-12 ? lr / den : 1;
    sideMidDb = mE > 1e-12 ? powerToDb(sE / mE) : -100;
  }

  const rhythm = meta.rhythm === false ? null : analyzeRhythm(mono, sr);
  const integrated = loud.integratedLUFS;
  const plr = integrated > -69 ? tp.truePeakDb - integrated : 0;

  return {
    id: meta.id || "",
    name: meta.name || "Signal",
    role: meta.role || "track",
    sampleRate: sr,
    channels: buffer.numberOfChannels,
    duration: buffer.length / sr,
    loudness: {
      integratedLUFS: integrated,
      shortTermMaxLUFS: loud.shortTermMaxLUFS,
      momentaryMaxLUFS: loud.momentaryMaxLUFS,
      lraLU: loud.lraLU ?? 0,
      history
    },
    levels: {
      samplePeakDb: tp.samplePeakDb,
      truePeakDb: tp.truePeakDb,
      rmsDb: rms.db,
      crestDb: crest,
      plrDb: plr,
      minPsrDb: psr.minPsr,
      medianPsrDb: psr.medianPsr
    },
    spectrum: {
      centroidHz: centroid,
      centroidMedianHz: frameCentroids.length ? frameCentroids[Math.floor(frameCentroids.length / 2)] : 0,
      spreadHz: spectralSpread(mag, stft.binHz, centroid),
      rolloffHz: spectralRolloff(power, stft.binHz, 0.85),
      flatness: spectralFlatness(power, stft.binHz),
      tiltDbPerOct: spectralTilt(tob.centers, third),
      thirdOctaveCenters: [...THIRD_OCTAVE_CENTERS],
      thirdOctaveDb: Array.from(third)
    },
    stereo: {
      correlation,
      sideMidDb,
      widthPerBand: stereoWidthPerBand(buffer),
      lowEnd: lowEndMonoCheck(buffer)
    },
    faults: {
      clipping: clip,
      interSampleOvers: tp.interSampleOvers,
      oversOver0dBTP: tp.oversOverCeiling,
      dcOffset: dc
    },
    rhythm: rhythm
      ? {
          bpm: rhythm.bpm,
          confidence: rhythm.confidence,
          onsetCount: rhythm.onsetCount,
          onsetDensity: rhythm.onsetDensity,
          candidates: rhythm.candidates
        }
      : null
  };
}

/**
 * Analyse a session: each track (optionally its rendered stem) plus the master render.
 * @param {{ tracks: { id: string, name: string, buffer: object }[], master?: object }} session
 * @param {(p: number, label: string) => void} [progress]
 */
export function analyzeSession(session, progress = () => {}) {
  const tracks = [];
  const total = session.tracks.length + (session.master ? 1 : 0);
  let done = 0;
  for (const t of session.tracks) {
    progress(done / Math.max(1, total), "Analysing " + t.name);
    tracks.push(analyzeWholeFile(t.buffer, { id: t.id, name: t.name, role: "track" }));
    done++;
  }
  let master = null;
  if (session.master) {
    progress(done / Math.max(1, total), "Analysing master");
    master = analyzeWholeFile(session.master, { id: "master", name: "Master", role: "master" });
    done++;
  }
  progress(1, "Done");
  return { tracks, master, analyzedAt: Date.now() };
}

/** Compact one-line summary for logs/tests. */
export function summarizeReport(r) {
  return r.name + ": " + r.loudness.integratedLUFS.toFixed(1) + " LUFS, TP " + r.levels.truePeakDb.toFixed(1) +
    " dBTP, crest " + r.levels.crestDb.toFixed(1) + " dB, centroid " + Math.round(r.spectrum.centroidHz) + " Hz" +
    (r.rhythm ? ", " + r.rhythm.bpm.toFixed(1) + " BPM" : "");
}
