/**
 * AetherMix Pro v2.9 (V29-2) — Multi-Band Transient Shaper & Envelope Designer
 * Exact phase-complementary 3-band crossover (250 Hz / 3.2 kHz) with per-band
 * dual-envelope (fast/slow) differential Attack & Sustain gain shaping.
 */

function shapeBand(samples, sr, attackDb = 0, sustainDb = 0) {
  const n = samples.length;
  const out = new Float32Array(n);
  if (Math.abs(attackDb) < 1e-4 && Math.abs(sustainDb) < 1e-4) {
    out.set(samples);
    return out;
  }

  const fastAtk = Math.exp(-1 / (0.001 * sr));
  const fastRel = Math.exp(-1 / (0.020 * sr));
  const slowAtk = Math.exp(-1 / (0.030 * sr));
  const slowRel = Math.exp(-1 / (0.280 * sr));

  let envFast = 0;
  let envSlow = 0;

  for (let i = 0; i < n; i++) {
    const x = samples[i];
    const a = Math.abs(x);

    envFast = a > envFast ? fastAtk * envFast + (1 - fastAtk) * a : fastRel * envFast + (1 - fastRel) * a;
    envSlow = a > envSlow ? slowAtk * envSlow + (1 - slowAtk) * a : slowRel * envSlow + (1 - slowRel) * a;

    const denom = Math.max(1e-6, envFast + envSlow);
    const diff = (envFast - envSlow) / denom;
    const gainDb = diff > 0
      ? Math.min(1, diff * 2.0) * attackDb
      : Math.min(1, (-diff) * 2.5) * sustainDb;

    const g = Math.pow(10, Math.max(-18, Math.min(18, gainDb)) / 20);
    out[i] = x * g;
  }
  return out;
}

/**
 * Apply 3-band transient shaping (Low / Mid / High) to a mono Float32Array.
 * Uses exact complementary 1-pole crossover so Low + Mid + High === Input at 0 dB.
 */
export function applyMultibandTransientShaper(samples, sampleRate = 48000, opts = {}) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  const lowX = opts.lowX ?? 250;
  const highX = opts.highX ?? 3200;
  const lowCfg = opts.low || { attackDb: 0, sustainDb: 0 };
  const midCfg = opts.mid || { attackDb: 0, sustainDb: 0 };
  const highCfg = opts.high || { attackDb: 0, sustainDb: 0 };

  const n = samples.length;
  const aLow = Math.exp(-2 * Math.PI * lowX / sampleRate);
  const aHigh = Math.exp(-2 * Math.PI * highX / sampleRate);

  const low = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  let lpLow = 0, lpMid = 0;

  for (let i = 0; i < n; i++) {
    const x = samples[i];
    lpLow = aLow * lpLow + (1 - aLow) * x;
    const rest = x - lpLow;
    lpMid = aHigh * lpMid + (1 - aHigh) * rest;
    low[i] = lpLow;
    mid[i] = lpMid;
    high[i] = rest - lpMid;
  }

  const sLow = shapeBand(low, sampleRate, lowCfg.attackDb ?? 0, lowCfg.sustainDb ?? 0);
  const sMid = shapeBand(mid, sampleRate, midCfg.attackDb ?? 0, midCfg.sustainDb ?? 0);
  const sHigh = shapeBand(high, sampleRate, highCfg.attackDb ?? 0, highCfg.sustainDb ?? 0);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = sLow[i] + sMid[i] + sHigh[i];
  return out;
}
