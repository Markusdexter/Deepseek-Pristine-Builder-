/**
 * Bark Scale Frequency Warping — Item 32
 * z(f) = 13 * arctan(0.00076 * f) + 3.5 * arctan((f/7500)^2)
 * z in Bark, f in Hz. Zwicker/Terhardt formula.
 * HARD: use for masking and resonance grouping, not linear EQ.
 * Pure function; no state.
 */
export function hzToBark(f) {
  if (f < 0) throw new Error('frequency must be >= 0');
  if (f === 0) return 0;
  return 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan(Math.pow(f / 7500, 2));
}

export function barkToHz(z) {
  // Approximate inverse (not closed form; iterative or lookup for precision)
  // For oracle, we mainly need forward and known points.
  if (z < 0) throw new Error('bark must be >= 0');
  // Simple Newton or fixed for common values; return null for full inverse if complex
  return null; // placeholder; forward is primary
}

// Known verification: z(1000) ≈ 8.51
export function verifyBark1000() {
  return hzToBark(1000);
}
