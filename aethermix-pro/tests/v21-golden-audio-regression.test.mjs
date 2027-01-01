import test from "node:test";
import assert from "node:assert/strict";
import { DSP_INSERT_TYPES, createKernel } from "../src/dsp/processors.js";
import {
  assertNoClipping,
  assertPeak,
  assertFrequency,
  assertLufs,
  assertPhaseCorrelation,
  runAudioQaSuite,
} from "../src/audio-assert.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { encodeFlacInt, encodeFlacStream, decodeFlac } from "../src/flac-codec.js";
import { compileAlbumMaster, buildDdpImageSet } from "../src/album-sequencer.js";

function makeGoldenStereo(sr = 48000, seconds = 0.5, freqHz = 440, amp = 0.25) {
  const N = Math.round(sr * seconds);
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = amp * Math.sin((2 * Math.PI * freqHz * i) / sr)
      + (amp * 0.25) * Math.sin((2 * Math.PI * freqHz * 2 * i) / sr + 0.2);
    L[i] = s;
    R[i] = s;
  }
  return {
    sampleRate: sr,
    length: N,
    numberOfChannels: 2,
    getChannelData: (c) => (c === 0 ? L : R),
    L,
    R,
  };
}

function decodePcmWav(arrayBuffer) {
  const u8 = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let off = 12;
  let fmt = 1, ch = 2, sr = 48000, bps = 16;
  let dataOff = 0, dataLen = 0;
  while (off + 8 <= u8.byteLength) {
    const id = String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
    const size = dv.getUint32(off + 4, true);
    if (id === "fmt ") {
      fmt = dv.getUint16(off + 8, true);
      ch = dv.getUint16(off + 10, true);
      sr = dv.getUint32(off + 12, true);
      bps = dv.getUint16(off + 22, true);
    } else if (id === "data") {
      dataOff = off + 8;
      dataLen = size;
      break;
    }
    off += 8 + size + (size & 1);
  }
  const bytesPerSample = bps / 8;
  const frames = Math.floor(dataLen / (ch * bytesPerSample));
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const p = dataOff + (i * ch + c) * bytesPerSample;
      let v = 0;
      if (fmt === 3 && bps === 32) {
        v = dv.getFloat32(p, true);
      } else if (bps === 16) {
        v = dv.getInt16(p, true) / 32768;
      } else if (bps === 24) {
        let s = u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16);
        if (s & 0x800000) s |= ~0xffffff;
        v = s / 8388608;
      }
      if (c === 0) L[i] = v;
      else if (c === 1) R[i] = v;
    }
  }
  return { sampleRate: sr, length: frames, numberOfChannels: ch, getChannelData: (c) => (c === 0 ? L : R), L, R };
}

test("V21-5: Golden-audio QA regression across ALL AudioWorklet DSP kernels (" + DSP_INSERT_TYPES.length + " kernels)", () => {
  const sr = 48000;
  assert.ok(DSP_INSERT_TYPES.length >= 24, "Expected >= 24 registered AudioWorklet kernels, got " + DSP_INSERT_TYPES.length);

  for (const type of DSP_INSERT_TYPES) {
    const k = createKernel(type, sr);
    k.setBypass(false);
    if (typeof k.snapBypass === "function") k.snapBypass();

    const g = makeGoldenStereo(sr, 0.5, 440, 0.22);
    const outL = new Float32Array(g.L);
    const outR = new Float32Array(g.R);

    // Process in standard 128-sample Web Audio render quanta
    for (let i = 0; i < g.length; i += 128) {
      const n = Math.min(128, g.length - i);
      const subL = outL.subarray(i, i + n);
      const subR = outR.subarray(i, i + n);
      k.process([subL, subR], n);
    }

    const resBuf = { sampleRate: sr, length: g.length, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? outL : outR) };
    // Every kernel must produce finite, non-clipping, non-silent audio
    assertNoClipping(resBuf, { ceilingLinear: 1.05 });
    assertPeak(resBuf, { minDb: -48, maxDb: 0.5 });
    // Phase correlation should not hard-invert stereo polarity on a mono-correlated input
    assertPhaseCorrelation(resBuf, { min: -0.25 });

    // Bypass null-test: bypassed kernel must pass golden signal through cleanly
    const kb = createKernel(type, sr);
    kb.setBypass(true);
    if (typeof kb.snapBypass === "function") kb.snapBypass();
    const bL = new Float32Array(g.L);
    const bR = new Float32Array(g.R);
    for (let i = 0; i < g.length; i += 128) {
      const n = Math.min(128, g.length - i);
      kb.process([bL.subarray(i, i + n), bR.subarray(i, i + n)], n);
    }
    const lat = Math.max(0, Math.round(kb.latencySamples || 0));
    let maxErr = 0;
    for (let i = lat; i < g.length; i++) {
      const e = Math.max(Math.abs(bL[i] - g.L[i - lat]), Math.abs(bR[i] - g.R[i - lat]));
      if (e > maxErr) maxErr = e;
    }
    assert.ok(maxErr < 1e-5, type + " bypass null-test failed, maxErr=" + maxErr);
  }
});

