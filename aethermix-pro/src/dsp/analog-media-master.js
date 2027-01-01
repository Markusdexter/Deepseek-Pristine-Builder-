/**
 * AetherMix Pro v2.8 (V28-3) — Loudness-Matched Vinyl & Cassette Mastering Pre-Emphasis
 * Exact IEC 60098 RIAA Pre/De-Emphasis (3180 µs / 318 µs / 75 µs), Vinyl Lathe Elliptical
 * Mono-Maker + Sibilance Limiter, and IEC Type I/II Cassette Tape Simulation.
 */

export const RIAA_TIME_CONSTANTS_US = Object.freeze({
  T1: 3180, // 50.049 Hz bass turnover pole (de-emphasis)
  T2: 318,  // 500.49 Hz midrange zero (de-emphasis)
  T3: 75    // 2122.07 Hz treble roll-off pole (de-emphasis)
});

/** Build exact bilinear 1st-order pole-zero section H(s) = (1 + s*tz) / (1 + s*tp). */
function makePoleZero1(tz, tp, sr) {
  const k = 2 * sr;
  const a0 = 1 + k * tp;
  return {
    b0: (1 + k * tz) / a0,
    b1: (1 - k * tz) / a0,
    a1: (1 - k * tp) / a0
  };
}

function runSection1(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, y1 = 0;
  const { b0, b1, a1 } = c;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b0 * xi + b1 * x1 - a1 * y1;
    x1 = xi; y1 = yi;
    y[i] = yi;
  }
  return y;
}

function sectionMagAt(c, freq, sr) {
  const w = 2 * Math.PI * freq / sr;
  const cw = Math.cos(w), sw = Math.sin(w);
  const nr = c.b0 + c.b1 * cw, ni = -c.b1 * sw;
  const dr = 1 + c.a1 * cw, di = -c.a1 * sw;
  return Math.hypot(nr, ni) / Math.max(1e-12, Math.hypot(dr, di));
}

function riaaSections(sr, isPreEmphasis) {
  const t1 = RIAA_TIME_CONSTANTS_US.T1 * 1e-6;
  const t2 = RIAA_TIME_CONSTANTS_US.T2 * 1e-6;
  const t3 = RIAA_TIME_CONSTANTS_US.T3 * 1e-6;
  // De-emphasis: H(s) = (1 + s*t2) / ((1 + s*t1)*(1 + s*t3))
  // Factor into two 1st-order sections: (1 + s*t2)/(1 + s*t1) and 1/(1 + s*t3)
  const sA = isPreEmphasis ? makePoleZero1(t1, t2, sr) : makePoleZero1(t2, t1, sr);
  // Pre-emphasis uses tiny high-frequency pole (0.5 us) only if needed, or exact inverse (t3, 0)
  const sB = isPreEmphasis ? makePoleZero1(t3, 0, sr) : makePoleZero1(0, t3, sr);
  const gain1k = sectionMagAt(sA, 1000, sr) * sectionMagAt(sB, 1000, sr);
  return { sA, sB, norm: 1 / Math.max(1e-12, gain1k) };
}

/** Apply IEC 60098 RIAA playback de-emphasis (normalized to 0 dB at 1 kHz). */
export function applyRiaaDeEmphasis(samples, sampleRate = 48000) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  const { sA, sB, norm } = riaaSections(sampleRate, false);
  const y = runSection1(runSection1(samples, sA), sB);
  for (let i = 0; i < y.length; i++) y[i] *= norm;
  return y;
}

/** Apply IEC 60098 RIAA cutting lathe pre-emphasis (exact inverse of de-emphasis, 0 dB at 1 kHz). */
export function applyRiaaPreEmphasis(samples, sampleRate = 48000) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  const { sA, sB, norm } = riaaSections(sampleRate, true);
  const y = runSection1(runSection1(samples, sA), sB);
  for (let i = 0; i < y.length; i++) y[i] *= norm;
  return y;
}

