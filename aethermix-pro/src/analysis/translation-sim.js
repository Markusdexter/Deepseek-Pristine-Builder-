/**
 * AetherMix Pro v2.5 (V25-3) — Automated Mix-Bus Translation Simulator
 * Simulates 5 real-world listening environments (Car Cabin, Smartphone, Club PA,
 * Studio Nearfield, Consumer Earbuds) via cascaded biquad EQ & mono folddown.
 */

export const TRANSLATION_PROFILES = Object.freeze({
  car: {
    id: "car",
    name: "Car Cabin",
    mono: false,
    filters: [
      { type: "hp", freq: 42, q: 0.707 },
      { type: "peaking", freq: 75, q: 1.2, gainDb: 3.5 },
      { type: "peaking", freq: 380, q: 1.1, gainDb: -2.5 },
      { type: "lp", freq: 14500, q: 0.707 }
    ]
  },
  phone: {
    id: "phone",
    name: "Smartphone Speaker",
    mono: true,
    filters: [
      { type: "hp", freq: 320, q: 0.85 },
      { type: "hp", freq: 320, q: 0.85 },
      { type: "peaking", freq: 2200, q: 1.4, gainDb: 4.5 },
      { type: "lp", freq: 7500, q: 0.707 }
    ]
  },
  club: {
    id: "club",
    name: "Club PA",
    mono: false,
    filters: [
      { type: "hp", freq: 30, q: 0.707 },
      { type: "peaking", freq: 55, q: 1.1, gainDb: 5.0 },
      { type: "peaking", freq: 3200, q: 1.3, gainDb: 2.5 },
      { type: "lp", freq: 16000, q: 0.707 }
    ]
  },
  nearfield: {
    id: "nearfield",
    name: "Studio Nearfield",
    mono: false,
    filters: [
      { type: "hp", freq: 38, q: 0.707 },
      { type: "peaking", freq: 250, q: 1.5, gainDb: -0.8 },
      { type: "lp", freq: 20000, q: 0.707 }
    ]
  },
  earbuds: {
    id: "earbuds",
    name: "Consumer Earbuds",
    mono: false,
    filters: [
      { type: "hp", freq: 45, q: 0.707 },
      { type: "peaking", freq: 90, q: 1.0, gainDb: 2.5 },
      { type: "peaking", freq: 900, q: 1.1, gainDb: -2.0 },
      { type: "peaking", freq: 5500, q: 1.2, gainDb: 3.0 }
    ]
  }
});

function designBiquad(spec, sr) {
  const f = Math.max(20, Math.min(sr * 0.45, spec.freq));
  const Q = Math.max(0.25, spec.q || 0.707);
  const w0 = (2 * Math.PI * f) / sr;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / (2 * Q);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (spec.type === "hp") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (spec.type === "lp") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    const A = Math.pow(10, (spec.gainDb || 0) / 40);
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyInPlace(arr, c) {
  let z1 = 0, z2 = 0;
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    arr[i] = y;
  }
}

function rmsLinear(L, R) {
  let s = 0;
  for (let i = 0; i < L.length; i++) s += 0.5 * (L[i] * L[i] + R[i] * R[i]);
  return Math.sqrt(s / Math.max(1, L.length));
}

/**
 * Simulate playback of audioBuffer through a target translation profile.
 */
export function simulateTranslation(audioBuffer, profileId = "car") {
  const profile = TRANSLATION_PROFILES[profileId];
  if (!profile) throw new RangeError(`Unknown translation profile: ${profileId}`);
  const sr = audioBuffer.sampleRate || 48000;
  const n = audioBuffer.length || 0;
  const srcL = audioBuffer.getChannelData(0);
  const srcR = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : srcL;

  const outL = Float32Array.from(srcL);
  const outR = Float32Array.from(srcR);
  if (profile.mono) {
    for (let i = 0; i < n; i++) {
      const m = 0.5 * (outL[i] + outR[i]);
      outL[i] = m;
      outR[i] = m;
    }
  }

  for (const f of profile.filters) {
    const c = designBiquad(f, sr);
    applyInPlace(outL, c);
    if (profile.mono) outR.set(outL);
    else applyInPlace(outR, c);
  }

  const inRms = rmsLinear(srcL, srcR);
  const outRms = rmsLinear(outL, outR);
  const rmsDeltaDb = inRms > 1e-8 && outRms > 1e-8 ? 20 * Math.log10(outRms / inRms) : 0;
  const penalty = Math.min(100, Math.abs(rmsDeltaDb) * 6.5);
  const translationScore = Math.max(0, Math.min(100, Math.round(100 - penalty)));

  return {
    profile: { id: profile.id, name: profile.name, mono: profile.mono },
    buffer: { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: (ch) => (ch === 0 ? outL : outR) },
    rmsDeltaDb: Number(rmsDeltaDb.toFixed(2)),
    translationScore
  };
}

/**
 * Run all 5 translation profiles and compute aggregate translation report.
 */
export function runTranslationReport(audioBuffer) {
  const ids = Object.keys(TRANSLATION_PROFILES);
  const profiles = ids.map((id) => {
    const r = simulateTranslation(audioBuffer, id);
    return { id, name: r.profile.name, mono: r.profile.mono, rmsDeltaDb: r.rmsDeltaDb, translationScore: r.translationScore };
  });
  const averageScore = Math.round(profiles.reduce((s, p) => s + p.translationScore, 0) / profiles.length);
  const weakest = profiles.reduce((min, p) => (p.translationScore < min.translationScore ? p : min), profiles[0]);
  return { profiles, averageScore, weakestProfile: weakest.id };
}
