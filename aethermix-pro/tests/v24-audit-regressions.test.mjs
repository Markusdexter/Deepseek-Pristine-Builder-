import test from "node:test";
import assert from "node:assert/strict";
import { computeTruePeak4x, LUFSMeter } from "../src/metering.js";
import { resampleChannel, resampleBuffer } from "../src/resample.js";
import { encodeWavArrayBuffer, ExportCancelledError } from "../src/exporter.js";
import { encodeFlac, decodeFlac } from "../src/flac-codec.js";
import { truePeakScan } from "../src/analysis/dsp-core.js";

function mkBuf(channels, sampleRate = 48000) {
  return {
    sampleRate,
    numberOfChannels: channels.length,
    length: channels[0] ? channels[0].length : 0,
    getChannelData: (c) => channels[c]
  };
}

test("Audit-1: computeTruePeak4x handles 0/1/2-sample, leading/trailing edge ISP, and time-reversal symmetry", () => {
  const empty = computeTruePeak4x(new Float32Array(0));
  assert.equal(empty.linear, 0);
  assert.equal(empty.dbTP, -100);

  const one = computeTruePeak4x(new Float32Array([0.5]));
  assert.ok(Math.abs(one.samplePeakDb - (-6.0206)) < 0.01);

  // Leading-edge and 2-sample inter-sample overshoot: [1, 1] reconstructs > 1.0 between samples
  const two = computeTruePeak4x(new Float32Array([1, 1]));
  assert.ok(two.linear > 1.05, `Expected 2-sample [1,1] ISP > 1.05, got ${two.linear}`);

  const lead = new Float32Array(32);
  lead[0] = 1; lead[1] = 1;
  const tpLead = computeTruePeak4x(lead);
  assert.ok(tpLead.linear > 1.05, `Expected leading-edge ISP > 1.05, got ${tpLead.linear}`);

  const tail = new Float32Array(32);
  tail[30] = 1; tail[31] = 1;
  const tpTail = computeTruePeak4x(tail);
  assert.ok(tpTail.linear > 1.05, `Expected trailing-edge ISP > 1.05, got ${tpTail.linear}`);

  // Symmetric polyphase window => time-reversed signal has identical true peak
  const asym = new Float32Array(64);
  for (let i = 10; i < 40; i++) asym[i] = Math.sin((i - 10) * 1.1) * Math.exp(-(i - 10) * 0.08);
  const rev = Float32Array.from(asym).reverse();
  const tpFwd = computeTruePeak4x(asym);
  const tpRev = computeTruePeak4x(rev);
  assert.ok(Math.abs(tpFwd.linear - tpRev.linear) < 1e-6, `Window asymmetry: fwd=${tpFwd.linear} rev=${tpRev.linear}`);
});

test("Audit-2: truePeakScan in dsp-core preserves time-reversal symmetry and handles 0/1-sample buffers", () => {
  assert.equal(truePeakScan(new Float32Array(0)).truePeak, 0);
  assert.equal(truePeakScan(new Float32Array([0.5])).truePeak, 0.5);
  const sig = new Float32Array(64);
  for (let i = 8; i < 48; i++) sig[i] = Math.sin((i - 8) * 1.2) * Math.exp(-(i - 8) * 0.09);
  const rev = Float32Array.from(sig).reverse();
  assert.ok(Math.abs(truePeakScan(sig).truePeak - truePeakScan(rev).truePeak) < 1e-6);
});

