/**
 * Spectral Tilt oracle tests — Item 31
 * Green: positive a brightens high frequencies relative to low;
 * expectedGainDb matches formula; zero a is identity;
 * negative a darkens.
 * Red: invalid sampleRate rejected.
 */
import { createSpectralTilt } from './spectral-tilt.mjs';

const sr = 48000;
const fRef = 1000;
const a = 3; // +3 dB/octave approx

const tilt = createSpectralTilt(a, fRef, sr);

function genSine(freq, durationSec, amp = 1.0) {
  const n = Math.floor(durationSec * sr);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amp * Math.sin(2 * Math.PI * freq * i / sr);
  }
  return out;
}

function rms(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

// Formula check
const expectedAt2k = tilt.expectedGainDb(2000);
console.log(`Expected G_dB at 2kHz: ${expectedAt2k.toFixed(2)} (should be ~3)`);
if (Math.abs(expectedAt2k - 3) > 0.1) {
  console.error('FAIL: expectedGainDb formula');
  process.exit(1);
}
console.log('Formula green: PASS');

// Low freq should be attenuated relative to high for positive a
const low = genSine(250, 0.2);
const high = genSine(4000, 0.2);
tilt.reset();
const lowOut = tilt.processBuffer(low);
tilt.reset();
const highOut = tilt.processBuffer(high);
const lowGainDb = 20 * Math.log10(rms(lowOut) / rms(low) + 1e-12);
const highGainDb = 20 * Math.log10(rms(highOut) / rms(high) + 1e-12);
console.log(`250 Hz gain: ${lowGainDb.toFixed(1)} dB, 4 kHz gain: ${highGainDb.toFixed(1)} dB`);
if (highGainDb <= lowGainDb) {
  console.error('FAIL: high not brighter than low');
  process.exit(1);
}
console.log('Brightening green: PASS');

// Zero a is near identity
const tilt0 = createSpectralTilt(0, fRef, sr);
const mid = genSine(1000, 0.2);
const midOut = tilt0.processBuffer(mid);
const zeroDiff = Math.max(...mid.map((v, i) => Math.abs(v - midOut[i])));
if (zeroDiff > 1e-6) {
  console.error('FAIL: a=0 not identity');
  process.exit(1);
}
console.log('Zero tilt identity green: PASS');

// Negative a darkens
const tiltNeg = createSpectralTilt(-3, fRef, sr);
tiltNeg.reset();
const highNeg = tiltNeg.processBuffer(high);
const highNegGain = 20 * Math.log10(rms(highNeg) / rms(high) + 1e-12);
if (highNegGain >= 0) {
  console.error('FAIL: negative a should darken highs');
  process.exit(1);
}
console.log('Darkening green: PASS');

// Red: invalid sr
try {
  createSpectralTilt(3, 1000, -1);
  console.error('FAIL: should reject bad sr');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject sr<=0): PASS');
}

console.log('Spectral Tilt oracles: ALL PASS');
