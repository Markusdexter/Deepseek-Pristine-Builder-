/**
 * τ ↔ Coefficient — Item 24
 * Formalizes the conversion between time constant τ (seconds) and the one-pole coefficient.
 * Used by peak, RMS, smoother, release envelopes.
 * α = 1 - exp(-1/(τ·fs))   (smoothing factor)
 * releaseCoeff = exp(-1/(τ·fs)) = 1 - α
 * Inverse: τ = -1 / (fs · ln(coeff))
 * HARD: reject non-finite or out-of-domain values.
 */

function assertFinitePositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be finite and > 0`);
  }
}

export function coeffFromTau(tauSeconds, sampleRate) {
  assertFinitePositive(tauSeconds, 'tauSeconds');
  assertFinitePositive(sampleRate, 'sampleRate');
  return Math.exp(-1 / (tauSeconds * sampleRate));
}

export function alphaFromTau(tauSeconds, sampleRate) {
  return 1 - coeffFromTau(tauSeconds, sampleRate);
}

export function tauFromCoeff(coeff, sampleRate) {
  if (!Number.isFinite(coeff) || coeff <= 0 || coeff >= 1) {
    throw new RangeError('coeff must be finite and in (0,1)');
  }
  assertFinitePositive(sampleRate, 'sampleRate');
  return -1 / (sampleRate * Math.log(coeff));
}

export function tauFromAlpha(alpha, sampleRate) {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError('alpha must be finite and in (0,1)');
  }
  assertFinitePositive(sampleRate, 'sampleRate');
  return tauFromCoeff(1 - alpha, sampleRate);
}

// Convenience: one-pole step response time to 1-1/e (~63%)
export function timeConstantSeconds(coeff, sampleRate) {
  return tauFromCoeff(coeff, sampleRate);
}
