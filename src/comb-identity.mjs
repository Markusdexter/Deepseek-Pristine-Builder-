/**
 * Comb identity from the Deepseek blueprint, kept as a fixture.
 * y[n] = x[n] + α x[n−D]
 * |H(f)| = sqrt(1 + α² + 2 α cos(2π f D / fs))
 * f_k = (2k+1) / (2τ)
 * This file does not add a 1–35 ms copy to a mix. A delay under one sample is a copy.
 */

function combMagnitude(alpha, freqHz, delaySamples, fs) {
  const tau = delaySamples / fs;
  const c = Math.cos(2 * Math.PI * freqHz * tau);
  return Math.sqrt(Math.max(0, 1 + alpha * alpha + 2 * alpha * c));
}

function combNotchHz(k, delaySamples, fs) {
  const tau = delaySamples / fs;
  if (!(tau > 0)) return null;
  return (2 * k + 1) / (2 * tau);
}

function delayAndSum(x, delaySamples, alpha) {
  const y = Float64Array.from(x);
  const d = Math.round(delaySamples);
  if (!(alpha !== 0) || d < 1) return y;
  for (let i = d; i < y.length; i++) y[i] = y[i] + alpha * x[i - d];
  return y;
}

function rms(x, from) {
  let s = 0;
  let n = 0;
  for (let i = from; i < x.length; i++) {
    s += x[i] * x[i];
    n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}

const fs = 48000;
const d = 48;
const n = Math.round(0.2 * fs);
const notch = combNotchHz(0, d, fs);
const sine = new Float64Array(n);
const w = (2 * Math.PI * notch) / fs;
for (let i = 0; i < n; i++) sine[i] = 0.2 * Math.sin(w * i);
const cancelled = delayAndSum(sine, d, 1);
const peak = new Float64Array(n);
const wp = (2 * Math.PI * 1000) / fs;
for (let i = 0; i < n; i++) peak[i] = 0.2 * Math.sin(wp * i);
const doubled = delayAndSum(peak, d, 1);
let s = 0;
let c = 0;
let m = 0;
for (let i = d; i < doubled.length; i++) {
  s += doubled[i] * Math.sin(wp * i);
  c += doubled[i] * Math.cos(wp * i);
  m++;
}
const amp = (2 * Math.hypot(s, c)) / m;
const tail = rms(cancelled, d);
const mag0 = combMagnitude(1, notch, d, fs);
const mag1 = combMagnitude(1, 1000, d, fs);
const copy = delayAndSum(sine, 0, 1);
let copied = true;
for (let i = 0; i < sine.length; i++) if (copy[i] !== sine[i]) copied = false;
const pass =
  notch === 500 &&
  mag0 === 0 &&
  tail < 1e-12 &&
  Math.abs(mag1 - 2) < 1e-12 &&
  Math.abs(amp - 0.4) < 1e-9 &&
  copied;
console.log(
  JSON.stringify(
    {
      pass,
      notchHz: notch,
      notchMagnitude: mag0,
      tailRms: tail,
      peakMagnitude: mag1,
      peakAmplitude: amp,
      zeroDelayIsCopy: copied,
    },
    null,
    2,
  ),
);
if (!pass) process.exit(1);
