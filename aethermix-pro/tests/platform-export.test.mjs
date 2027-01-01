import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { encodeWavArrayBuffer, normalizeAndVerifyBuffer } from "../src/exporter.js";
import { runEncodeJob, mulberry32, channelsToBufferLike } from "../src/export-worker.js";
import { resampleChannel, resampleBuffer, estimateFrequencyZeroCrossings, besselI0, EXPORT_SAMPLE_RATES } from "../src/resample.js";
import { makeBuffer, sine } from "./helpers.mjs";

function noise(n, seed = 1, amp = 0.8) {
  const r = mulberry32(seed);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (r() * 2 - 1) * amp;
  return x;
}

function bytesEqual(a, b) {
  const A = new Uint8Array(a);
  const B = new Uint8Array(b);
  if (A.length !== B.length) return false;
  for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) return false;
  return true;
}

function jobChannels(buf) {
  const ch = [];
  for (let c = 0; c < buf.numberOfChannels; c++) ch.push(new Float32Array(buf.getChannelData(c)).buffer);
  return ch;
}

test("worker job output is byte-identical to the v1.2 encoder (all depths, dither modes, normalization)", async () => {
  const sr = 48000;
  const n = sr * 2;
  const L = sine(997, sr, 2, 0.7);
  const R = noise(n, 7, 0.5);
  for (let i = 0; i < 10; i++) { L[1000 + i] = 1.4; R[2000 + i] = -1.3; } // overs exercise clamping
  const buf = makeBuffer([L, R], sr);
  let cases = 0;
  for (const bitDepth of [16, 24, 32]) {
    for (const dither of ["tpdf", "noise-shaped", "none"]) {
      for (const normalize of [false, true]) {
        const seed = 12345 + cases;
        const ver = normalizeAndVerifyBuffer(buf, { normalize, targetLUFS: -14, ceilingDb: -1 });
        const expected = encodeWavArrayBuffer(ver.buffer, bitDepth, { dither, random: mulberry32(seed) });
        const res = await runEncodeJob({ channels: jobChannels(buf), sampleRate: sr, bitDepth, dither, seed, normalize, targetLUFS: -14, ceilingDb: -1 });
        assert.ok(bytesEqual(expected, res.wav), "mismatch " + bitDepth + "/" + dither + "/" + normalize);
        cases++;
      }
    }
  }
  assert.equal(cases, 18);
});

test("worker job with unseeded dither matches encoder structure and differs only by random dither", async () => {
  const sr = 44100;
  const buf = makeBuffer([sine(440, sr, 0.5, 0.3), sine(660, sr, 0.5, 0.3)], sr);
  const a = await runEncodeJob({ channels: jobChannels(buf), sampleRate: sr, bitDepth: 24, dither: "none" });
  const b = encodeWavArrayBuffer(buf, 24, { dither: "none" });
  assert.ok(bytesEqual(a.wav, b));
  const f = await runEncodeJob({ channels: jobChannels(buf), sampleRate: sr, bitDepth: 32 });
  assert.ok(bytesEqual(f.wav, encodeWavArrayBuffer(buf, 32)));
});

test("real worker thread round-trip via message protocol is bit-identical and reports progress", async () => {
  const sr = 48000;
  const buf = makeBuffer([noise(sr, 3), noise(sr, 4)], sr);
  const seed = 99;
  const worker = new Worker(new URL("../src/export-worker.js", import.meta.url));
  const progress = [];
  try {
    const msg = await new Promise((resolve, reject) => {
      worker.on("message", (m) => {
        if (m.type === "progress") progress.push(m.value);
        else resolve(m);
      });
      worker.on("error", reject);
      const channels = jobChannels(buf);
      worker.postMessage({ id: 1, type: "encode", channels, sampleRate: sr, bitDepth: 16, dither: "noise-shaped", seed, normalize: true, targetLUFS: -16 }, channels);
    });
    assert.equal(msg.type, "done");
    const ver = normalizeAndVerifyBuffer(buf, { normalize: true, targetLUFS: -16, ceilingDb: -1 });
    const expected = encodeWavArrayBuffer(ver.buffer, 16, { dither: "noise-shaped", random: mulberry32(seed) });
    assert.ok(bytesEqual(expected, msg.wav), "worker thread bytes differ");
    assert.ok(progress.length >= 3, "progress events: " + progress.length);
    assert.equal(progress[progress.length - 1], 1);
  } finally {
    await worker.terminate();
  }
});