test("Audit-3: LUFSMeter.analyzeBuffer handles short (<400ms), 0-sample, 5.1 surround weights, and 8k/384k rates", () => {
  const m48 = new LUFSMeter(48000);
  const empty = m48.analyzeBuffer(mkBuf([new Float32Array(0)], 48000));
  assert.equal(empty.integratedLUFS, -70);

  // 100 ms 1 kHz stereo sine at 0.5 amplitude (~-6 LUFS, must NOT report -70)
  const n100 = 4800;
  const s100 = new Float32Array(n100);
  for (let i = 0; i < n100; i++) s100[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / 48000);
  const shortRes = m48.analyzeBuffer(mkBuf([s100, s100], 48000));
  assert.ok(shortRes.integratedLUFS > -10 && shortRes.integratedLUFS < -3,
    `Short 100ms buffer should measure ~-6 LUFS, got ${shortRes.integratedLUFS}`);

  // 5.1 surround BS.1770-4 channel weighting: LFE (ch 3) is excluded (weight 0), Ls/Rs (ch 4,5) are +1.5 dB (1.41)
  const n1s = 48000;
  const tone = new Float32Array(n1s);
  const silence = new Float32Array(n1s);
  for (let i = 0; i < n1s; i++) tone[i] = 0.25 * Math.sin(2 * Math.PI * 1000 * i / 48000);
  const lfeOnly = m48.analyzeBuffer(mkBuf([silence, silence, silence, tone, silence, silence], 48000));
  assert.equal(lfeOnly.integratedLUFS, -70, "LFE channel must have 0.0 weight in BS.1770-4");
  const frontL = m48.analyzeBuffer(mkBuf([tone, silence, silence, silence, silence, silence], 48000));
  const surrL = m48.analyzeBuffer(mkBuf([silence, silence, silence, silence, tone, silence], 48000));
  const diff = surrL.integratedLUFS - frontL.integratedLUFS;
  assert.ok(Math.abs(diff - 1.492) < 0.05, `Surround weight should be ~+1.5 dB, got ${diff}`);

  // Extreme sample rates: 8 kHz and 384 kHz
  for (const sr of [8000, 384000]) {
    const s = new Float32Array(sr);
    for (let i = 0; i < sr; i++) s[i] = 0.5 * Math.sin(2 * Math.PI * 1000 * i / sr);
    const r = new LUFSMeter(sr).analyzeBuffer(mkBuf([s, s], sr));
    assert.ok(Number.isFinite(r.integratedLUFS) && r.integratedLUFS > -8 && r.integratedLUFS < -4,
      `Rate ${sr} Hz LUFS out of range: ${r.integratedLUFS}`);
  }
});

test("Audit-4: resampleChannel & resampleBuffer handle 0-sample, 0-channel, 1-sample, and odd lengths", () => {
  assert.equal(resampleChannel(new Float32Array(0), 48000, 44100).length, 0);
  const zCh = resampleBuffer({ sampleRate: 48000, numberOfChannels: 0, length: 0, getChannelData: () => new Float32Array(0) }, 44100);
  assert.equal(zCh.length, 0);
  assert.equal(zCh.numberOfChannels, 0);

  const odd = new Float32Array(17).fill(0.25);
  const up = resampleChannel(odd, 8000, 48000);
  assert.ok(up.length > 0 && up.every(Number.isFinite));
});

test("Audit-5: encodeWavArrayBuffer handles 0/1/odd samples, guards RIFF 4GB uint32 overflow, and supports Float32 cancel", () => {
  const wav0 = encodeWavArrayBuffer(mkBuf([new Float32Array(0)], 48000), 16, "none");
  assert.equal(wav0.byteLength, 44);
  const wavOdd = encodeWavArrayBuffer(mkBuf([new Float32Array([0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3])], 48000), 24, "none");
  assert.equal(wavOdd.byteLength, 44 + 7 * 3);

  // Virtual descriptor exceeding 4 GB RIFF limit automatically falls back to EBU RF64 (v2.5 V25-2)
  const rf64Fallback = encodeWavArrayBuffer({
    sampleRate: 96000,
    numberOfChannels: 2,
    length: 800_000_000, // 800M * 2ch * 3B = 4.8 GB > 0xffffffff
    getChannelData: () => new Float32Array(0)
  }, 24, "none");
  assert.equal(rf64Fallback.format, "rf64");
  assert.equal(rf64Fallback.streamingFallback, true);

  // Float32 mode respects shouldCancel
  const buf = mkBuf([new Float32Array(32768)], 48000);
  assert.throws(() => {
    encodeWavArrayBuffer(buf, 32, { shouldCancel: () => true });
  }, ExportCancelledError);
});

test("Audit-6: FLAC round-trip at extreme sample rates (8 kHz 1-sample, 384 kHz odd-length)", () => {
  const f8 = encodeFlac(mkBuf([new Float32Array([0.25])], 8000), 16);
  const d8 = decodeFlac(f8);
  assert.equal(d8.sampleRate, 8000);
  assert.equal(d8.channels[0].length, 1);

  const f384 = encodeFlac(mkBuf([new Float32Array([0, 0.25, -0.25, 0.5, -0.5])], 384000), 16);
  const d384 = decodeFlac(f384);
  assert.equal(d384.sampleRate, 384000);
  assert.equal(d384.channels[0].length, 5);
});
