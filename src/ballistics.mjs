/**
 * Ballistics — Item 26
 * Separate attack and release coefficients for gain reduction / recovery.
 * Attack: how fast gain reduction engages (fast for peak control).
 * Release: how fast gain recovers (slower to avoid pumping).
 * HARD: attack and release must be independent; never share the same τ.
 * Uses the formalized τ ↔ coeff from item 24.
 */
import { coeffFromTau } from './tau-coefficient.mjs';

export function createBallistics(attackTau = 0.005, releaseTau = 0.1, sampleRate = 48000) {
  if (attackTau <= 0 || releaseTau <= 0) throw new Error('taus must be > 0');
  if (Math.abs(attackTau - releaseTau) < 1e-6) {
    console.warn('Warning: attack and release τ nearly identical — consider distinguishing');
  }
  const attackCoeff = coeffFromTau(attackTau, sampleRate);   // for following down (reduction)
  const releaseCoeff = coeffFromTau(releaseTau, sampleRate); // for following up (recovery)
  let currentGainDb = 0; // 0 = unity, negative = reduction

  return {
    process(targetGainDb) {
      // targetGainDb is from gain computer (≤ 0 for downward)
      if (targetGainDb < currentGainDb) {
        // More reduction needed → attack (faster)
        currentGainDb = attackCoeff * currentGainDb + (1 - attackCoeff) * targetGainDb;
      } else {
        // Recovery → release (slower)
        currentGainDb = releaseCoeff * currentGainDb + (1 - releaseCoeff) * targetGainDb;
      }
      return currentGainDb;
    },
    getGainDb() { return currentGainDb; },
    reset() { currentGainDb = 0; },
    getAttackCoeff() { return attackCoeff; },
    getReleaseCoeff() { return releaseCoeff; },
    getAttackTau() { return attackTau; },
    getReleaseTau() { return releaseTau; }
  };
}

export function processBallisticsBuffer(ballistics, targetGainsDb) {
  const n = targetGainsDb.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = ballistics.process(targetGainsDb[i]);
  }
  return out;
}
