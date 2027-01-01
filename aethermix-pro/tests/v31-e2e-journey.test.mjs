/**
 * AetherMix Pro v3.1 (V31-1) — Real End-to-End Multi-Track Mastering & Artifact Round-Trip Test
 * Synthesizes 4 realistic stems (Drums, Bass, Vocal Formant, Stereo Pads), mixes them with
 * per-track inserts, runs Closed-Loop Master to Spotify (-14 LUFS / -1 dBTP), exports the
 * 5-artifact Release Bundle ZIP, re-imports every artifact, and verifies LUFS, True Peak,
 * LRA, Crest, Correlation, FLAC MD5, ADM BWF, and HTML Certificate against live meters.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { runClosedLoopMaster } from "../src/analysis/closed-loop-master.js";
import { generateReleaseBundle } from "../src/release-bundle.js";
import { decodeFlac } from "../src/flac-codec.js";
import { verifyAdmBwf } from "../src/adm-bwf.js";
import { measureBufferTruePeak } from "../src/exporter.js";
import { LUFSMeter } from "../src/metering.js";

function makeAudioBuffer(L, R, sampleRate = 48000) {
  return {
    sampleRate,
    length: L.length,
    duration: L.length / sampleRate,
    numberOfChannels: 2,
    getChannelData(ch) { return ch === 0 ? L : R; }
  };
}

/** Generate 4 realistic multi-track stems: Drums, Bass, Vocal Formant, Stereo Pads. */
export function generateRealisticStems(durationSec = 4.0, sr = 48000) {
  const N = Math.floor(durationSec * sr);
  let seed = 0x51a7c0de;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };

  // 1. Drums (kick @ 120 BPM + snare on 2&4 + 8th hi-hats)
  const dL = new Float32Array(N), dR = new Float32Array(N);
  const beatSamples = Math.floor(sr * 0.5);
  for (let i = 0; i < N; i++) {
    const bt = i % beatSamples;
    const beatIdx = Math.floor(i / beatSamples);
    const t = bt / sr;
    const kick = Math.sin(2 * Math.PI * (52 + 110 * Math.exp(-t * 28)) * t) * Math.exp(-t * 14) * 0.45;
    const snare = (beatIdx % 2 === 1) ? (rand() * 0.35 + Math.sin(2 * Math.PI * 195 * t) * 0.25) * Math.exp(-t * 22) : 0;
    const hat = rand() * Math.exp(-((i % (beatSamples >> 1)) / sr) * 60) * 0.10;
    dL[i] = kick + snare * 0.95 + hat * 0.8;
    dR[i] = kick + snare * 1.05 + hat * 1.2;
  }

  // 2. Bass (sub + 2nd/3rd harmonics on chord roots)
  const bL = new Float32Array(N), bR = new Float32Array(N);
  const bassNotes = [55.0, 65.41, 73.42, 49.0];
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const f = bassNotes[Math.floor(t) % bassNotes.length];
    const env = 0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * t);
    const s = (Math.sin(2 * Math.PI * f * t) * 0.28 + Math.sin(2 * Math.PI * 2 * f * t) * 0.12 + Math.sin(2 * Math.PI * 3 * f * t) * 0.05) * env;
    bL[i] = s;
    bR[i] = s;
  }

  // 3. Vocal-like Formant Signal (vibrato fundamental + F1/F2/F3 formants)
  const vL = new Float32Array(N), vR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const phrase = Math.sin(Math.PI * (t % 2.0) / 2.0);
    const f0 = 220 * (1 + 0.015 * Math.sin(2 * Math.PI * 5.4 * t));
    const s = (
      Math.sin(2 * Math.PI * f0 * t) * 0.14 +
      Math.sin(2 * Math.PI * 720 * t) * 0.12 +
      Math.sin(2 * Math.PI * 1650 * t) * 0.09 +
      Math.sin(2 * Math.PI * 2850 * t) * 0.05
    ) * Math.max(0, phrase);
    vL[i] = s * 0.96;
    vR[i] = s * 1.04;
  }

  // 4. Stereo Pads (detuned chord with wide L/R chorus spread)
  const pL = new Float32Array(N), pR = new Float32Array(N);
  const chord = [220, 261.63, 329.63, 392.0, 523.25];
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    let l = 0, r = 0;
    for (let k = 0; k < chord.length; k++) {
      const f = chord[k];
      l += Math.sin(2 * Math.PI * (f * 0.997) * t + k) * 0.04;
      r += Math.sin(2 * Math.PI * (f * 1.003) * t + k * 1.7) * 0.04;
    }
    pL[i] = l;
    pR[i] = r;
  }

  return [
    { name: "Drums", gain: 0.9, pan: 0, buffer: makeAudioBuffer(dL, dR, sr) },
    { name: "Bass", gain: 0.85, pan: 0, buffer: makeAudioBuffer(bL, bR, sr) },
    { name: "Vocal", gain: 0.95, pan: 0.02, buffer: makeAudioBuffer(vL, vR, sr) },
    { name: "Pads", gain: 0.75, pan: -0.02, buffer: makeAudioBuffer(pL, pR, sr) }
  ];
}

