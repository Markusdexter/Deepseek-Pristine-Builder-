/**
 * AetherMix Pro v1.3 (analysis stream) — Core DSP primitives for offline analysis.
 *
 * Pure, DOM-free math that runs identically in Node (unit tests), the browser main thread
 * and the analysis Web Worker:
 *   - Buffer helpers (mono sum, mid/side extraction)
 *   - STFT magnitude spectrograms (Hann window, configurable size/hop)
 *   - Spectral descriptors: centroid, spread, rolloff, flatness, tilt
 *   - Critical-band scales: Bark (Traunmüller) and ERB-rate (Glasberg & Moore)
 *   - Critical-band filter banks built from an STFT power spectrum
 *   - Level statistics: RMS, sample peak, crest factor, DC offset, clipping runs
 *   - 4x oversampled true-peak scan with inter-sample-over (ISP) detection
 */

import { fftRadix2, hannWindow } from "../analysis.js";

export const DB_FLOOR = -120;

/** Linear amplitude -> dB with a floor. */
export function ampToDb(x, floor = DB_FLOOR) {
  return x > 1e-12 ? Math.max(floor, 20 * Math.log10(x)) : floor;
}

/** Linear power -> dB with a floor. */
export function powerToDb(p, floor = DB_FLOOR) {
  return p > 1e-24 ? Math.max(floor, 10 * Math.log10(p)) : floor;
}

export const dbToAmp = (db) => Math.pow(10, db / 20);

/** Wrap raw channel arrays into an AudioBuffer-like object. */
export function bufferLike(channels, sampleRate) {
  const chs = channels.map((c) => (c instanceof Float32Array ? c : Float32Array.from(c)));
  return {
    numberOfChannels: chs.length,
    sampleRate,
    length: chs[0] ? chs[0].length : 0,
    duration: (chs[0] ? chs[0].length : 0) / sampleRate,
    getChannelData: (c) => chs[c]
  };
}

/** Extract plain channel arrays from an AudioBuffer-like object (copies when requested). */
export function channelsOf(buffer, copy = false) {
  const out = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    out.push(copy ? Float32Array.from(d) : d);
  }
  return out;
}

/** Mono sum (average of all channels). */
export function monoSum(buffer) {
  const n = buffer.length;
  const out = new Float32Array(n);
  const chs = channelsOf(buffer);
  const k = 1 / Math.max(1, chs.length);
  for (const d of chs) for (let i = 0; i < n; i++) out[i] += d[i] * k;
  return out;
}

/** Mid and side signals of a (possibly mono) buffer. Mono -> side is silence. */
export function midSide(buffer) {
  const n = buffer.length;
  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  if (buffer.numberOfChannels < 2) {
    mid.set(buffer.getChannelData(0));
    return { mid, side };
  }
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (L[i] + R[i]);
    side[i] = 0.5 * (L[i] - R[i]);
  }
  return { mid, side };
}

/* ------------------------------------------------------------------ *
 * STFT
 * ------------------------------------------------------------------ */

/**
 * Short-time Fourier transform magnitude spectrogram of a mono signal.
 * Frames are centred on their hop position (zero padded at the edges) so frame t corresponds
 * to time t * hop / sampleRate.
 *
 * @param {Float32Array} signal
 * @param {number} sampleRate
 * @param {{ fftSize?: number, hop?: number, maxFrames?: number }} [opts]
 * @returns {{ mags: Float32Array[], frames: number, bins: number, binHz: number, hop: number, fftSize: number, sampleRate: number, frameTimes: Float32Array }}
 */
