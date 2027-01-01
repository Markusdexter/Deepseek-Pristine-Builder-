/**
 * τ ↔ Coefficient — Item 24
 * Formalizes the conversion between time constant τ (seconds) and the one-pole coefficient.
 * Used by peak, RMS, smoother, release envelopes.
 * α = 1 - exp(-1/(τ·fs))   (smoothing factor)
 * releaseCoeff = exp(-1/(τ·fs)) = 1 - α
 * Inverse: τ = -1 / (fs · ln(coeff))
 * HARD: reject non-finite values, non-positive τ/sample rate, and values whose
 * resulting coefficient/time constant is not representable in the supported domain.
 */
function requireFinitePositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number > 0`);
  }
}

function requireFiniteOpenUnit(value, name) {
  if (!Number.isFinite(value) || value <= 0 || value >= 1) {
    throw new RangeError(`${name} must be a finite number in (0,1)`);
  }
}

export function coeffFromTau(tauSeconds, sampleRate) {
  requireFinitePositive(tauSeconds, 'tauSeconds');
  requireFinitePositive(sampleRate, 'sampleRate');

  const tauSamples = tauSeconds * sampleRate;
  if (!Number.isFinite(tauSamples) || tauSamples <= 0) {
    throw new RangeError('tauSeconds * sampleRate must be finite and > 0');
  }

  const coefficient = Math.exp(-1 / tauSamples);
  // A rounded 0 or 1 coefficient is not invertible and would respectively
  // freeze the envelope at its target or prevent it from moving at all.
  requireFiniteOpenUnit(coefficient, 'coefficient derived from tau');
  return coefficient;
}

export function alphaFromTau(tauSeconds, sampleRate) {
  const alpha = 1 - coeffFromTau(tauSeconds, sampleRate);
  requireFiniteOpenUnit(alpha, 'alpha derived from tau');
  return alpha;
}

export function tauFromCoeff(coeff, sampleRate) {
  requireFiniteOpenUnit(coeff, 'coefficient');
  requireFinitePositive(sampleRate, 'sampleRate');

  const denominator = sampleRate * Math.log(coeff);
  if (!Number.isFinite(denominator) || denominator === 0) {
    throw new RangeError('coefficient and sampleRate do not produce a representable time constant');
  }
  const tauSeconds = -1 / denominator;
  requireFinitePositive(tauSeconds, 'derived tauSeconds');
  return tauSeconds;
}

export function tauFromAlpha(alpha, sampleRate) {
  requireFiniteOpenUnit(alpha, 'alpha');
  requireFinitePositive(sampleRate, 'sampleRate');
  return tauFromCoeff(1 - alpha, sampleRate);
}

// Convenience: one-pole step response time to 1-1/e (~63%).
export function timeConstantSeconds(coeff, sampleRate) {
  return tauFromCoeff(coeff, sampleRate);
}
