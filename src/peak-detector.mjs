/**
 * Peak Detector — Item 21
 * Envelope follower: env = max(|x|, env * releaseCoeff)
 * Instant attack, exponential release. Catches transients.
 * HARD: 32-bit float internal, no clipping, DC-free preferred but not required here.
 */
export function coeffFromTau(tauSeconds, sampleRate) {
  if (tauSeconds <= 0 || sampleRate <= 0) throw new Error('invalid tau or sr');
  return Math.exp(-1 / (tauSeconds * sampleRate));
}

export function createPeakDetector(releaseTau = 0.1, sampleRate = 48000) {
  if (releaseTau <= 0) throw new Error('releaseTau must be > 0');
  const releaseCoeff = coeffFromTau(releaseTau, sampleRate);
  let env = 0;
  return {
    process(x) {
      const absx = Math.abs(x);
      env = Math.max(absx, env * releaseCoeff);
      return env;
    },
    getEnv() { return env; },
    reset() { env = 0; },
    getReleaseCoeff() { return releaseCoeff; }
  };
}

export function processPeakBuffer(detector, input) {
  const n = input.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = detector.process(input[i]);
  }
  return out;
}
