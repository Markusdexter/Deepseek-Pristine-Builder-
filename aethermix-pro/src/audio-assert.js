/**
 * AetherMix Pro v2.0 Milestone 5 (V20-5) — Headless Audio QA Assertion Library
 *   Per godmode-master-compendium.md §5.1 (@audio/assert):
 *     - assertNoClipping, assertPeak, assertFrequency, assertLufs, assertPhaseCorrelation, runAudioQaSuite
 */

import { LUFSMeter, computeTruePeak4x } from "./metering.js";

export class AudioAssertionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "AudioAssertionError";
    this.details = details;
  }
}

function getChannel(buf, ch = 0) {
  if (!buf || typeof buf.getChannelData !== "function" || ch >= buf.numberOfChannels) {
    throw new AudioAssertionError("Invalid audio buffer or channel index: " + ch);
  }
  return buf.getChannelData(ch);
}

export function assertNoClipping(audioBuffer, opts = {}) {
  const maxAbs = Number(opts.maxAbs ?? 1.0);
  let worst = 0;
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const data = getChannel(audioBuffer, c);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) {
        throw new AudioAssertionError("Non-finite sample detected at ch=" + c + " i=" + i, { channel: c, index: i, value: v });
      }
      const a = Math.abs(v);
      if (a > worst) worst = a;
      if (a > maxAbs) {
        throw new AudioAssertionError(
          "Audio clipped at ch=" + c + " i=" + i + " (|" + v.toFixed(4) + "| > " + maxAbs + ")",
          { channel: c, index: i, value: v, maxAbs }
        );
      }
    }
  }
  if (Number.isFinite(opts.maxDbtp)) {
    let tpDb = -Infinity;
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      tpDb = Math.max(tpDb, computeTruePeak4x(getChannel(audioBuffer, c)).dbTP);
    }
    if (tpDb > opts.maxDbtp) {
      throw new AudioAssertionError(
        "True peak " + tpDb.toFixed(2) + " dBTP exceeds ceiling " + opts.maxDbtp + " dBTP",
        { truePeakDb: tpDb, maxDbtp: opts.maxDbtp }
      );
    }
  }
  return { ok: true, peakLinear: worst, peakDb: worst > 0 ? 20 * Math.log10(worst) : -Infinity };
}

export function assertPeak(audioBuffer, opts = {}) {
  const ch = Number(opts.channel ?? 0);
  const data = getChannel(audioBuffer, ch);
  let peakDb;
  if (opts.truePeak) {
    peakDb = computeTruePeak4x(data).dbTP;
  } else {
    let pk = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > pk) pk = a;
    }
    peakDb = pk > 0 ? 20 * Math.log10(pk) : -Infinity;
  }
  if (Number.isFinite(opts.maxDb) && peakDb > opts.maxDb) {
    throw new AudioAssertionError(
      "Channel " + ch + " peak " + peakDb.toFixed(2) + " dBFS exceeds maxDb " + opts.maxDb,
      { channel: ch, peakDb, maxDb: opts.maxDb }
    );
  }
  if (Number.isFinite(opts.minDb) && peakDb < opts.minDb) {
    throw new AudioAssertionError(
      "Channel " + ch + " peak " + peakDb.toFixed(2) + " dBFS is below minDb " + opts.minDb,
      { channel: ch, peakDb, minDb: opts.minDb }
    );
  }
  return { ok: true, channel: ch, peakDb };
}

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang), wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1, curIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
        const nRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nRe;
      }
    }
  }
}