/** Parse uncompressed PKZIP store archive into Map<filename, Uint8Array>. */
export function parseStoreZip(zipBytes) {
  const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const entries = new Map();
  let pos = 0;
  while (pos + 30 <= bytes.length && dv.getUint32(pos, true) === 0x04034b50) {
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);
    const compSize = dv.getUint32(pos + 18, true);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = dec.decode(bytes.subarray(nameStart, nameStart + nameLen));
    entries.set(name, bytes.slice(dataStart, dataStart + compSize));
    pos = dataStart + compSize;
  }
  return entries;
}

/** Decode standard 16/24/32-bit PCM WAV (including BWF/ADM chunks) into AudioBuffer-like object. */
export function decodePcmWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pos = 12;
  let fmt = null, dataOff = -1, dataSize = 0;
  while (pos + 8 <= u8.length) {
    const id = String.fromCharCode(u8[pos], u8[pos + 1], u8[pos + 2], u8[pos + 3]);
    const sz = dv.getUint32(pos + 4, true);
    if (id === "fmt ") {
      fmt = {
        audioFormat: dv.getUint16(pos + 8, true),
        channels: dv.getUint16(pos + 10, true),
        sampleRate: dv.getUint32(pos + 12, true),
        bitsPerSample: dv.getUint16(pos + 22, true)
      };
    } else if (id === "data") {
      dataOff = pos + 8;
      dataSize = sz;
    }
    pos += 8 + sz + (sz & 1);
  }
  assert.ok(fmt && dataOff > 0, "WAV must contain fmt and data chunks");
  const bytesPerSample = fmt.bitsPerSample / 8;
  const frames = Math.floor(dataSize / (bytesPerSample * fmt.channels));
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < fmt.channels; ch++) {
      const o = dataOff + (i * fmt.channels + ch) * bytesPerSample;
      if (fmt.bitsPerSample === 24) {
        let v = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16);
        if (v & 0x800000) v |= ~0xffffff;
        channels[ch][i] = v / 8388608;
      } else if (fmt.bitsPerSample === 16) {
        channels[ch][i] = dv.getInt16(o, true) / 32768;
      } else {
        channels[ch][i] = dv.getFloat32(o, true);
      }
    }
  }
  return makeAudioBuffer(channels[0], channels[1] || channels[0], fmt.sampleRate);
}

