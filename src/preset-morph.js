/**
 * AetherMix Pro v1.7 Milestone 6 (V17-6) — Continuous Master Chain Preset Morphing &
 * Genre-Target Mix-Bus Calibration Assistant.
 */

export const CALIBRATION_GENRES = Object.freeze({
  streaming_pop: {
    id: "streaming_pop",
    name: "Streaming Pop / Modern",
    targetLufs: -14.0,
    ceilingDbtp: -1.0,
    targetTiltDb: 0.5,
    minLowCorr: 0.4,
    bassMonoHz: 110,
  },
  club_edm: {
    id: "club_edm",
    name: "Club / Electronic Master",
    targetLufs: -9.0,
    ceilingDbtp: -0.3,
    targetTiltDb: 0.0,
    minLowCorr: 0.65,
    bassMonoHz: 130,
  },
  acoustic_jazz: {
    id: "acoustic_jazz",
    name: "Acoustic / Jazz Audiophile",
    targetLufs: -16.0,
    ceilingDbtp: -1.0,
    targetTiltDb: -0.5,
    minLowCorr: 0.25,
    bassMonoHz: 80,
  },
  broadcast_r128: {
    id: "broadcast_r128",
    name: "Broadcast EBU R128",
    targetLufs: -23.0,
    ceilingDbtp: -1.0,
    targetTiltDb: 0.0,
    minLowCorr: 0.35,
    bassMonoHz: 90,
  },
  vinyl_master: {
    id: "vinyl_master",
    name: "Vinyl Pre-Master",
    targetLufs: -14.0,
    ceilingDbtp: -1.5,
    targetTiltDb: -0.8,
    minLowCorr: 0.75,
    bassMonoHz: 160,
  },
});

/**
 * Recursively morph between two parameter objects A and B at alpha in [0, 1].
 * Numeric fields interpolate linearly; booleans/strings snap cleanly at alpha >= 0.5.
 */
export function morphParameterObjects(a, b, alpha = 0.5) {
  const t = Math.max(0, Math.min(1, Number(alpha) || 0));
  if (typeof a === "number" && typeof b === "number") {
    return a + (b - a) * t;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const out = {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (k in a && k in b) out[k] = morphParameterObjects(a[k], b[k], t);
      else out[k] = t < 0.5 ? a[k] : b[k];
    }
    return out;
  }
  return t < 0.5 ? a : b;
}

/**
 * Compute bounded, headroom-safe mix-bus calibration moves for a target genre profile.
 */
export function computeCalibrationPlan(metrics = {}, genreId = "streaming_pop") {
  const genre = CALIBRATION_GENRES[genreId] || CALIBRATION_GENRES.streaming_pop;
  const curLufs = Number.isFinite(metrics.integratedLufs) ? metrics.integratedLufs : -16.0;
  const curTilt = Number.isFinite(metrics.spectralTiltDb) ? metrics.spectralTiltDb : 0.0;
  const curLowCorr = Number.isFinite(metrics.lowCorrelation) ? metrics.lowCorrelation : 0.5;

  const rawDrive = genre.targetLufs - curLufs;
  const limiterDriveDeltaDb = Math.max(-6, Math.min(6, Number(rawDrive.toFixed(2))));
  const tiltDb = Math.max(-3.0, Math.min(3.0, Number(((genre.targetTiltDb - curTilt) * 0.6).toFixed(2))));
  const bassMonoHz = curLowCorr < genre.minLowCorr ? genre.bassMonoHz : 0;
  const predictedLufs = Number((curLufs + limiterDriveDeltaDb).toFixed(2));

  const parts = [
    "Drive " + (limiterDriveDeltaDb >= 0 ? "+" : "") + limiterDriveDeltaDb.toFixed(1) + " dB",
    "Ceiling " + genre.ceilingDbtp.toFixed(1) + " dBTP",
  ];
  if (Math.abs(tiltDb) >= 0.1) parts.push("Tilt " + (tiltDb > 0 ? "+" : "") + tiltDb.toFixed(1) + " dB");
  if (bassMonoHz > 0) parts.push("Bass Mono " + bassMonoHz + " Hz");

  return {
    genre,
    moves: {
      limiterDriveDeltaDb,
      ceilingDbtp: genre.ceilingDbtp,
      tiltDb,
      bassMonoHz,
    },
    predictedLufs,
    summary: genre.name + ": " + parts.join(" | "),
  };
}