export function assertFrequency(audioBuffer, opts = {}) {
  const [lowHz, highHz] = opts.band || [20, 20000];
  const ch = Number(opts.channel ?? 0);
  const data = getChannel(audioBuffer, ch);
  const sr = audioBuffer.sampleRate || 48000;
  const N = Math.max(256, 1 << Math.round(Math.log2(opts.fftSize ?? Math.min(8192, data.length))));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const copyLen = Math.min(N, data.length);
  for (let i = 0; i < copyLen; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (copyLen - 1)));
    re[i] = data[i] * w;
  }
  fftRadix2(re, im);

  const binHz = sr / N;
  const lo = Math.max(0, Math.floor(lowHz / binHz));
  const hi = Math.min(N >> 1, Math.ceil(highHz / binHz));
  let bandPower = 0;
  const norm = 1 / (N * N * 0.125);
  for (let k = lo; k <= hi; k++) {
    bandPower += (re[k] * re[k] + im[k] * im[k]) * norm;
  }
  const energyDb = 10 * Math.log10(Math.max(1e-12, bandPower));
  if (Number.isFinite(opts.minEnergyDb) && energyDb < opts.minEnergyDb) {
    throw new AudioAssertionError(
      "Band [" + lowHz + ", " + highHz + "] Hz energy " + energyDb.toFixed(2) + " dBFS < minEnergyDb " + opts.minEnergyDb,
      { band: [lowHz, highHz], energyDb, minEnergyDb: opts.minEnergyDb }
    );
  }
  if (Number.isFinite(opts.maxEnergyDb) && energyDb > opts.maxEnergyDb) {
    throw new AudioAssertionError(
      "Band [" + lowHz + ", " + highHz + "] Hz energy " + energyDb.toFixed(2) + " dBFS > maxEnergyDb " + opts.maxEnergyDb,
      { band: [lowHz, highHz], energyDb, maxEnergyDb: opts.maxEnergyDb }
    );
  }
  return { ok: true, band: [lowHz, highHz], energyDb };
}

export function assertLufs(audioBuffer, opts = {}) {
  const m = new LUFSMeter(audioBuffer.sampleRate || 48000).analyzeBuffer(audioBuffer);
  const lufs = m.integratedLUFS;
  if (Number.isFinite(opts.minLufs) && lufs < opts.minLufs) {
    throw new AudioAssertionError("Integrated LUFS " + lufs.toFixed(2) + " < minLufs " + opts.minLufs, { lufs, minLufs: opts.minLufs });
  }
  if (Number.isFinite(opts.maxLufs) && lufs > opts.maxLufs) {
    throw new AudioAssertionError("Integrated LUFS " + lufs.toFixed(2) + " > maxLufs " + opts.maxLufs, { lufs, maxLufs: opts.maxLufs });
  }
  return { ok: true, integratedLUFS: lufs, lraLU: m.lraLU };
}

export function assertPhaseCorrelation(audioBuffer, opts = {}) {
  if (audioBuffer.numberOfChannels < 2) return { ok: true, correlation: 1.0 };
  const L = getChannel(audioBuffer, 0);
  const R = getChannel(audioBuffer, 1);
  let dot = 0, eL = 0, eR = 0;
  for (let i = 0; i < L.length; i++) {
    dot += L[i] * R[i]; eL += L[i] * L[i]; eR += R[i] * R[i];
  }
  const corr = (eL > 0 && eR > 0) ? (dot / Math.sqrt(eL * eR)) : 1.0;
  if (Number.isFinite(opts.minCorrelation) && corr < opts.minCorrelation) {
    throw new AudioAssertionError(
      "Stereo phase correlation " + corr.toFixed(3) + " < minCorrelation " + opts.minCorrelation,
      { correlation: corr, minCorrelation: opts.minCorrelation }
    );
  }
  return { ok: true, correlation: corr };
}

export function runAudioQaSuite(audioBuffer, checks = {}) {
  const results = [];
  const run = (name, fn) => {
    try {
      const data = fn();
      results.push({ name, passed: true, ...data });
    } catch (err) {
      results.push({ name, passed: false, error: err.message });
      if (checks.throwOnFail) throw err;
    }
  };
  if (checks.noClipping) run("noClipping", () => assertNoClipping(audioBuffer, checks.noClipping === true ? {} : checks.noClipping));
  if (checks.peak) run("peak", () => assertPeak(audioBuffer, checks.peak));
  if (checks.frequency) run("frequency", () => assertFrequency(audioBuffer, checks.frequency));
  if (checks.lufs) run("lufs", () => assertLufs(audioBuffer, checks.lufs));
  if (checks.phaseCorrelation) run("phaseCorrelation", () => assertPhaseCorrelation(audioBuffer, checks.phaseCorrelation));
  return { passed: results.every((r) => r.passed), results };
}
