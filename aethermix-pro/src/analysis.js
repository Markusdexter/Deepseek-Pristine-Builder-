/**
 * AetherMix Pro — DOM-free Spectral & Dynamics Analysis Utilities
 *
 * Shared by the AI assistant, reference matching, metering worklet host and the Node
 * test-suite. Pure math on Float32Array / AudioBuffer-like objects; no Web Audio nodes.
 */

/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fftRadix2(re, im) {
  const n = re.length;
  if ((n & (n - 1)) !== 0) throw new Error("FFT length must be a power of two.");
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Periodic Hann window of length n. */
export function hannWindow(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/**
 * Average power spectrum (linear power per bin) of a multi-channel buffer, mono-summed.
 * Welch-style averaging with 50% overlap and a Hann window.
 * @param {{ sampleRate: number, length: number, numberOfChannels: number, getChannelData(c:number): Float32Array }} buffer
 * @param {number} [fftSize=8192]
 * @returns {{ power: Float64Array, binHz: number, frames: number }}
 */
export function averagePowerSpectrum(buffer, fftSize = 8192) {
  const n = fftSize;
  const hop = n >> 1;
  const win = hannWindow(n);
  const bins = n / 2 + 1;
  const power = new Float64Array(bins);
  const chs = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chs.push(buffer.getChannelData(c));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let frames = 0;
  const len = buffer.length;
  const maxFrames = 400; // bound CPU for very long files
  const step = len > maxFrames * hop ? Math.floor(len / (maxFrames * hop)) * hop : hop;

  for (let start = 0; start + n <= len || (start === 0 && len > 0); start += step) {
    for (let i = 0; i < n; i++) {
      let s = 0;
      const idx = start + i;
      if (idx < len) {
        for (let c = 0; c < chs.length; c++) s += chs[c][idx];
        s /= chs.length || 1;
      }
      re[i] = s * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 0; k < bins; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
    if (start + n > len) break;
  }
  if (frames > 0) for (let k = 0; k < bins; k++) power[k] /= frames;
  return { power, binHz: buffer.sampleRate / n, frames };
}

/** Nominal IEC 61260 1/3-octave centre frequencies from 20 Hz to 20 kHz. */
export const THIRD_OCTAVE_CENTERS = (() => {
  const out = [];
  for (let k = -17; k <= 13; k++) {
    const f = 1000 * Math.pow(10, k / 10);
    out.push(Math.round(f * 100) / 100);
  }
  return out;
})();

/**
 * Group a linear power spectrum into 1/3-octave bands (sum of bin power inside each band).
 * @returns {{ centers: number[], db: Float64Array }}
 */
export function thirdOctaveBands(power, binHz, centers = THIRD_OCTAVE_CENTERS) {
  const ratio = Math.pow(2, 1 / 6); // half of 1/3 octave
  const db = new Float64Array(centers.length);
  for (let b = 0; b < centers.length; b++) {
    const lo = centers[b] / ratio;
    const hi = centers[b] * ratio;
    const kLo = Math.max(1, Math.ceil(lo / binHz));
    const kHi = Math.min(power.length - 1, Math.floor(hi / binHz));
    let sum = 0;
    let count = 0;
    if (kHi >= kLo) {
      for (let k = kLo; k <= kHi; k++) { sum += power[k]; count++; }
    } else {
      // Band narrower than bin spacing: interpolate nearest bin
      const k = Math.min(power.length - 1, Math.max(1, Math.round(centers[b] / binHz)));
      sum = power[k];
      count = 1;
    }
    // Normalise by bandwidth (mean density * band) so wide HF bands aren't over-weighted
    const density = sum / Math.max(1, count);
    db[b] = 10 * Math.log10(Math.max(1e-20, density * ((hi - lo) / binHz)));
  }
  return { centers: [...centers], db };
}

/** Standard analysis bands used for tonal balance descriptors. */
export const TONAL_BANDS = [
  { name: "Sub", lo: 20, hi: 60 },
  { name: "Bass", lo: 60, hi: 150 },
  { name: "Low-Mid", lo: 150, hi: 500 },
  { name: "Mid", lo: 500, hi: 2000 },
  { name: "High-Mid", lo: 2000, hi: 6000 },
  { name: "Presence", lo: 6000, hi: 10000 },
  { name: "Air", lo: 10000, hi: 20000 }
];

/**
 * Relative band energies in dB, normalised so the total across bands is 0 dB.
 * @returns {{ name: string, db: number }[]}
 */
export function bandEnergies(power, binHz, bands = TONAL_BANDS) {
  const sums = bands.map(({ lo, hi }) => {
    let s = 0;
    const kLo = Math.max(1, Math.round(lo / binHz));
    const kHi = Math.min(power.length - 1, Math.round(hi / binHz));
    for (let k = kLo; k <= kHi; k++) s += power[k];
    return s;
  });
  const total = sums.reduce((a, b) => a + b, 0) || 1e-20;
  return bands.map((b, i) => ({ name: b.name, db: 10 * Math.log10(Math.max(1e-20, sums[i] / total)) }));
}

/**
 * Spectral tilt: slope of a least-squares line fit to 1/3-octave dB vs log2(frequency),
 * over 40 Hz – 16 kHz. Result in dB per octave (pink noise ~ -3 dB/oct in power density,
 * typical masters ~ -3 to -5 dB/oct depending on band integration).
 */
export function spectralTilt(centers, db, loHz = 40, hiHz = 16000) {
  const xs = [];
  const ys = [];
  for (let i = 0; i < centers.length; i++) {
    if (centers[i] < loHz || centers[i] > hiHz) continue;
    if (!Number.isFinite(db[i])) continue;
    xs.push(Math.log2(centers[i]));
    ys.push(db[i]);
  }
  const n = xs.length;
  if (n < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den > 0 ? num / den : 0;
}

/**
 * Crest factor (peak / RMS) in dB across all channels.
 */
export function crestFactorDb(buffer) {
  let peak = 0;
  let sumSq = 0;
  let count = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      sumSq += d[i] * d[i];
    }
    count += d.length;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count));
  if (rms < 1e-10 || peak < 1e-10) return 0;
  return 20 * Math.log10(peak / rms);
}

/**
 * Stereo correlation coefficient (-1 = out of phase, 0 = decorrelated, +1 = mono).
 * Returns 1 for mono buffers.
 */
export function stereoCorrelation(buffer) {
  if (buffer.numberOfChannels < 2) return 1;
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);
  let lr = 0;
  let ll = 0;
  let rr = 0;
  for (let i = 0; i < L.length; i++) {
    lr += L[i] * R[i];
    ll += L[i] * L[i];
    rr += R[i] * R[i];
  }
  const den = Math.sqrt(ll * rr);
  return den > 1e-12 ? lr / den : 1;
}

