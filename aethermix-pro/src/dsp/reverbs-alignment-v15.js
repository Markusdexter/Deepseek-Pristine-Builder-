/**
 * AetherMix Pro — Reverbs (#44 Schroeder, #45 Moorer), Host Latency Compensation (#89),
 * and Sub-Sample Cross-Correlation Fractional Delay Alignment (BP-2).
 *
 * Pure ES module, zero DOM, runs identically in AudioWorklet, OfflineAudioContext, and Node.
 *
 * Citations:
 *   - Schroeder, M. R. (1962). "Natural Sounding Artificial Reverberation", JAES 10(3), 219–223.
 *   - Moorer, J. A. (1979). "About This Reverberation Business", Computer Music Journal 3(2), 13–28.
 *   - Laakso, T. I., Välimäki, V., Karjalainen, M., & Laine, U. K. (1996).
 *     "Splitting the Unit Delay — Tools for Fractional Delay Filter Design", IEEE SPM 13(1), 30–60.
 *   - Julius O. Smith III, "Physical Audio Signal Processing" (CCRMA, Stanford).
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeAllpass(len) {
  return { buf: new Float32Array(Math.max(4, len)), idx: 0, len: Math.max(4, len) };
}

function stepAllpass(ap, x, g) {
  const yDel = ap.buf[ap.idx];
  const v = x + g * yDel;
  ap.buf[ap.idx] = Math.abs(v) < 1e-8 ? 0 : v;
  if (++ap.idx >= ap.len) ap.idx = 0;
  return yDel - g * v;
}

/**
 * Algo #44 — Schroeder Reverb (1962)
 * 4 parallel feedback comb filters -> 2 series allpass diffusers, stereo-decorrelated.
 */
export class SchroederReverbKernel {
  constructor(sampleRate = 48000) {
    this.sr = sampleRate;
    this.p = { bypass: false, decay: 0.78, diffusion: 0.65, wet: 0.35, dry: 1.0 };
    const scale = sampleRate / 44100;
    const baseCombs = [1687, 1601, 2053, 2251];
    const baseAps = [347, 113];
    this._combs = [0, 1].map((ch) =>
      baseCombs.map((d) => {
        const len = Math.max(16, Math.round((d + ch * 23) * scale));
        return { buf: new Float32Array(len), idx: 0, len };
      }),
    );
    this._aps = [0, 1].map((ch) =>
      baseAps.map((d) => makeAllpass(Math.round((d + ch * 11) * scale))),
    );
  }

  get latencySamples() {
    return 0;
  }

  setParams(o = {}) {
    if (o.bypass !== undefined) this.p.bypass = !!o.bypass;
    if (o.decay !== undefined) this.p.decay = clamp(+o.decay, 0.05, 0.96);
    if (o.diffusion !== undefined) this.p.diffusion = clamp(+o.diffusion, 0.1, 0.85);
    if (o.wet !== undefined) this.p.wet = clamp(+o.wet, 0, 1);
    if (o.dry !== undefined) this.p.dry = clamp(+o.dry, 0, 1);
  }

  reset() {
    for (const chCombs of this._combs) {
      for (const c of chCombs) { c.buf.fill(0); c.idx = 0; }
    }
    for (const chAps of this._aps) {
      for (const a of chAps) { a.buf.fill(0); a.idx = 0; }
    }
  }

  process(channels, n) {
    if (this.p.bypass) return;
    const gComb = this.p.decay;
    const gAp = this.p.diffusion;
    const wet = this.p.wet;
    const dry = this.p.dry;
    const numCh = Math.min(2, channels.length);

    for (let ch = 0; ch < numCh; ch++) {
      const buf = channels[ch];
      const combs = this._combs[ch];
      const aps = this._aps[ch];
      for (let i = 0; i < n; i++) {
        const x = buf[i];
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const c = combs[k];
          const y = c.buf[c.idx];
          const next = x + gComb * y;
          c.buf[c.idx] = Math.abs(next) < 1e-8 ? 0 : next;
          if (++c.idx >= c.len) c.idx = 0;
          sum += y;
        }
        let w = sum * 0.25;
        w = stepAllpass(aps[0], w, gAp);
        w = stepAllpass(aps[1], w, gAp);
        buf[i] = dry * x + wet * w;
      }
    }
  }
}

/**
 * Algo #45 — Moorer Reverb (1979)
 * Pre-delay (>= 20 ms default, Rule 5.2) -> 6-tap Early Reflections FIR (< 80 ms, Rule 5.1)
 * -> 6 parallel 1-pole lowpass-damped feedback combs (frequency-dependent RT60) -> 1 series allpass.
 */
