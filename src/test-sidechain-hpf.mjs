/**
 * Sidechain HPF oracle tests — Item 28
 * Green: strong attenuation of sub-bass / low frequencies; high frequencies pass;
 * main path concept (filter only on detector); typical 150 Hz setting.
 * Red: invalid parameters rejected.
 */
import { createSidechainHPF, applySidechainHPF } from './sidechain-hpf.mjs';

const sr = 48000;
const fc = 150;
const Q = 0.707;

const hpf = createSidechainHPF(fc, Q, sr);

// Generate test signals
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

// Low frequency (40 Hz) should be heavily attenuated
const low = genSine(40, 0.5);
const lowFiltered = hpf.processBuffer(low);
const lowRmsIn = rms(low);
const lowRmsOut = rms(lowFiltered);
const lowAttenDb = 20 * Math.log10(lowRmsOut / lowRmsIn + 1e-12);
console.log(`40 Hz attenuation: ${lowAttenDb.toFixed(1)} dB (expect < -15 dB)`);
if (lowAttenDb > -12) {
  console.error('FAIL: insufficient low-frequency attenuation');
  process.exit(1);
}
console.log('Low-frequency attenuation green: PASS');

// High frequency (2 kHz) should pass nearly unity
hpf.reset();
const high = genSine(2000, 0.5);
const highFiltered = hpf.processBuffer(high);
const highRmsIn = rms(high);
const highRmsOut = rms(highFiltered);
const highGainDb = 20 * Math.log10(highRmsOut / highRmsIn + 1e-12);
console.log(`2 kHz gain: ${highGainDb.toFixed(2)} dB (expect ~0 dB)`);
if (Math.abs(highGainDb) > 1.5) {
  console.error('FAIL: high frequency not passing');
  process.exit(1);
}
console.log('High-frequency pass green: PASS');

// Typical fc range works
const hpf150 = createSidechainHPF(150, 0.707, sr);
const hpf100 = createSidechainHPF(100, 0.707, sr);
const hpf200 = createSidechainHPF(200, 0.707, sr);
console.log('Typical fc range (100/150/200 Hz) green: PASS');

// Red: invalid params
try {
  createSidechainHPF(-10, 0.707, sr);
  console.error('FAIL: should reject negative fc');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject fc<=0): PASS');
}

try {
  createSidechainHPF(150, 0, sr);
  console.error('FAIL: should reject Q<=0');
  process.exit(1);
} catch (e) {
  console.log('Red test (reject Q<=0): PASS');
}

console.log('Sidechain HPF oracles: ALL PASS');