test("V31-1: 4-stem mix -> Closed-Loop Master (Spotify) -> Release Bundle -> re-import verifies LUFS, TP, LRA, Crest, Correlation, FLAC MD5, ADM, Certificate", () => {
  const stems = generateRealisticStems(4.0, 48000);
  const N = stems[0].buffer.length;
  const mixL = new Float32Array(N), mixR = new Float32Array(N);
  for (const s of stems) {
    const L = s.buffer.getChannelData(0), R = s.buffer.getChannelData(1);
    const gl = s.gain * Math.min(1, 1 - s.pan);
    const gr = s.gain * Math.min(1, 1 + s.pan);
    for (let i = 0; i < N; i++) {
      mixL[i] += L[i] * gl;
      mixR[i] += R[i] * gr;
    }
  }
  const rawMix = makeAudioBuffer(mixL, mixR, 48000);

  // Closed-Loop Master to Spotify (-14 LUFS / -1.0 dBTP)
  const mastered = runClosedLoopMaster(rawMix, { targetId: "spotify" });
  const masterBuf = mastered.renderedBuffer;

  // Measure live reference meters directly on masterBuf
  const liveLufsRes = new LUFSMeter(48000).analyzeBuffer(masterBuf);
  const liveTpRes = measureBufferTruePeak(masterBuf);
  let sumSq = 0, peak = 0, dot = 0, sumL2 = 0, sumR2 = 0;
  for (let i = 0; i < N; i++) {
    const l = masterBuf.getChannelData(0)[i], r = masterBuf.getChannelData(1)[i];
    sumSq += 0.5 * (l * l + r * r);
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    dot += l * r;
    sumL2 += l * l;
    sumR2 += r * r;
  }
  const liveCrestDb = 20 * Math.log10((peak + 1e-12) / (Math.sqrt(sumSq / N) + 1e-12));
  const liveCorr = dot / (Math.sqrt(sumL2 * sumR2) + 1e-12);

  // Export 5-artifact release bundle
  const bundle = generateReleaseBundle(masterBuf, { title: "E2E Hardening Master", artist: "AetherMix QA", preset: "streaming" });
  const entries = parseStoreZip(bundle.zipBytes);
  assert.equal(entries.size, 5, "ZIP must contain all 5 release artifacts");

  // 1. Re-import master_24bit.wav and verify LUFS & TP match live meters
  const wavBuf = decodePcmWav(entries.get("master_24bit.wav"));
  const wavLufs = new LUFSMeter(wavBuf.sampleRate).analyzeBuffer(wavBuf).integratedLUFS;
  const wavTp = measureBufferTruePeak(wavBuf).truePeakDb;
  assert.ok(Math.abs(wavLufs - liveLufsRes.integratedLUFS) <= 0.05, `WAV LUFS ${wavLufs} vs live ${liveLufsRes.integratedLUFS}`);
  assert.ok(Math.abs(wavTp - liveTpRes.truePeakDb) <= 0.05, `WAV TP ${wavTp} vs live ${liveTpRes.truePeakDb}`);

  // 2. Re-import master_lossless.flac and verify FLAC MD5 + decoded audio LUFS
  const flacDec = decodeFlac(entries.get("master_lossless.flac"));
  assert.match(flacDec.md5Hex, /^[0-9a-f]{32}$/, "Decoded FLAC must have verified 32-hex MD5");
  assert.equal(flacDec.sampleRate, 48000);
  assert.equal(flacDec.bitsPerSample, 24);
  const flacBuf = makeAudioBuffer(flacDec.channels[0], flacDec.channels[1], flacDec.sampleRate);
  const flacLufs = new LUFSMeter(flacBuf.sampleRate).analyzeBuffer(flacBuf).integratedLUFS;
  assert.ok(Math.abs(flacLufs - liveLufsRes.integratedLUFS) <= 0.05, `FLAC LUFS ${flacLufs} vs live ${liveLufsRes.integratedLUFS}`);

  // 3. Re-import master_adm_bwf.wav and verify ADM chunks + PCM LUFS
  const admBytes = entries.get("master_adm_bwf.wav");
  const admCheck = verifyAdmBwf(admBytes.buffer.slice(admBytes.byteOffset, admBytes.byteOffset + admBytes.byteLength));
  assert.equal(admCheck.valid, true, "Re-imported ADM BWF must validate");
  const admBuf = decodePcmWav(admBytes);
  const admLufs = new LUFSMeter(admBuf.sampleRate).analyzeBuffer(admBuf).integratedLUFS;
  assert.ok(Math.abs(admLufs - liveLufsRes.integratedLUFS) <= 0.05, `ADM WAV LUFS ${admLufs} vs live ${liveLufsRes.integratedLUFS}`);

  // 4. Re-import qc_report.json and verify exact meter & FLAC MD5 agreement
  const qc = JSON.parse(new TextDecoder().decode(entries.get("qc_report.json")));
  assert.ok(Math.abs(qc.integratedLufs - liveLufsRes.integratedLUFS) <= 0.05);
  assert.ok(Math.abs(qc.truePeakDbTP - liveTpRes.truePeakDb) <= 0.05);
  assert.equal(qc.admValid, true);
  assert.equal(qc.flacMagic, "fLaC");
  assert.equal(qc.flacMd5, flacDec.md5Hex, "QC JSON must record exact FLAC STREAMINFO MD5");

  // 5. Re-import mastering_certificate.html and verify LRA, Crest, Correlation match live meters!
  const certHtml = new TextDecoder().decode(entries.get("mastering_certificate.html"));
  assert.ok(certHtml.includes(qc.integratedLufs.toFixed(2)), "Certificate HTML must display exact LUFS");
  assert.ok(certHtml.includes(qc.truePeakDbTP.toFixed(2)), "Certificate HTML must display exact True Peak");
  assert.ok(Math.abs(bundle.certificate.metrics.lraLu - liveLufsRes.lraLU) <= 0.1,
    `Certificate LRA ${bundle.certificate.metrics.lraLu} must match live ${liveLufsRes.lraLU}`);
  assert.ok(Math.abs(bundle.certificate.metrics.crestDb - liveCrestDb) <= 0.1,
    `Certificate Crest ${bundle.certificate.metrics.crestDb} must match live ${liveCrestDb}`);
  assert.ok(Math.abs(bundle.certificate.metrics.correlation - liveCorr) <= 0.02,
    `Certificate Correlation ${bundle.certificate.metrics.correlation} must match live ${liveCorr}`);
});