export class MoorerReverbKernel {
  constructor(sampleRate = 48000) {
    this.sr = sampleRate;
    this.p = { bypass: false, predelayMs: 22, decay: 0.82, damping: 0.45, erMix: 0.45, wet: 0.35, dry: 1.0 };
    const scale = sampleRate / 44100;

    // Pre-delay + Early Reflections shared ring buffer (max 150 ms)
    this._erLen = Math.max(256, Math.ceil(0.15 * sampleRate));
    this._erBuf = [new Float32Array(this._erLen), new Float32Array(this._erLen)];
    this._erIdx = 0;

    // 6 Moorer early reflection taps (< 80 ms relative to pre-delay onset)
    this._erTapsMs = [4.3, 11.5, 22.5, 26.8, 37.0, 48.5];
    this._erGains = [0.84, 0.50, 0.49, 0.38, 0.31, 0.24];

    // 6 parallel damped combs (Moorer 1979 prime-ish times: 50–78 ms)
    const combMs = [50.0, 56.0, 61.0, 68.0, 72.0, 78.0];
    this._combs = [0, 1].map((ch) =>
      combMs.map((ms) => {
        const len = Math.max(32, Math.round((ms * 0.001 * sampleRate) + ch * 19));
        return { buf: new Float32Array(len), idx: 0, len, lpState: 0 };
      }),
    );
    this._ap = [0, 1].map((ch) => makeAllpass(Math.round((265 + ch * 17) * scale)));
  }

  get latencySamples() {
    return 0;
  }

  setParams(o = {}) {
    if (o.bypass !== undefined) this.p.bypass = !!o.bypass;
    if (o.predelayMs !== undefined) this.p.predelayMs = clamp(+o.predelayMs, 0, 80);
    if (o.decay !== undefined) this.p.decay = clamp(+o.decay, 0.05, 0.96);
    if (o.damping !== undefined) this.p.damping = clamp(+o.damping, 0.05, 0.92);
    if (o.erMix !== undefined) this.p.erMix = clamp(+o.erMix, 0, 1);
    if (o.wet !== undefined) this.p.wet = clamp(+o.wet, 0, 1);
    if (o.dry !== undefined) this.p.dry = clamp(+o.dry, 0, 1);
  }

  reset() {
    this._erBuf[0].fill(0);
    this._erBuf[1].fill(0);
    this._erIdx = 0;
    for (const chCombs of this._combs) {
      for (const c of chCombs) { c.buf.fill(0); c.idx = 0; c.lpState = 0; }
    }
    for (const a of this._ap) { a.buf.fill(0); a.idx = 0; }
  }

  process(channels, n) {
    if (this.p.bypass) return;
    const preSamp = Math.min(this._erLen - 2, Math.round((this.p.predelayMs * 0.001) * this.sr));
    const g = this.p.decay;
    const d = this.p.damping;
    const g1 = g * (1 - d);
    const erMix = this.p.erMix;
    const wet = this.p.wet;
    const dry = this.p.dry;
    const erLen = this._erLen;
    const numCh = Math.min(2, channels.length);

    const tapOffsets = this._erTapsMs.map((ms) => Math.min(erLen - 2, preSamp + Math.round(ms * 0.001 * this.sr)));

    for (let i = 0; i < n; i++) {
      const wr = this._erIdx;
      for (let ch = 0; ch < numCh; ch++) {
        const x = channels[ch][i];
        const eb = this._erBuf[ch];
        eb[wr] = x;

        // Pre-delayed signal for late combs
        const preIdx = (wr - preSamp + erLen) % erLen;
        const xPre = eb[preIdx];

        // 6-tap Early Reflections FIR
        let er = 0;
        for (let t = 0; t < 6; t++) {
          const rIdx = (wr - tapOffsets[t] + erLen) % erLen;
          er += this._erGains[t] * eb[rIdx];
        }
        er *= 0.35;

        // 6 parallel lowpass-damped combs: lp[n] = (1-d)*y[n] + d*lp[n-1]; buf <- x + g*lp[n]
        const combs = this._combs[ch];
        let combSum = 0;
        for (let k = 0; k < 6; k++) {
          const c = combs[k];
          const y = c.buf[c.idx];
          c.lpState = y * (1 - d) + c.lpState * d;
          if (Math.abs(c.lpState) < 1e-8) c.lpState = 0;
          const next = xPre + g * c.lpState;
          c.buf[c.idx] = Math.abs(next) < 1e-8 ? 0 : next;
          if (++c.idx >= c.len) c.idx = 0;
          combSum += y;
        }
        const late = stepAllpass(this._ap[ch], combSum / 6, 0.7);
        const w = erMix * er + (1 - 0.3 * erMix) * late;
        channels[ch][i] = dry * x + wet * w;
      }
      this._erIdx = (wr + 1) % erLen;
    }
  }
}

