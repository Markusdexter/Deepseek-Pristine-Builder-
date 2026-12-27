/**
 * τ ↔ Coefficient — Item 24
 * Formalizes the conversion between time constant τ (seconds) and the one-pole coefficient.
 * Used by peak, RMS, smoother, release envelopes.
 * α = 1 - exp(-1/(τ·fs))   (smoothing factor)
 * releaseCoeff = exp(-1/(τ·fs)) = 1 - α
 * Inverse: τ = -1 / (fs · ln(coeff))
 * HARD: reject τ <= 0, sr <= 0, coeff not in (0,1)
 */
export function coeffFromTau(tauSeconds, sampleRate) {
  if (tauSeconds <= 0 || sampleRate <= 0) throw new Error('tau and sampleRate must be > 0');
  return Math.exp(-1 / (tauSeconds * sampleRate));
}

export function alphaFromTau(tauSeconds, sampleRate) {
  return 1 - coeffFromTau(tauSeconds, sampleRate);
}

export function tauFromCoeff(coeff, sampleRate) {
  if (coeff <= 0 || coeff >= 1 || sampleRate <= 0) throw new Error('coeff must be in (0,1), sr > 0');
  return -1 / (sampleRate * Math.log(coeff));
}

export function tauFromAlpha(alpha, sampleRate) {
  if (alpha <= 0 || alpha >= 1 || sampleRate <= 0) throw new Error('alpha must be in (0,1), sr > 0');
  return tauFromCoeff(1 - alpha, sampleRate);
}

// Convenience: one-pole step response time to 1-1/e (~63%)
export function timeConstantSeconds(coeff, sampleRate) {
  return tauFromCoeff(coeff, sampleRate);
}