export function stftMagnitudes(signal, sampleRate, opts = {}) {
  const fftSize = opts.fftSize || 2048;
  const hop = opts.hop || fftSize >> 2;
  const maxFrames = opts.maxFrames || Infinity;
  const win = hannWindow(fftSize);
  const bins = fftSize / 2 + 1;
  const n = signal.length;
  let total = Math.max(1, Math.ceil(n / hop));
  let stride = 1;
  if (total > maxFrames) {
    stride = Math.ceil(total / maxFrames);
    total = Math.ceil(total / stride);
  }
  const mags = [];
  const frameTimes = new Float32Array(total);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const half = fftSize >> 1;
  // Coherent gain of the Hann window, so a full-scale sine peaks near 0 dBFS.
  let winSum = 0;
  for (let i = 0; i < fftSize; i++) winSum += win[i];
  const norm = 2 / winSum;

  for (let f = 0; f < total; f++) {
    const centre = f * stride * hop;
    for (let i = 0; i < fftSize; i++) {
      const idx = centre - half + i;
      re[i] = idx >= 0 && idx < n ? signal[idx] * win[i] : 0;
      im[i] = 0;
    }
    fftRadix2(re, im);
    const m = new Float32Array(bins);
    for (let k = 0; k < bins; k++) m[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
    mags.push(m);
    frameTimes[f] = centre / sampleRate;
  }
  return { mags, frames: total, bins, binHz: sampleRate / fftSize, hop: hop * stride, fftSize, sampleRate, frameTimes };
}

/** Average power spectrum from an STFT result. */
export function averagePowerFromStft(stft) {
  const power = new Float64Array(stft.bins);
  for (const m of stft.mags) for (let k = 0; k < stft.bins; k++) power[k] += m[k] * m[k];
  const f = Math.max(1, stft.mags.length);
  for (let k = 0; k < stft.bins; k++) power[k] /= f;
  return power;
}

/* ------------------------------------------------------------------ *
 * Spectral descriptors
 * ------------------------------------------------------------------ */

/**
 * Magnitude-weighted spectral centroid (Hz) of one spectrum.
 * @param {ArrayLike<number>} mag magnitude (or power if usePower)
 */
export function spectralCentroid(mag, binHz, usePower = false) {
  let num = 0;
  let den = 0;
  for (let k = 1; k < mag.length; k++) {
    const w = usePower ? mag[k] * mag[k] : mag[k];
    num += k * binHz * w;
    den += w;
  }
  return den > 1e-20 ? num / den : 0;
}

/** Spectral spread (standard deviation around the centroid), Hz. */
export function spectralSpread(mag, binHz, centroid = spectralCentroid(mag, binHz)) {
  let num = 0;
  let den = 0;
  for (let k = 1; k < mag.length; k++) {
    const d = k * binHz - centroid;
    num += d * d * mag[k];
    den += mag[k];
  }
  return den > 1e-20 ? Math.sqrt(num / den) : 0;
}

/** Frequency below which the given fraction of spectral energy lies. */
export function spectralRolloff(power, binHz, fraction = 0.85) {
  let total = 0;
  for (let k = 1; k < power.length; k++) total += power[k];
  if (total <= 1e-24) return 0;
  let acc = 0;
  for (let k = 1; k < power.length; k++) {
    acc += power[k];
    if (acc >= fraction * total) return k * binHz;
  }
  return (power.length - 1) * binHz;
}

/**
 * Spectral flatness (Wiener entropy): geometric mean / arithmetic mean of the power spectrum
 * between loHz and hiHz. 1 = white noise, near 0 = tonal.
 */
export function spectralFlatness(power, binHz, loHz = 40, hiHz = 16000) {
  const kLo = Math.max(1, Math.round(loHz / binHz));
  const kHi = Math.min(power.length - 1, Math.round(hiHz / binHz));
  let logSum = 0;
  let sum = 0;
  let n = 0;
  for (let k = kLo; k <= kHi; k++) {
    const p = Math.max(power[k], 1e-20);
    logSum += Math.log(p);
    sum += p;
    n++;
  }
  if (!n || sum <= 0) return 0;
  return Math.exp(logSum / n) / (sum / n);
}

/**
 * Spectral tilt in dB/octave from a power spectrum: least-squares slope of
 * 10*log10(power) vs log2(f) between loHz and hiHz. Pink noise ~ -3 dB/oct.
 */
export function powerSpectrumTilt(power, binHz, loHz = 40, hiHz = 16000) {
  const kLo = Math.max(1, Math.ceil(loHz / binHz));
  const kHi = Math.min(power.length - 1, Math.floor(hiHz / binHz));
  let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
  for (let k = kLo; k <= kHi; k++) {
    const x = Math.log2(k * binHz);
    const y = powerToDb(power[k]);
    if (y <= DB_FLOOR + 1) continue;
    sx += x; sy += y; sxx += x * x; sxy += x * y; n++;
  }
  if (n < 2) return 0;
  const den = n * sxx - sx * sx;
  return Math.abs(den) > 1e-12 ? (n * sxy - sx * sy) / den : 0;
}

/* ------------------------------------------------------------------ *
 * Critical bands
 * ------------------------------------------------------------------ */

/** Bark value of a frequency (Traunmüller 1990). */
export function hzToBark(f) {
  const z = 26.81 * f / (1960 + f) - 0.53;
  if (z < 2) return z + 0.15 * (2 - z);
  if (z > 20.1) return z + 0.22 * (z - 20.1);
  return z;
}

/** Inverse of hzToBark (numeric inversion by bisection, accurate to < 0.01 Hz). */
export function barkToHz(z) {
  let lo = 0;
  let hi = 24000;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (hzToBark(mid) < z) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** ERB-rate (Cam) of a frequency, Glasberg & Moore 1990. */
export function hzToErbRate(f) {
  return 21.4 * Math.log10(1 + 0.00437 * f);
}

export function erbRateToHz(e) {
  return (Math.pow(10, e / 21.4) - 1) / 0.00437;
}

/** ERB bandwidth in Hz at frequency f. */
export function erbBandwidth(f) {
  return 24.7 * (4.37 * f / 1000 + 1);
}

/**
 * Build critical-band edges.
 * @param {"bark"|"erb"} scale
 * @param {number} [count] number of bands (Bark default 24, ERB default 40)
 * @param {number} [loHz]
 * @param {number} [hiHz]
 * @returns {{ scale: string, edges: Float64Array, centers: Float64Array, count: number }}
 */
export function criticalBands(scale = "bark", count, loHz = 20, hiHz = 20000) {
  const toScale = scale === "erb" ? hzToErbRate : hzToBark;
  const fromScale = scale === "erb" ? erbRateToHz : barkToHz;
  const n = count || (scale === "erb" ? 40 : 24);
  const zLo = toScale(loHz);
  const zHi = toScale(hiHz);
  const edges = new Float64Array(n + 1);
  const centers = new Float64Array(n);
  for (let i = 0; i <= n; i++) edges[i] = fromScale(zLo + ((zHi - zLo) * i) / n);
  for (let i = 0; i < n; i++) centers[i] = fromScale(zLo + ((zHi - zLo) * (i + 0.5)) / n);
  edges[0] = loHz;
  edges[n] = hiHz;
  return { scale, edges, centers, count: n };
}

/**
 * Integrate an STFT power spectrum into critical bands. Each bin's power is distributed to
 * the band containing its centre frequency (bins below the first edge go to band 0).
 * @param {ArrayLike<number>} power
 * @param {number} binHz
 * @param {{ edges: ArrayLike<number>, count: number }} bands
 * @returns {Float64Array} power per band
 */
export function bandEnergiesFromPower(power, binHz, bands) {
  const out = new Float64Array(bands.count);
  const edges = bands.edges;
  for (let k = 1; k < power.length; k++) {
    const f = k * binHz;
    if (f > edges[bands.count]) break;
    let b = 0;
    while (b < bands.count - 1 && f >= edges[b + 1]) b++;
    out[b] += power[k];
  }
  return out;
}

/**
 * Time-averaged critical-band power spectrum of a mono signal.
 */
export function criticalBandSpectrum(signal, sampleRate, bands, opts = {}) {
  const stft = stftMagnitudes(signal, sampleRate, { fftSize: opts.fftSize || 4096, hop: opts.hop || 2048, maxFrames: opts.maxFrames || 600 });
  const power = averagePowerFromStft(stft);
  return { bands: bandEnergiesFromPower(power, stft.binHz, bands), power, binHz: stft.binHz };
}

/* ------------------------------------------------------------------ *
 * Level statistics
 * ------------------------------------------------------------------ */

/** RMS level in dBFS over all channels. */
export function rmsDb(buffer) {
  let sum = 0;
  let count = 0;
  for (const d of channelsOf(buffer)) {
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    count += d.length;
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  return { rms, db: ampToDb(rms) };
}

/** Sample peak (linear) across channels. */
export function samplePeak(buffer) {
  let peak = 0;
  for (const d of channelsOf(buffer)) for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  return peak;
}

/** Crest factor peak/RMS in dB (a full-scale sine gives 3.01 dB). */
export function crestFactor(buffer) {
  const { rms } = rmsDb(buffer);
  const peak = samplePeak(buffer);
  if (rms < 1e-10 || peak < 1e-10) return 0;
  return 20 * Math.log10(peak / rms);
}

/** DC offset per channel and the largest absolute offset. */
export function dcOffset(buffer) {
  const perChannel = [];
  let maxAbs = 0;
  for (const d of channelsOf(buffer)) {
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[i];
    const mean = d.length ? s / d.length : 0;
    perChannel.push(mean);
    if (Math.abs(mean) > maxAbs) maxAbs = Math.abs(mean);
  }
  return { perChannel, maxAbs, maxAbsDb: ampToDb(maxAbs) };
}

/**
 * Sample clipping: counts samples at or above the threshold and groups consecutive clipped
 * samples into runs (a "flat top").
 * @returns {{ clippedSamples: number, runs: number, longestRun: number, longestRunMs: number, clippedFraction: number }}
 */
export function detectClipping(buffer, threshold = 0.999) {
  let clipped = 0;
  let runs = 0;
  let longest = 0;
  let total = 0;
  for (const d of channelsOf(buffer)) {
    let run = 0;
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) >= threshold) {
        clipped++;
        run++;
      } else if (run) {
        runs++;
        if (run > longest) longest = run;
        run = 0;
      }
    }
    if (run) { runs++; if (run > longest) longest = run; }
    total += d.length;
  }
  return {
    clippedSamples: clipped,
    runs,
    longestRun: longest,
    longestRunMs: (longest / buffer.sampleRate) * 1000,
    clippedFraction: total ? clipped / total : 0
  };
}