/**
 * Algo #89 — Host Latency Reporting & Parallel Track Latency Compensation.
 */
export function computeChainLatencySamples(nodes) {
  if (!Array.isArray(nodes)) return 0;
  let total = 0;
  for (const node of nodes) {
    if (!node) continue;
    const bypassed = node.p?.bypass === true || node.bypass === true;
    if (bypassed) continue;
    const lat = Number(node.latencySamples ?? 0);
    if (Number.isFinite(lat) && lat > 0) total += Math.round(lat);
  }
  return total;
}

export class LatencyCompensator {
  constructor(trackLatencies = []) {
    this.setTrackLatencies(trackLatencies);
  }

  setTrackLatencies(trackLatencies) {
    const clean = trackLatencies.map((v) => Math.max(0, Math.round(Number(v) || 0)));
    this._maxLatency = clean.length ? Math.max(...clean) : 0;
    this._delays = clean.map((l) => this._maxLatency - l);
  }

  getMaxLatency() {
    return this._maxLatency;
  }

  getTrackDelays() {
    return [...this._delays];
  }

  /**
   * Aligns an array of equal-length track Float32Arrays in place by delaying lower-latency tracks.
   */
  alignTracks(tracks) {
    const count = Math.min(tracks.length, this._delays.length);
    for (let t = 0; t < count; t++) {
      const d = this._delays[t];
      if (d <= 0) continue;
      const buf = tracks[t];
      const n = buf.length;
      for (let i = n - 1; i >= d; i--) buf[i] = buf[i - d];
      for (let i = 0; i < Math.min(d, n); i++) buf[i] = 0;
    }
  }
}

/**
 * BP-2 — 4-Point Lagrange Fractional Delay Alignment (Laakso et al., 1996).
 * Shifts `signal` forward by `delaySamples` (positive delays move content later in time).
 */
export function alignBufferFractionalDelay(signal, delaySamples) {
  const n = signal.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const pos = i - delaySamples;
    const k = Math.floor(pos);
    const f = pos - k; // fractional part in [0, 1)
    const xm1 = k - 1 >= 0 && k - 1 < n ? signal[k - 1] : 0;
    const x0 = k >= 0 && k < n ? signal[k] : 0;
    const x1 = k + 1 >= 0 && k + 1 < n ? signal[k + 1] : 0;
    const x2 = k + 2 >= 0 && k + 2 < n ? signal[k + 2] : 0;
    // 4-point cubic Lagrange weights on knots {-1, 0, 1, 2}
    const c_m1 = (-f * (f - 1) * (f - 2)) / 6;
    const c_0 = ((f + 1) * (f - 1) * (f - 2)) / 2;
    const c_1 = (-(f + 1) * f * (f - 2)) / 2;
    const c_2 = ((f + 1) * f * (f - 1)) / 6;
    out[i] = c_m1 * xm1 + c_0 * x0 + c_1 * x1 + c_2 * x2;
  }
  return out;
}

/**
 * BP-2 — Normalized Cross-Correlation + Parabolic Sub-Sample Peak Interpolation.
 * Returns { delaySamples, correlation } where positive delaySamples means `target` is delayed
 * relative to `ref` (i.e. target[n] ≈ ref[n - delaySamples]).
 */
export function estimateSubsampleDelay(ref, target, maxLagSamples = 128) {
  const n = Math.min(ref.length, target.length);
  const maxLag = Math.min(maxLagSamples, Math.floor(n / 4));
  let refEnergy = 0, tgtEnergy = 0;
  for (let i = 0; i < n; i++) {
    refEnergy += ref[i] * ref[i];
    tgtEnergy += target[i] * target[i];
  }
  const denom = Math.sqrt(refEnergy * tgtEnergy) + 1e-24;

  const corr = new Float64Array(2 * maxLag + 1);
  let bestIdx = maxLag;
  let bestVal = -Infinity;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let sum = 0;
    const iStart = Math.max(0, lag);
    const iEnd = Math.min(n, n + lag);
    for (let i = iStart; i < iEnd; i++) {
      sum += target[i] * ref[i - lag];
    }
    const val = sum / denom;
    const idx = lag + maxLag;
    corr[idx] = val;
    if (val > bestVal) {
      bestVal = val;
      bestIdx = idx;
    }
  }

  let frac = 0;
  if (bestIdx > 0 && bestIdx < corr.length - 1) {
    const yL = corr[bestIdx - 1];
    const y0 = corr[bestIdx];
    const yR = corr[bestIdx + 1];
    const d = yL - 2 * y0 + yR;
    if (Math.abs(d) > 1e-12) {
      frac = clamp(0.5 * (yL - yR) / d, -0.5, 0.5);
    }
  }

  return {
    delaySamples: (bestIdx - maxLag) + frac,
    correlation: bestVal,
  };
}
