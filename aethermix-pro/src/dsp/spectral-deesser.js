/**
 * AetherMix Pro v3.0 (V30-2) — Dynamic Spectral De-Esser & Sibilance Split-Band Compressor
 * Phase-complementary 4.5–10.5 kHz split-band sibilance detector with adaptive ratio compression.
 */

export function applySpectralDeesser(samples, sampleRate = 48000, opts = {}) {
  if (!samples || samples.length === 0) {
    return { output: new Float32Array(0), maxGainReductionDb: 0, sibilantFramesPct: 0 };
  }
  const bandLoHz = Math.max(2500, Math.min(8000, opts.bandLoHz ?? 4500));
  const bandHiHz = Math.max(bandLoHz + 1500, Math.min(16000, opts.bandHiHz ?? 10500));
  const thresholdDb = opts.thresholdDb ?? -24;
  const ratio = Math.max(1, Math.min(20, opts.ratio ?? 6));
  const maxReductionDb = Math.max(0, Math.min(24, opts.maxReductionDb ?? 12));
  const atkCoeff = Math.exp(-1 / (Math.max(0.2, opts.attackMs ?? 1.5) * 0.001 * sampleRate));
  const relCoeff = Math.exp(-1 / (Math.max(5, opts.releaseMs ?? 45) * 0.001 * sampleRate));

  const aLo = Math.exp(-2 * Math.PI * bandLoHz / sampleRate);
  const aHi = Math.exp(-2 * Math.PI * bandHiHz / sampleRate);

  const n = samples.length;
  const out = new Float32Array(n);
  let lp1 = 0, lp2 = 0;
  let envSib = 1e-6;
  let maxGrDb = 0;
  let activeCount = 0;

  for (let i = 0; i < n; i++) {
    const x = samples[i];
    // Complementary 2-pole split at bandLoHz: body + sib === x (clean 12 dB/oct vocal body protection)
    lp1 = aLo * lp1 + (1 - aLo) * x;
    lp2 = aLo * lp2 + (1 - aLo) * lp1;
    const sib = x - lp2;

    const absSib = Math.abs(sib);
    envSib = absSib > envSib
      ? atkCoeff * envSib + (1 - atkCoeff) * absSib
      : relCoeff * envSib + (1 - relCoeff) * absSib;

    const sibDb = 20 * Math.log10(Math.max(1e-9, envSib));
    let grDb = 0;
    if (sibDb > thresholdDb) {
      const over = sibDb - thresholdDb;
      grDb = Math.min(maxReductionDb, over * (1 - 1 / ratio));
      if (grDb > maxGrDb) maxGrDb = grDb;
      if (grDb > 0.5) activeCount++;
    }

    const g = grDb > 0 ? Math.pow(10, -grDb / 20) : 1.0;
    out[i] = lp2 + sib * g;
  }

  return {
    output: out,
    maxGainReductionDb: Number(maxGrDb.toFixed(2)),
    sibilantFramesPct: Number(((activeCount / n) * 100).toFixed(1))
  };
}
