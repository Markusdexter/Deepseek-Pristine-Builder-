/**
 * AetherMix Pro v2.6 (V26-1) — Binaural 5.1 / 7.1.4 Virtual Room & Head-Tracked HRTF Monitor Renderer
 * Implements Woodworth spherical-head ITD fractional delay, contralateral head-shadow ILD filtering,
 * height-channel pinna elevation cues, head-tracking yaw/pitch rotation, and early room reflections.
 */

export const SPEAKER_LAYOUTS = Object.freeze({
  "5.1": Object.freeze([
    { id: "L",   az: -30,  el: 0,  lfe: false },
    { id: "R",   az: 30,   el: 0,  lfe: false },
    { id: "C",   az: 0,    el: 0,  lfe: false },
    { id: "LFE", az: 0,    el: 0,  lfe: true  },
    { id: "Ls",  az: -110, el: 0,  lfe: false },
    { id: "Rs",  az: 110,  el: 0,  lfe: false }
  ]),
  "7.1.4": Object.freeze([
    { id: "L",   az: -30,  el: 0,  lfe: false },
    { id: "R",   az: 30,   el: 0,  lfe: false },
    { id: "C",   az: 0,    el: 0,  lfe: false },
    { id: "LFE", az: 0,    el: 0,  lfe: true  },
    { id: "Ls",  az: -90,  el: 0,  lfe: false },
    { id: "Rs",  az: 90,   el: 0,  lfe: false },
    { id: "Lrs", az: -135, el: 0,  lfe: false },
    { id: "Rrs", az: 135,  el: 0,  lfe: false },
    { id: "Ltf", az: -45,  el: 45, lfe: false },
    { id: "Rtf", az: 45,   el: 45, lfe: false },
    { id: "Ltr", az: -135, el: 45, lfe: false },
    { id: "Rtr", az: 135,  el: 45, lfe: false }
  ])
});

const HEAD_RADIUS_M = 0.0875;
const SPEED_OF_SOUND = 343.0;

function wrapDeg(d) {
  let a = ((d + 180) % 360 + 360) % 360 - 180;
  return a;
}

/**
 * Woodworth spherical-head Interaural Time Difference (seconds).
 * Positive azimuth (source to listener's right) returns positive ITD (left ear delayed).
 */
export function computeWoodworthItdSec(azimuthDeg, elevationDeg = 0) {
  const az = wrapDeg(azimuthDeg);
  const absAz = Math.abs(az);
  const theta = (Math.min(absAz, 180 - absAz) * Math.PI) / 180;
  const elRad = (Math.max(-90, Math.min(90, elevationDeg)) * Math.PI) / 180;
  const mag = (HEAD_RADIUS_M / SPEED_OF_SOUND) * (theta + Math.sin(theta)) * Math.cos(elRad);
  return az >= 0 ? mag : -mag;
}

/**
 * Render a 1..12 channel buffer into stereo binaural headphone audio with head tracking & virtual room.
 */
export function renderBinauralMonitor(buffer, opts = {}) {
  const sr = buffer.sampleRate || 48000;
  const n = buffer.length || 0;
  const chCount = buffer.numberOfChannels || 0;
  const layoutKey = opts.layout === "7.1.4" ? "7.1.4" : "5.1";
  const layout = SPEAKER_LAYOUTS[layoutKey];
  const yawDeg = Number(opts.yawDeg) || 0;
  const pitchDeg = Math.max(-60, Math.min(60, Number(opts.pitchDeg) || 0));
  const roomMix = Math.max(0, Math.min(0.4, typeof opts.roomMix === "number" ? opts.roomMix : 0.12));

  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  if (n === 0 || chCount === 0) {
    return {
      buffer: { sampleRate: sr, numberOfChannels: 2, length: 0, getChannelData: (c) => (c === 0 ? outL : outR) },
      layout: layoutKey, yawDeg, pitchDeg, maxItdMs: 0
    };
  }

  let maxItdSec = 0;
  const norm = 1 / Math.sqrt(Math.max(1, Math.min(chCount, layout.length)));

  for (let c = 0; c < Math.min(chCount, layout.length); c++) {
    const spk = layout[c];
    const src = buffer.getChannelData(c);

    if (spk.lfe) {
      for (let i = 0; i < n; i++) {
        const s = src[i] * 0.5 * norm;
        outL[i] += s;
        outR[i] += s;
      }
      continue;
    }

    const relAz = wrapDeg(spk.az - yawDeg);
    const relEl = Math.max(-90, Math.min(90, spk.el - pitchDeg));
    const itdSec = computeWoodworthItdSec(relAz, relEl);
    if (Math.abs(itdSec) > maxItdSec) maxItdSec = Math.abs(itdSec);

    const itdSmp = Math.abs(itdSec) * sr;
    const dInt = Math.floor(itdSmp);
    const dFrac = itdSmp - dInt;

    // Head-shadow ILD gain + contralateral 1-pole low-pass shadow
    const sideAmt = Math.sin((Math.abs(relAz) * Math.PI) / 180) * Math.cos((relEl * Math.PI) / 180);
    const nearGain = (1 + 0.22 * sideAmt) * norm;
    const farGain = (1 - 0.35 * sideAmt) * norm;
    const shadowAlpha = Math.exp((-2 * Math.PI * (2200 + 6000 * (1 - sideAmt))) / sr);
    const elevBright = 1 + 0.12 * Math.sin((relEl * Math.PI) / 180);

    const rightIsNear = relAz >= 0;
    let lpState = 0;

    for (let i = 0; i < n; i++) {
      const x = src[i] * elevBright;
      const idx0 = i - dInt;
      const s0 = idx0 >= 0 ? src[idx0] : 0;
      const s1 = idx0 - 1 >= 0 ? src[idx0 - 1] : 0;
      const delayed = (s0 + (s1 - s0) * dFrac) * elevBright;
      // 1-pole head shadow on contralateral ear
      lpState = (1 - shadowAlpha) * delayed + shadowAlpha * lpState;

      if (rightIsNear) {
        outR[i] += x * nearGain;
        outL[i] += lpState * farGain;
      } else {
        outL[i] += x * nearGain;
        outR[i] += lpState * farGain;
      }
    }
  }

  // Subtle virtual studio early reflections (11 ms / 17 ms cross-taps)
  if (roomMix > 0) {
    const d1 = Math.max(1, Math.round(sr * 0.011));
    const d2 = Math.max(1, Math.round(sr * 0.017));
    const dryL = Float32Array.from(outL);
    const dryR = Float32Array.from(outR);
    for (let i = 0; i < n; i++) {
      const rL = (i >= d1 ? dryR[i - d1] * 0.6 : 0) + (i >= d2 ? dryL[i - d2] * 0.35 : 0);
      const rR = (i >= d1 ? dryL[i - d1] * 0.6 : 0) + (i >= d2 ? dryR[i - d2] * 0.35 : 0);
      outL[i] += rL * roomMix;
      outR[i] += rR * roomMix;
    }
  }

  return {
    buffer: { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: (c) => (c === 0 ? outL : outR) },
    layout: layoutKey,
    yawDeg,
    pitchDeg,
    maxItdMs: Number((maxItdSec * 1000).toFixed(3))
  };
}