function stereoRms(L, R) {
  let s = 0;
  for (let i = 0; i < L.length; i++) s += L[i] * L[i] + R[i] * R[i];
  return Math.sqrt(s / Math.max(1, 2 * L.length));
}

/**
 * Loudness-matched Vinyl Lathe Simulation:
 * 1) Elliptical LF mono-maker (HPF on Side below ellipticalHz)
 * 2) RIAA pre-emphasis -> soft lathe sibilance/pinch limiter -> RIAA de-emphasis
 * 3) RMS loudness matching to input
 */
export function simulateVinylLathe(left, right, sampleRate = 48000, opts = {}) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (n === 0) return { left: new Float32Array(0), right: new Float32Array(0) };

  const ellipticalHz = Math.max(40, Math.min(350, opts.ellipticalHz ?? 150));
  const drive = Math.max(0.2, Math.min(2.0, opts.latheDrive ?? 0.6));
  const inRms = stereoRms(left, right);

  // 1. Mid-Side elliptical LF mono-maker (1st-order HPF on Side)
  const mid = new Float32Array(n);
  const side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }
  const rc = 1 / (2 * Math.PI * ellipticalHz);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  const sideHp = new Float32Array(n);
  let prevX = 0, prevY = 0;
  for (let i = 0; i < n; i++) {
    const y = alpha * (prevY + side[i] - prevX);
    prevX = side[i]; prevY = y;
    sideHp[i] = y;
  }

  const lEll = new Float32Array(n);
  const rEll = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lEll[i] = mid[i] + sideHp[i];
    rEll[i] = mid[i] - sideHp[i];
  }

  // 2. RIAA Pre -> soft HF pinch/sibilance saturation -> RIAA De
  const preL = applyRiaaPreEmphasis(lEll, sampleRate);
  const preR = applyRiaaPreEmphasis(rEll, sampleRate);
  const ceil = 1.2 / drive;
  for (let i = 0; i < n; i++) {
    preL[i] = ceil * Math.tanh(preL[i] / ceil);
    preR[i] = ceil * Math.tanh(preR[i] / ceil);
  }
  const outL = applyRiaaDeEmphasis(preL, sampleRate);
  const outR = applyRiaaDeEmphasis(preR, sampleRate);

  // 3. Loudness match to input RMS
  const outRms = stereoRms(outL, outR);
  if (inRms > 1e-9 && outRms > 1e-9) {
    const g = inRms / outRms;
    for (let i = 0; i < n; i++) { outL[i] *= g; outR[i] *= g; }
  }
  return { left: outL, right: outR };
}

/**
 * Loudness-matched Cassette Tape Simulation (IEC Type I 120µs / Type II CrO2 70µs):
 * Pre-emphasis -> tanh tape hysteresis saturation -> matching de-emphasis -> RMS loudness match.
 */
export function simulateCassetteTape(left, right, sampleRate = 48000, opts = {}) {
  const n = Math.min(left?.length || 0, right?.length || 0);
  if (n === 0) return { left: new Float32Array(0), right: new Float32Array(0) };

  const tau = opts.biasType === "TypeI_120us" ? 120e-6 : 70e-6;
  const sat = Math.max(0.05, Math.min(1.0, opts.saturation ?? 0.35));
  const inRms = stereoRms(left, right);

  const preSec = makePoleZero1(tau, tau * 0.15, sampleRate);
  const deSec = makePoleZero1(tau * 0.15, tau, sampleRate);

  const procChan = (ch) => {
    const pre = runSection1(ch, preSec);
    const drive = 1 + sat * 3.0;
    const inv = 1 / Math.tanh(drive);
    for (let i = 0; i < n; i++) pre[i] = Math.tanh(pre[i] * drive) * inv;
    return runSection1(pre, deSec);
  };

  const outL = procChan(left);
  const outR = procChan(right);
  const outRms = stereoRms(outL, outR);
  if (inRms > 1e-9 && outRms > 1e-9) {
    const g = inRms / outRms;
    for (let i = 0; i < n; i++) { outL[i] *= g; outR[i] *= g; }
  }
  return { left: outL, right: outR };
}