/** Side/Mid energy ratio in dB (stereo width indicator). */
export function sideToMidDb(buffer) {
  if (buffer.numberOfChannels < 2) return -100;
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);
  let mid = 0;
  let side = 0;
  for (let i = 0; i < L.length; i++) {
    const m = 0.5 * (L[i] + R[i]);
    const s = 0.5 * (L[i] - R[i]);
    mid += m * m;
    side += s * s;
  }
  if (mid < 1e-12) return 0;
  return 10 * Math.log10(Math.max(1e-10, side / mid));
}

/** Peak sample value in dBFS across channels. */
export function samplePeakDb(buffer) {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  return peak > 1e-7 ? 20 * Math.log10(peak) : -100;
}

/**
 * Level-normalise a 1/3-octave curve to zero mean over 100 Hz – 8 kHz so that tonal
 * balance can be compared independently of loudness.
 */
export function normalizeCurve(centers, db, loHz = 100, hiHz = 8000) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < centers.length; i++) {
    if (centers[i] >= loHz && centers[i] <= hiHz) { sum += db[i]; n++; }
  }
  const mean = n ? sum / n : 0;
  return Float64Array.from(db, (v) => v - mean);
}

/**
 * Smooth an array with a moving average of the given radius.
 */
export function smoothArray(arr, radius = 1) {
  const out = new Float64Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0;
    let n = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(arr.length - 1, i + radius); k++) { s += arr[k]; n++; }
    out[i] = s / n;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Biquad / crossover math (DOM-free mirrors of Web Audio filter responses)
 * ------------------------------------------------------------------ */

/**
 * RBJ cookbook biquad coefficients (normalised by a0), matching the Web Audio spec's
 * lowpass/highpass definitions.
 * @param {"lowpass"|"highpass"} type
 */
export function biquadCoefficients(type, freq, q, sampleRate) {
  // v1.3 PRISTINE (Rule 2.3): clamp fc <= 0.49 * sampleRate before computing w0
  const fc = Math.max(1e-3, Math.min(0.49 * sampleRate, freq));
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  let b0, b1, b2;
  if (type === "lowpass") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
  } else if (type === "highpass") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
  } else {
    throw new Error("Unsupported biquad type " + type);
  }
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

/** Complex frequency response of a biquad at frequency f. */
export function biquadResponse(c, f, sampleRate) {
  const w = (2 * Math.PI * f) / sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w);
  const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const nr = c.b0 + c.b1 * c1 + c.b2 * c2;
  const ni = -(c.b1 * s1 + c.b2 * s2);
  const dr = 1 + c.a1 * c1 + c.a2 * c2;
  const di = -(c.a1 * s1 + c.a2 * s2);
  const den = dr * dr + di * di;
  return { re: (nr * dr + ni * di) / den, im: (ni * dr - nr * di) / den };
}

function cmul(a, b) {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}
function cadd(a, b) {
  return { re: a.re + b.re, im: a.im + b.im };
}
export function cmagDb(a) {
  return 20 * Math.log10(Math.max(1e-12, Math.hypot(a.re, a.im)));
}

/**
 * Complex responses of the 3-band LR4 crossover used by MultibandCompressor.
 * LR4 = two cascaded Butterworth (Q = 1/sqrt(2)) sections at each crossover.
 * Bands are summed with equal polarity, exactly as the Web Audio graph does.
 */
export function lr4BandResponses(f, sampleRate, lowX = 250, highX = 3200) {
  const Q = Math.SQRT1_2;
  const sq = (type, fc) => {
    const h = biquadResponse(biquadCoefficients(type, fc, Q, sampleRate), f, sampleRate);
    return cmul(h, h);
  };
  const low = sq("lowpass", lowX);
  const mid = cmul(sq("highpass", lowX), sq("lowpass", highX));
  const high = sq("highpass", highX);
  const sum = cadd(cadd(low, mid), high);
  return { low, mid, high, sum };
}

/**
 * Magnitude (dB) of the summed LR4 bands across frequencies.
 * @param {ArrayLike<number>} freqs
 * @returns {Float64Array}
 */
export function lr4SumResponseDb(freqs, sampleRate, lowX = 250, highX = 3200) {
  const out = new Float64Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) out[i] = cmagDb(lr4BandResponses(freqs[i], sampleRate, lowX, highX).sum);
  return out;
}