test("V21-5: Golden-audio QA regression across ALL export formats (WAV 16/24/32f, BWF 24/32f, FLAC 16/24 + Stream, DDP 2.00)", () => {
  const g = makeGoldenStereo(48000, 0.5, 440, 0.25);

  // 1. WAV 16-bit, 24-bit, 32-bit float
  for (const bitDepth of [16, 24, 32]) {
    const wav = encodeWavArrayBuffer(g, bitDepth, "none");
    const dec = decodePcmWav(wav);
    const suite = runAudioQaSuite({
      left: dec.L, right: dec.R, sampleRate: dec.sampleRate,
      maxPeakDb: -6, expectedFrequencyHz: 440, minPhaseCorrelation: 0.99,
    });
    assert.equal(suite.passed, true, "WAV " + bitDepth + "-bit QA failed: " + JSON.stringify(suite));
    assertLufs(dec, { minLufs: -22, maxLufs: -10 });
  }

  // 2. BWF (bext + iXML) 24-bit & 32-bit float
  for (const bitDepth of [24, 32]) {
    const bwf = encodeWavArrayBuffer(g, bitDepth, { dither: "none", bwf: { description: "V21 Golden QA" } });
    const dec = decodePcmWav(bwf);
    assertNoClipping(dec);
    assertFrequency(dec, 440, { toleranceHz: 15 });
  }

  // 3. FLAC 16-bit, 24-bit & Streaming FLAC
  const i16L = new Int32Array(g.length), i16R = new Int32Array(g.length);
  const i24L = new Int32Array(g.length), i24R = new Int32Array(g.length);
  for (let i = 0; i < g.length; i++) {
    i16L[i] = Math.round(g.L[i] * 32767); i16R[i] = Math.round(g.R[i] * 32767);
    i24L[i] = Math.round(g.L[i] * 8388607); i24R[i] = Math.round(g.R[i] * 8388607);
  }
  const flac16 = decodeFlac(encodeFlacInt([i16L, i16R], 48000, 16));
  const f16L = Float32Array.from(flac16.intChannels[0], (v) => v / 32768);
  const f16R = Float32Array.from(flac16.intChannels[1], (v) => v / 32768);
  assert.equal(runAudioQaSuite({ left: f16L, right: f16R, sampleRate: 48000, expectedFrequencyHz: 440, minPhaseCorrelation: 0.99 }).passed, true);

  const chunks = [...encodeFlacStream([i24L, i24R], 48000, 24, { blockSize: 4096 })];
  const merged = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.length; }
  const flac24 = decodeFlac(merged);
  const f24L = Float32Array.from(flac24.intChannels[0], (v) => v / 8388608);
  const f24R = Float32Array.from(flac24.intChannels[1], (v) => v / 8388608);
  assert.equal(runAudioQaSuite({ left: f24L, right: f24R, sampleRate: 48000, expectedFrequencyHz: 440, minPhaseCorrelation: 0.99 }).passed, true);

  // 4. DDP 2.00 Red Book 44.1 kHz IMAGE.DAT PCM QA
  const g44 = makeGoldenStereo(44100, 0.5, 440, 0.25);
  const compiled = compileAlbumMaster([{ title: "Golden", performer: "QA", buffer: g44, preGapSec: 0 }], { targetLufs: null });
  const ddp = buildDdpImageSet(compiled, { albumTitle: "QA" });
  const pcm = ddp.imageDatBytes;
  assert.ok(pcm && pcm.byteLength > 0, "DDP IMAGE.DAT generated");
  const dv = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const frames = Math.floor(pcm.byteLength / 4);
  const dL = new Float32Array(frames), dR = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    dL[i] = dv.getInt16(i * 4, true) / 32768;
    dR[i] = dv.getInt16(i * 4 + 2, true) / 32768;
  }
  const ddpBuf = { sampleRate: 44100, length: frames, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? dL : dR) };
  assertNoClipping(ddpBuf);
  assertFrequency(ddpBuf, 440, { toleranceHz: 15 });
  assertPhaseCorrelation(ddpBuf, { min: 0.99 });
});
