/**
 * Gain Computer — Item 25
 * For level > threshold: gaindB = (threshold - leveldB) * (1 - 1/ratio)
 * Soft knee: interpolate over kneeWidth.
 * Returns linear gain (1.0 = no change).
 * HARD: 32-bit float.
 */
export function dbToLin(db) {
  return Math.pow(10, db / 20);
}

export function linToDb(lin) {
  if (lin <= 0) return -Infinity;
  return 20 * Math.log10(lin);
}

export function computeGainDb(levelDb, thresholdDb = -18, ratio = 4, kneeWidthDb = 0) {
  if (ratio < 1) throw new Error('ratio must be >= 1');
  if (kneeWidthDb < 0) throw new Error('kneeWidth must be >= 0');

  const over = levelDb - thresholdDb;
  if (kneeWidthDb === 0 || over <= -kneeWidthDb / 2) {
    // Hard or below knee
    if (over <= 0) return 0; // no reduction
    return over * (1 / ratio - 1); // negative gain
  }
  if (over >= kneeWidthDb / 2) {
    // Above knee, full ratio
    return over * (1 / ratio - 1);
  }
  // In soft knee
  const kneeStart = thresholdDb - kneeWidthDb / 2;
  const x = (levelDb - kneeStart) / kneeWidthDb; // 0 to 1
  // Quadratic interpolation for smooth
  const softOver = (x * x) * kneeWidthDb / 2;
  return softOver * (1 / ratio - 1);
}

export function computeGainLin(levelLin, thresholdDb = -18, ratio = 4, kneeWidthDb = 0) {
  const levelDb = linToDb(Math.abs(levelLin));
  const gainDb = computeGainDb(levelDb, thresholdDb, ratio, kneeWidthDb);
  return dbToLin(gainDb);
}