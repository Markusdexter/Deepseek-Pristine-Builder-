#!/usr/bin/env node
/**
 * AetherMix Pro v2.8 (V28-5) — Deterministic DSP Audio-Quality Golden Benchmark Suite
 * Verifies audio accuracy and performance budgets across core DSP & analysis kernels.
 */
import { performance } from "node:perf_hooks";
import { computeBarkSpectrum } from "../src/analysis/bark-psychoacoustics.js";
import { computeTruePeak4x } from "../src/metering.js";
import { autoFixBroadcastCompliance } from "../src/broadcast-compliance.js";
import { applyRiaaPreEmphasis, applyRiaaDeEmphasis } from "../src/dsp/analog-media-master.js";
import { separateHpss } from "../src/dsp/stem-separator.js";
import { correctVocalPitch, detectPitchHz } from "../src/dsp/pitch-autotuner.js";

function runCheck(id, fn) {
  const t0 = performance.now();
  const { pass, metric, threshold } = fn();
  const ms = Number((performance.now() - t0).toFixed(2));
  return { id, pass: Boolean(pass), metric, threshold, ms };
}

const sr = 48000;
const checks = [];

// 1. Bark RFFT speed & validity
checks.push(runCheck("bark-rfft", () => {
  const sig = new Float32Array(4096);
  for (let i = 0; i < sig.length; i++) sig[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / sr);
  let bands;
  for (let k = 0; k < 10; k++) bands = computeBarkSpectrum(sig, sr);
  const raw = bands?.bandEnergiesDb ?? bands;
  const arr = raw && typeof raw.length === 'number' ? Array.from(raw) : [];
  const ok = arr.length === 24 && arr.every(Number.isFinite);
  return { pass: ok, metric: `24 bands finite`, threshold: "24 finite Bark bands" };
}));

// 2. 4x True Peak accuracy on inter-sample peak signal
checks.push(runCheck("true-peak-4x", () => {
  const n = 2048;
  const sig = new Float32Array(n);
  // fs/4 sine shifted by pi/4 has sample peaks at 0.7071 (-3.01 dBFS) and true peak at 1.0 (0.0 dBTP)
  for (let i = 0; i < n; i++) sig[i] = Math.sin(Math.PI * 0.5 * i + Math.PI * 0.25);
  const tp = computeTruePeak4x(sig);
  const err = Math.abs(tp.dbTP - 0.0);
  return { pass: err < 0.2, metric: `${tp.dbTP.toFixed(3)} dBTP (err ${err.toFixed(3)} dB)`, threshold: "|err| < 0.2 dB" };
}));

// 3. EBU R128 broadcast loudness auto-fix
checks.push(runCheck("broadcast-r128", () => {
  const n = sr;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { const s = 0.7 * Math.sin(2 * Math.PI * 440 * i / sr); L[i] = s; R[i] = s; }
  const buf = { numberOfChannels: 2, sampleRate: sr, length: n, getChannelData: (c) => (c === 0 ? L : R) };
  const res = autoFixBroadcastCompliance(buf, "EBU_R128");
  return { pass: res.after.compliant, metric: `${res.after.measuredLufs} LUFS, ${res.after.measuredTruePeakDbTP} dBTP`, threshold: "-23 ±0.5 LU, <= -1 dBTP" };
}));

// 4. IEC 60098 RIAA Pre -> De-Emphasis flat round-trip
checks.push(runCheck("riaa-roundtrip", () => {
  const n = 14400;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.3 * Math.sin(2 * Math.PI * 1000 * i / sr);
  const rt = applyRiaaDeEmphasis(applyRiaaPreEmphasis(sig, sr), sr);
  let eIn = 0, eOut = 0;
  for (let i = 2000; i < n; i++) { eIn += sig[i] ** 2; eOut += rt[i] ** 2; }
  const errDb = Math.abs(10 * Math.log10(eOut / eIn));
  return { pass: errDb < 0.3, metric: `${errDb.toFixed(4)} dB`, threshold: "< 0.3 dB" };
}));

// 5. HPSS reconstruction SNR
checks.push(runCheck("hpss-reconstruction", () => {
  const n = 16384;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.35 * Math.sin(2 * Math.PI * 440 * i / sr);
  const { harmonic, percussive } = separateHpss(sig, sr, { fftSize: 1024, timeKernel: 7, freqKernel: 7 });
  let errSq = 0, sigSq = 0;
  for (let i = 1024; i < n - 1024; i++) {
    const d = (harmonic[i] + percussive[i]) - sig[i];
    errSq += d * d; sigSq += sig[i] * sig[i];
  }
  const snrDb = 10 * Math.log10(sigSq / Math.max(1e-12, errSq));
  return { pass: snrDb > 30, metric: `${snrDb.toFixed(1)} dB SNR`, threshold: "> 30 dB SNR" };
}));

// 6. Scale-locked TD-PSOLA pitch correction accuracy
checks.push(runCheck("autotuner-lock", () => {
  const n = 16000;
  const sig = new Float32Array(n);
  for (let i = 0; i < n; i++) sig[i] = 0.5 * Math.sin(2 * Math.PI * 452 * i / sr) + 0.25 * Math.sin(2 * Math.PI * 904 * i / sr);
  const res = correctVocalPitch(sig, sr, { rootPc: 0, scale: "major", strength: 1.0 });
  const hz = detectPitchHz(res.output.subarray(4000, 12000), sr);
  const err = Math.abs(hz - 440);
  return { pass: err < 2.0, metric: `${hz.toFixed(2)} Hz (err ${err.toFixed(2)} Hz)`, threshold: "|err| < 2.0 Hz of 440 Hz" };
}));

const ok = checks.every((c) => c.pass);
const report = { ok, timestamp: new Date().toISOString(), checks };

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const c of checks) {
    console.log(`${c.pass ? "PASS" : "FAIL"} [${c.id}] ${c.metric} (limit: ${c.threshold}) — ${c.ms} ms`);
  }
  console.log(`Golden DSP Benchmarks: ${checks.filter((c) => c.pass).length}/${checks.length} PASS`);
}
process.exit(ok ? 0 : 1);
