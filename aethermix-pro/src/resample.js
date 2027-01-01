/**
 * AetherMix Pro — Offline Sample-Rate Conversion (v1.3 platform)
 *
 * Windowed-sinc resampler (Kaiser-windowed, band-limited) used when an export sample rate
 * differs from the rate the mix was rendered at, and for impulse responses loaded at a
 * different rate than the audio context. Pure JS / DOM-free so it runs in Node tests and
 * inside the export Web Worker.
 *
 *  - Polyphase table with linear interpolation between phases (default 512 phases, 32 zero crossings)
 *  - Cutoff tracks the lower of the two Nyquist frequencies (anti-aliasing on downsampling)
 *  - Unity DC gain per output sample (kernel normalised)
 */

/** Modified Bessel function of the first kind, order 0 (series expansion). */
export function besselI0(x) {
  let sum = 1;
  let term = 1;
  const halfX = x / 2;
  for (let k = 1; k < 64; k++) {
    term *= (halfX / k) * (halfX / k);
    sum += term;
    if (term < sum * 1e-16) break;
  }
  return sum;
}

function sinc(x) {
  if (x === 0) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

/**
 * Build a polyphase windowed-sinc kernel table.
 * @param {number} ratio outRate / inRate
 * @param {{ zeroCrossings?: number, phases?: number, beta?: number, rolloff?: number }} [opts]
 */
export function designResampleKernel(ratio, opts = {}) {
  const zeroCrossings = Math.max(4, Math.floor(opts.zeroCrossings || 32));
  const phases = Math.max(16, Math.floor(opts.phases || 512));
  const beta = typeof opts.beta === "number" ? opts.beta : 9.0;
  const rolloff = typeof opts.rolloff === "number" ? opts.rolloff : 0.95;
  // Cutoff relative to the input Nyquist (1.0 == input Nyquist).
  const cutoff = rolloff * Math.min(1, ratio);
  // Downsampling needs a wider kernel (in input samples) to keep the transition band narrow.
  const halfWidth = zeroCrossings / cutoff;
  const taps = Math.ceil(halfWidth * 2) + 2;
  const table = new Float64Array((phases + 1) * taps);
  const i0beta = besselI0(beta);

  for (let p = 0; p <= phases; p++) {
    const frac = p / phases;
    let sum = 0;
    const base = p * taps;
    for (let t = 0; t < taps; t++) {
      // Tap offset relative to the interpolation point, in input samples.
      const k = t - Math.floor(taps / 2) + 1;
      const x = k - frac;
      let w = 0;
      if (Math.abs(x) <= halfWidth) {
        const r = x / halfWidth;
        w = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0beta;
      }
      const h = cutoff * sinc(cutoff * x) * w;
      table[base + t] = h;
      sum += h;
    }
    if (sum !== 0) {
      for (let t = 0; t < taps; t++) table[base + t] /= sum;
    }
  }
  return { table, taps, phases, halfWidth, cutoff, tapOffset: Math.floor(taps / 2) - 1 };
}

/**
 * Resample one channel.
 * @param {Float32Array} input
 * @param {number} inRate
 * @param {number} outRate
 * @param {object} [opts]
 * @returns {Float32Array}
 */
export function resampleChannel(input, inRate, outRate, opts = {}) {
  if (!(inRate > 0) || !(outRate > 0)) throw new Error("Invalid sample rate for resampling.");
  if (!input || input.length === 0) return new Float32Array(0);
  if (inRate === outRate) return new Float32Array(input);
  const ratio = outRate / inRate;
  const kernel = opts.kernel && opts.kernel.ratio === ratio ? opts.kernel : designResampleKernel(ratio, opts);
  const { table, taps, phases, tapOffset } = kernel;
  const outLen = Math.max(1, Math.round((input.length * outRate) / inRate));
  const out = new Float32Array(outLen);
  const step = inRate / outRate;
  const n = input.length;

  for (let i = 0; i < outLen; i++) {
    const pos = i * step;
    const center = Math.floor(pos);
    const frac = pos - center;
    const pf = frac * phases;
    const p0 = Math.floor(pf);
    const pw = pf - p0;
    const base0 = p0 * taps;
    const base1 = (p0 + 1) * taps;
    let acc = 0;
    const firstK = -tapOffset;
    for (let t = 0; t < taps; t++) {
      const idx = center + firstK + t;
      if (idx < 0 || idx >= n) continue;
      const h = table[base0 + t] + (table[base1 + t] - table[base0 + t]) * pw;
      acc += input[idx] * h;
    }
    out[i] = acc;
  }
  return out;
}

/**
 * Resample a buffer-like object ({ sampleRate, numberOfChannels, length, getChannelData }).
 * Returns a plain buffer-like object. When rates match, channels are copied unchanged.
 * @param {{ sampleRate: number, numberOfChannels: number, length: number, getChannelData(ch: number): Float32Array }} buffer
 * @param {number} outRate
 * @param {object} [opts]
 */
export function resampleBuffer(buffer, outRate, opts = {}) {
  const inRate = buffer.sampleRate;
  const channels = [];
  const kernel = inRate === outRate ? null : designResampleKernel(outRate / inRate, opts);
  if (kernel) kernel.ratio = outRate / inRate;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    channels.push(resampleChannel(buffer.getChannelData(ch), inRate, outRate, { ...opts, kernel }));
    if (typeof opts.onProgress === "function") opts.onProgress((ch + 1) / buffer.numberOfChannels);
  }
  const length = channels[0] ? channels[0].length : 0;
  return {
    sampleRate: outRate,
    numberOfChannels: buffer.numberOfChannels,
    length,
    duration: length / outRate,
    getChannelData(ch) { return channels[ch]; }
  };
}

/** Export sample rates offered by the UI. */
export const EXPORT_SAMPLE_RATES = [44100, 48000, 88200, 96000];

/**
 * Estimate the dominant frequency of a signal via interpolated zero crossings (test helper-grade).
 * @param {Float32Array} x
 * @param {number} sampleRate
 */
export function estimateFrequencyZeroCrossings(x, sampleRate) {
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1] <= 0 && x[i] > 0) {
      const frac = -x[i - 1] / (x[i] - x[i - 1] || 1);
      const pos = i - 1 + frac;
      if (first < 0) first = pos;
      last = pos;
      count++;
    }
  }
  if (count < 2) return 0;
  return ((count - 1) * sampleRate) / (last - first);
}