/* 4x oversampling polyphase FIR (48-tap windowed sinc, Kaiser-like), matching BS.1770 practice. */
const TP_TAPS = 12;
const TP_PHASES = (() => {
  const phases = [];
  for (let p = 0; p < 4; p++) {
    const h = new Float64Array(TP_TAPS);
    let sum = 0;
    for (let t = 0; t < TP_TAPS; t++) {
      const x = t - TP_TAPS / 2 + 1 - p / 4;
      const sinc = Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const half = TP_TAPS / 2;
      const wnd = Math.abs(x) < half
        ? 0.42 + 0.5 * Math.cos((Math.PI * x) / half) + 0.08 * Math.cos((2 * Math.PI * x) / half)
        : 0;
      h[t] = sinc * wnd;
      sum += h[t];
    }
    for (let t = 0; t < TP_TAPS; t++) h[t] /= sum;
    phases.push(h);
  }
  return phases;
})();

/**
 * True-peak scan of one channel at 4x oversampling.
 * Counts inter-sample overs: reconstructed peaks above ceilingDb whose neighbouring samples
 * are both below the ceiling.
 * @returns {{ truePeak: number, truePeakDb: number, samplePeakDb: number, interSampleOvers: number, oversOverCeiling: number }}
 */
export function truePeakScan(samples, ceilingDb = 0) {
  const n = samples.length;
  const ceiling = dbToAmp(ceilingDb);
  let tp = 0;
  let sp = 0;
  let isp = 0;
  let over = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(samples[i]);
    if (a > sp) sp = a;
    if (a > tp) tp = a;
    if (a > ceiling) over++;
    for (let p = 1; p < 4; p++) {
      const h = TP_PHASES[p];
      let acc = 0;
      for (let t = 0; t < TP_TAPS; t++) {
        const idx = i + t - TP_TAPS / 2 + 1;
        if (idx >= 0 && idx < n) acc += samples[idx] * h[t];
      }
      const v = Math.abs(acc);
      if (v > tp) tp = v;
      if (v > ceiling) {
        const next = i + 1 < n ? Math.abs(samples[i + 1]) : 0;
        if (a <= ceiling && next <= ceiling) isp++;
      }
    }
  }
  return { truePeak: tp, truePeakDb: ampToDb(tp), samplePeakDb: ampToDb(sp), interSampleOvers: isp, oversOverCeiling: over };
}

/** True-peak scan across all channels of a buffer. */
export function truePeakScanBuffer(buffer, ceilingDb = 0) {
  let best = { truePeak: 0, truePeakDb: DB_FLOOR, samplePeakDb: DB_FLOOR, interSampleOvers: 0, oversOverCeiling: 0 };
  for (const d of channelsOf(buffer)) {
    const r = truePeakScan(d, ceilingDb);
    best = {
      truePeak: Math.max(best.truePeak, r.truePeak),
      truePeakDb: Math.max(best.truePeakDb, r.truePeakDb),
      samplePeakDb: Math.max(best.samplePeakDb, r.samplePeakDb),
      interSampleOvers: best.interSampleOvers + r.interSampleOvers,
      oversOverCeiling: best.oversOverCeiling + r.oversOverCeiling
    };
  }
  return best;
}