test("worker job honours cancellation", async () => {
  const sr = 48000;
  const buf = makeBuffer([noise(sr * 3, 5)], sr);
  await assert.rejects(
    runEncodeJob({ channels: jobChannels(buf), sampleRate: sr, bitDepth: 24, dither: "tpdf" }, () => {}, () => true),
    (err) => err.cancelled === true
  );
});

test("worker job resamples to the requested export rate", async () => {
  const sr = 48000;
  const buf = makeBuffer([sine(1000, sr, 1, 0.5), sine(1000, sr, 1, 0.5)], sr);
  const res = await runEncodeJob({ channels: jobChannels(buf), sampleRate: sr, bitDepth: 24, dither: "none", outSampleRate: 44100 });
  const v = new DataView(res.wav);
  assert.equal(v.getUint32(24, true), 44100);
  assert.equal(res.length, 44100);
  assert.equal(res.wav.byteLength, 44 + 44100 * 2 * 3);
});

test("resampler preserves frequency accurately across common export rates", () => {
  assert.ok(Math.abs(besselI0(0) - 1) < 1e-12);
  const pairs = [[48000, 44100], [44100, 48000], [48000, 96000], [44100, 88200], [96000, 44100], [48000, 88200]];
  for (const [inRate, outRate] of pairs) {
    for (const freq of [100, 1000, 5000, 12000]) {
      if (freq > 0.4 * Math.min(inRate, outRate)) continue;
      const x = sine(freq, inRate, 1.0, 0.5);
      const y = resampleChannel(x, inRate, outRate);
      assert.equal(y.length, Math.round(x.length * outRate / inRate));
      // Ignore filter edge transients at both ends.
      const margin = Math.round(outRate * 0.05);
      const mid = y.subarray(margin, y.length - margin);
      const est = estimateFrequencyZeroCrossings(mid, outRate);
      assert.ok(Math.abs(est - freq) / freq < 0.001, inRate + "->" + outRate + " " + freq + " Hz estimated " + est);
    }
  }
});

test("resampler keeps amplitude, rejects aliases above the new Nyquist, and is identity at equal rates", () => {
  const x = sine(1000, 48000, 0.5, 0.5);
  const y = resampleChannel(x, 48000, 44100);
  let peak = 0;
  for (let i = 2000; i < y.length - 2000; i++) peak = Math.max(peak, Math.abs(y[i]));
  assert.ok(Math.abs(peak - 0.5) < 0.005, "peak " + peak);

  // 30 kHz tone at 96 kHz must be removed when downsampling to 44.1 kHz.
  const hi = sine(30000, 96000, 0.5, 0.5);
  const down = resampleChannel(hi, 96000, 44100);
  let rms = 0;
  for (let i = 2000; i < down.length - 2000; i++) rms += down[i] * down[i];
  rms = Math.sqrt(rms / (down.length - 4000));
  assert.ok(rms < 0.005, "alias rms " + rms);

  const same = resampleBuffer(makeBuffer([x, x], 48000), 48000);
  assert.equal(same.sampleRate, 48000);
  assert.deepEqual(Array.from(same.getChannelData(1)), Array.from(x));
  assert.deepEqual(EXPORT_SAMPLE_RATES, [44100, 48000, 88200, 96000]);
  assert.equal(channelsToBufferLike([x.buffer], 48000).length, x.length);
});
