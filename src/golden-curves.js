/**
 * AetherMix Pro — Pristine Golden Curves & 24-Band Bark Psychoacoustic Targets (v1.3 PRISTINE)
 *
 * Distilled directly from golden-curves.json in Markusdexter/Deepseek-Pristine-Builder-.
 * Zero DOM/IO imports so this runs cleanly in both browser and Node tests.
 */

export const GOLDEN_CURVES = {
  Modern_Electronic: {
    genre: "Modern_Electronic",
    lufs: -9.0,
    crest: 6.8,
    overProcessedThresholdDb: -4.0,
    barkTarget: [
      -8.5, -9.2, -11.0, -13.5, -13.0, -12.5, -12.0, -11.8,
      -12.2, -12.8, -13.2, -13.5, -13.0, -12.4, -11.8, -11.5,
      -12.0, -12.8, -13.6, -14.5, -15.5, -16.8, -18.2, -20.0
    ]
  },
  Audiophile_Acoustic: {
    genre: "Audiophile_Acoustic",
    lufs: -14.0,
    crest: 11.5,
    overProcessedThresholdDb: -6.0,
    barkTarget: [
      -14.0, -11.5, -10.5, -11.2, -11.0, -10.8, -11.0, -11.4,
      -11.8, -12.2, -12.8, -13.4, -14.0, -14.5, -15.0, -15.6,
      -16.2, -17.0, -17.8, -18.8, -19.8, -21.0, -22.5, -24.5
    ]
  }
};

/** 24 Zwicker critical-band edges in Hz (25 boundary points). */
export const BARK_EDGES_HZ = [
  20, 100, 200, 300, 400, 510, 630, 770,
  920, 1080, 1270, 1480, 1720, 2000, 2320, 2700,
  3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500
];

/** Geometric center frequencies of the 24 Bark bands in Hz. */
export const BARK_CENTERS_HZ = Array.from({ length: 24 }, (_, i) =>
  Math.sqrt(BARK_EDGES_HZ[i] * BARK_EDGES_HZ[i + 1])
);

/**
 * Zwicker & Terhardt Bark-scale frequency warping:
 * z(f) = 13 * atan(0.00076 * f) + 3.5 * atan((f / 7500)^2)
 * Verified: z(1000 Hz) ~= 8.51 Bark.
 *
 * @param {number} freqHz
 * @returns {number} Critical-band rate in Bark
 */
export function hzToBark(freqHz) {
  const f = Math.max(0, freqHz);
  const r = f / 7500;
  return 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan(r * r);
}

/**
 * Aggregate a power spectrum into 24 Zwicker Bark band energies (dB).
 * @param {Float64Array|Float32Array} power
 * @param {number} binHz
 * @returns {Float64Array}
 */
export function barkBandEnergies(power, binHz) {
  const out = new Float64Array(24);
  for (let b = 0; b < 24; b++) {
    const lo = Math.max(1, Math.floor(BARK_EDGES_HZ[b] / binHz));
    const hi = Math.min(power.length - 1, Math.ceil(BARK_EDGES_HZ[b + 1] / binHz));
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += power[k];
    out[b] = 10 * Math.log10(Math.max(1e-18, sum));
  }
  return out;
}

/**
 * Interpolate a 24-band Bark target curve onto arbitrary frequency centers (e.g. 1/3-octave).
 * @param {number[]} barkTarget Length-24 dB array
 * @param {ArrayLike<number>} centers Target frequencies in Hz
 * @returns {number[]}
 */
export function goldenCurveToThirdOctave(barkTarget, centers) {
  const out = new Array(centers.length);
  for (let i = 0; i < centers.length; i++) {
    const f = centers[i];
    if (f <= BARK_CENTERS_HZ[0]) {
      out[i] = barkTarget[0];
    } else if (f >= BARK_CENTERS_HZ[23]) {
      out[i] = barkTarget[23];
    } else {
      let lo = 0;
      while (lo < 22 && BARK_CENTERS_HZ[lo + 1] < f) lo++;
      const t = (Math.log2(f) - Math.log2(BARK_CENTERS_HZ[lo])) /
                (Math.log2(BARK_CENTERS_HZ[lo + 1]) - Math.log2(BARK_CENTERS_HZ[lo]));
      out[i] = barkTarget[lo] + t * (barkTarget[lo + 1] - barkTarget[lo]);
    }
  }
  return out;
}

/**
 * Genre target entries derived from golden-curves.json for seamless registration in GENRE_TARGETS.
 */
export const GOLDEN_GENRE_TARGETS = {
  modern_electronic: {
    name: "Modern Electronic (Golden)",
    lufs: GOLDEN_CURVES.Modern_Electronic.lufs,
    lufsTolerance: 1.0,
    truePeak: -1.0,
    tilt: -0.35,
    crest: [GOLDEN_CURVES.Modern_Electronic.crest - 1.5, GOLDEN_CURVES.Modern_Electronic.crest + 2.5],
    correlation: [0.25, 0.9],
    lowBoost: 1.5,
    airBoost: 0.5,
    overProcessedThresholdDb: GOLDEN_CURVES.Modern_Electronic.overProcessedThresholdDb,
    barkTarget: GOLDEN_CURVES.Modern_Electronic.barkTarget
  },
  audiophile_acoustic: {
    name: "Audiophile Acoustic (Golden)",
    lufs: GOLDEN_CURVES.Audiophile_Acoustic.lufs,
    lufsTolerance: 1.0,
    truePeak: -1.0,
    tilt: -0.75,
    crest: [GOLDEN_CURVES.Audiophile_Acoustic.crest - 1.5, GOLDEN_CURVES.Audiophile_Acoustic.crest + 4.5],
    correlation: [0.3, 0.95],
    lowBoost: 0.0,
    airBoost: 0.3,
    overProcessedThresholdDb: GOLDEN_CURVES.Audiophile_Acoustic.overProcessedThresholdDb,
    barkTarget: GOLDEN_CURVES.Audiophile_Acoustic.barkTarget
  }
};
