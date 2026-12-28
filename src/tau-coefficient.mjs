/**
 * τ ↔ Coefficient — Item 24
 * Formalizes the conversion between time constant τ (seconds) and the one-pole coefficient.
 * Used by peak, RMS, smoother, release envelopes.
 * α = 1 - exp(-1/(τ·fs))   (smoothing factor)
 * releaseCoeff = exp(-1/(τ·fs)) = 1 - α
 * Inverse: τ = -1 / (fs · ln(coeff))
 * HARD: reject non-finite, out-of-domain and unrepresentable values.
 */

function assertFinitePositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be finite and > 0`);
  }
}

export function coeffFromTau(tauSeconds, sampleRate) {
  assertFinitePositive(tauSeconds, 'tauSeconds');
  assertFinitePositive(sampleRate, 'sampleRate');
  const product = tauSeconds * sampleRate;
  if (!Number.isFinite(product) || product <= 0) {
    throw new RangeError('tauSeconds * sampleRate must be finite and > 0');
  }
  const exponent = -1 / product;
  if (!Number.isFinite(exponent) || exponent >= 0) {
    throw new RangeError('tau/sampleRate combination is outside the representable coefficient range');
  }
  const coeff = Math.exp(exponent);
  if (!Number.isFinite(coeff) || coeff <= 0 || coeff >= 1) {
    throw new RangeError('tau/sampleRate combination must produce a finite coefficient in (0,1)');
  }
  return coeff;
}

export function alphaFromTau(tauSeconds, sampleRate) {
  const alpha = 1 - coeffFromTau(tauSeconds, sampleRate);
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError('tau/sampleRate combination must produce a finite alpha in (0,1)');
  }
  return alpha;
}

export function tauFromCoeff(coeff, sampleRate) {
  if (!Number.isFinite(coeff) || coeff <= 0 || coeff >= 1) {
    throw new RangeError('coeff must be finite and in (0,1)');
  }
  assertFinitePositive(sampleRate, 'sampleRate');
  const denominator = sampleRate * Math.log(coeff);
  if (!Number.isFinite(denominator) || denominator === 0) {
    throw new RangeError('coeff/sampleRate combination is outside the representable tau range');
  }
  const tauSeconds = -1 / denominator;
  if (!Number.isFinite(tauSeconds) || tauSeconds <= 0) {
    throw new RangeError('coeff/sampleRate combination must produce a finite positive tau');
  }
  return tauSeconds;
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
