/**
 * AetherMix Pro v2.8 (V28-1) — Scale-Locked Vocal Pitch Correction & Formant Auto-Tuner
 * Pure-DSP YIN CMNDF fundamental pitch tracker + musical scale quantizer +
 * formant-preserving TD-PSOLA (Time-Domain Pitch-Synchronous Overlap-Add) synthesizer.
 */

export const SCALES = Object.freeze({
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10]
});

/** Detect fundamental frequency (Hz) using YIN cumulative mean normalized difference + parabolic interpolation. */
export function detectPitchHz(samples, sampleRate = 48000, minHz = 75, maxHz = 1000) {
  if (!samples || samples.length < 128) return 0;
  const maxLag = Math.min(Math.floor(sampleRate / minHz), Math.floor(samples.length / 2) - 2);
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  if (maxLag <= minLag) return 0;

  const winLen = Math.min(samples.length - maxLag, 2048);
  const diff = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < winLen; i++) {
      const d = samples[i] - samples[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference function (CMNDF)
  const cmndf = new Float64Array(maxLag + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau];
    cmndf[tau] = running > 1e-12 ? (diff[tau] * tau) / running : 1;
  }

  // Find first local minimum below threshold (0.15), fallback to global minimum
  let bestTau = -1;
  let bestVal = 1e9;
  for (let tau = minLag; tau < maxLag; tau++) {
    const v = cmndf[tau];
    if (v < bestVal) { bestVal = v; bestTau = tau; }
    if (v < 0.15 && v <= cmndf[tau - 1] && v <= cmndf[tau + 1]) {
      bestTau = tau;
      bestVal = v;
      break;
    }
  }
  if (bestTau < minLag || bestVal > 0.55) return 0;

  // Parabolic interpolation around bestTau
  const a = cmndf[bestTau - 1];
  const b = cmndf[bestTau];
  const c = cmndf[bestTau + 1];
  const denom = 2 * (a - 2 * b + c);
  const shift = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, (a - c) / denom)) : 0;
  return sampleRate / (bestTau + shift);
}

/** Quantize a frequency (Hz) to the nearest allowed note in (rootPc, scale). */
export function quantizePitchHz(hz, rootPc = 0, scale = "major") {
  if (!Number.isFinite(hz) || hz <= 0) return { targetHz: 0, midi: 0, centsError: 0 };
  const allowed = SCALES[scale] || SCALES.major;
  const midiFloat = 69 + 12 * Math.log2(hz / 440);
  const baseMidi = Math.round(midiFloat);

  let bestMidi = baseMidi;
  let bestDist = Infinity;
  for (let m = baseMidi - 6; m <= baseMidi + 6; m++) {
    const pc = (((m - rootPc) % 12) + 12) % 12;
    if (!allowed.includes(pc)) continue;
    const dist = Math.abs(m - midiFloat);
    if (dist < bestDist) { bestDist = dist; bestMidi = m; }
  }
  const targetHz = 440 * Math.pow(2, (bestMidi - 69) / 12);
  const centsError = (midiFloat - bestMidi) * 100;
  return { targetHz, midi: bestMidi, centsError: Number(centsError.toFixed(1)) };
}

/**
 * Formant-preserving TD-PSOLA scale-locked vocal pitch correction.
 * Keeps each pitch grain's original vocal-tract impulse shape while retiming pitch marks
 * to the scale-quantized target period.
 */
export function correctVocalPitch(samples, sampleRate = 48000, opts = {}) {
  if (!samples || samples.length === 0) {
    return { output: new Float32Array(0), detectedHz: 0, targetHz: 0, ratio: 1 };
  }
  const rootPc = ((opts.rootPc ?? 0) % 12 + 12) % 12;
  const scale = opts.scale || "major";
  const strength = Math.max(0, Math.min(1, opts.strength ?? 1.0));
  if (strength === 0) {
    return { output: new Float32Array(samples), detectedHz: 0, targetHz: 0, ratio: 1 };
  }

  const n = samples.length;
  const f0 = detectPitchHz(samples.subarray(0, Math.min(n, 4096)), sampleRate);
  if (f0 <= 0) {
    return { output: new Float32Array(samples), detectedHz: 0, targetHz: 0, ratio: 1 };
  }

  const q = quantizePitchHz(f0, rootPc, scale);
  const targetHz = f0 + (q.targetHz - f0) * strength;
  const ratio = targetHz / f0;
  if (Math.abs(ratio - 1) < 1e-4) {
    return { output: new Float32Array(samples), detectedHz: f0, targetHz, ratio: 1 };
  }

  // Analysis pitch marks spaced by T0 = sr / f0, snapped to local positive peak
  const T0 = sampleRate / f0;
  const T1 = sampleRate / targetHz;
  const marks = [];
  for (let p = Math.round(T0); p < n - Math.round(T0); p += Math.round(T0)) {
    let bestIdx = p;
    let bestVal = -Infinity;
    const lo = Math.max(0, p - Math.floor(T0 * 0.25));
    const hi = Math.min(n - 1, p + Math.floor(T0 * 0.25));
    for (let i = lo; i <= hi; i++) {
      if (samples[i] > bestVal) { bestVal = samples[i]; bestIdx = i; }
    }
    marks.push(bestIdx);
  }
  if (marks.length < 2) {
    return { output: new Float32Array(samples), detectedHz: f0, targetHz, ratio };
  }

  const out = new Float32Array(n);
  const norm = new Float32Array(n);
  const halfWin = Math.max(8, Math.round(T0));

  // Synthesize Hann-windowed pitch grains at target period T1 (preserves vocal formants!)
  let synthPos = marks[0];
  let mIdx = 0;
  while (synthPos < n) {
    while (mIdx + 1 < marks.length && Math.abs(marks[mIdx + 1] - synthPos) < Math.abs(marks[mIdx] - synthPos)) {
      mIdx++;
    }
    const center = marks[mIdx];
    const winLen = 2 * halfWin;
    for (let k = -halfWin; k <= halfWin; k++) {
      const srcIdx = center + k;
      const dstIdx = Math.round(synthPos) + k;
      if (srcIdx < 0 || srcIdx >= n || dstIdx < 0 || dstIdx >= n) continue;
      const w = 0.5 * (1 + Math.cos(Math.PI * k / halfWin));
      out[dstIdx] += samples[srcIdx] * w;
      norm[dstIdx] += w;
    }
    synthPos += T1;
  }

  for (let i = 0; i < n; i++) {
    out[i] = norm[i] > 1e-6 ? out[i] / norm[i] : samples[i];
  }

  return {
    output: out,
    detectedHz: Number(f0.toFixed(2)),
    targetHz: Number(targetHz.toFixed(2)),
    ratio: Number(ratio.toFixed(4))
  };
}
