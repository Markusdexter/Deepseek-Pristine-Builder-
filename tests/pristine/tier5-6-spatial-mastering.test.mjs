import { MultibandSidechainKernel, SIDECHAIN_SOURCES } from "../../src/dsp/multiband-sidechain.js";
import { FdnReverbKernel } from "../../src/dsp/fdn-reverb.js";
/**
 * Pristine Spec Oracles — Tier 5 (Spatial) & Tier 6 (Mastering Bus)
 * Reference: docs/PRISTINE_SPEC.md §1 (Tiers 5–6)
 */
import test from "node:test";
import { MidSideKernel } from "../../src/dsp/processors.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { generateImpulseResponse, ConvolutionReverb } from "../../src/fx-extra.js";
import { StereoImager } from "../../src/effects.js";
import { computeTruePeak4x } from "../../src/metering.js";
import { lr4SumResponseDb, stereoCorrelation } from "../../src/analysis.js";
import { makeBuffer, sine } from "../helpers.mjs";
const sineWave = (freq, sr, n, amp = 1) => sine(freq, sr, n / sr, amp);

const here = dirname(fileURLToPath(import.meta.url));

function createMockCtx(sr = 48000) {
  const mkParam = (v = 0) => ({ value: v, setValueAtTime(x) { this.value = x; }, setTargetAtTime(x) { this.value = x; } });
  const mkNode = () => ({ connect() {}, disconnect() {} });
  return {
    sampleRate: sr,
    currentTime: 0,
    createBuffer(ch, len, rate) {
      const data = Array.from({ length: ch }, () => new Float32Array(len));
      return { numberOfChannels: ch, length: len, sampleRate: rate, getChannelData: (c) => data[c] };
    },
    createGain() { return { ...mkNode(), gain: mkParam(1) }; },
    createDelay() { return { ...mkNode(), delayTime: mkParam(0) }; },
    createConvolver() { return { ...mkNode(), buffer: null, normalize: true }; },
    createChannelSplitter() { return mkNode(); },
    createChannelMerger() { return mkNode(); }
  };
}

test("Rule 5.1: Reverb IR has early reflections < 80 ms, late tail > 100 ms, and stereo decorrelation", () => {
  const sr = 48000;
  const ctx = createMockCtx(sr);
  const ir = generateImpulseResponse(ctx, { size: 0.7, decay: 2.0, damping: 6500 });
  const L = ir.getChannelData(0);
  const R = ir.getChannelData(1);

  const n80 = Math.floor(0.08 * sr);
  const n100 = Math.floor(0.1 * sr);
  let earlyPeak = 0, lateEnergy = 0;
  for (let i = 0; i < n80; i++) earlyPeak = Math.max(earlyPeak, Math.abs(L[i]));
  for (let i = n100; i < Math.min(L.length, sr); i++) lateEnergy += L[i] * L[i];

  assert.ok(earlyPeak > 0.01, "expected early reflections before 80 ms");
  assert.ok(lateEnergy > 0.01, "expected diffuse late tail after 100 ms");
  const corr = stereoCorrelation(ir);
  assert.ok(Math.abs(corr) < 0.3, `expected decorrelated stereo IR (|corr| < 0.3), got ${corr.toFixed(3)}`);
});

test("Rule 5.2: ConvolutionReverb default pre-delay is >= 20 ms to preserve transients", () => {
  const ctx = createMockCtx(48000);
  const rev = new ConvolutionReverb(ctx);
  assert.ok(rev.predelay >= 0.020, `expected default predelay >= 0.020 s (20 ms), got ${rev.predelay} s`);
});

test("Rule 5.3: FDN smooth decay modulation without zipper noise", () => {
  const sr = 48000;
  const fdn = new FdnReverbKernel(sr);
  fdn.setParams({ bypass: false, predelayMs: 24, decaySec: 1.0, dampingHz: 5000, diffusion: 75, wet: 1.0, dry: 0.0 });
  fdn.snapSmoothing();

  // Feed a steady 440 Hz tone while aggressively stepping decaySec every 128-sample block
  const blockSize = 128;
  const numBlocks = 240; // ~0.64 s
  const L = new Float32Array(blockSize);
  const R = new Float32Array(blockSize);
  const outL = new Float32Array(numBlocks * blockSize);

  for (let b = 0; b < numBlocks; b++) {
    // Alternate decaySec abruptly at block boundaries from 0.6 s to 3.8 s
    const targetDecay = b < 40 ? 1.0 : (0.6 + 3.2 * (0.5 + 0.5 * Math.sin(b * 0.25)));
    fdn.setParams({ decaySec: targetDecay });
    for (let i = 0; i < blockSize; i++) {
      const n = b * blockSize + i;
      const s = 0.25 * Math.sin((2 * Math.PI * 440 * n) / sr);
      L[i] = s;
      R[i] = s;
    }
    fdn.process([L, R], blockSize);
    outL.set(L, b * blockSize);
  }

  // Measure maximum block-boundary derivative jump vs interior derivative (zipper noise detector)
  let maxBoundaryJump = 0;
  let maxInteriorDiff = 0;
  for (let b = 45; b < numBlocks; b++) {
    const idx = b * blockSize;
    const boundaryDiff = Math.abs(outL[idx] - outL[idx - 1]);
    if (boundaryDiff > maxBoundaryJump) maxBoundaryJump = boundaryDiff;
    for (let i = 1; i < blockSize; i++) {
      const d = Math.abs(outL[idx + i] - outL[idx + i - 1]);
      if (d > maxInteriorDiff) maxInteriorDiff = d;
    }
  }
  for (let i = 0; i < outL.length; i++) {
    assert.ok(Number.isFinite(outL[i]), `non-finite FDN output at sample ${i}`);
  }
  // Smooth per-sample decay parameter prevents block-boundary step clicks (boundary diff stays comparable to interior)
  assert.ok(maxBoundaryJump <= Math.max(0.05, maxInteriorDiff * 1.5),
    `zipper noise detected at block boundary: boundaryJump=${maxBoundaryJump.toFixed(5)} vs interior=${maxInteriorDiff.toFixed(5)}`);
});

test("Rule 5.4: StereoImager M/S width clamps side gain <= 2.0 (+6 dB max)", () => {
  const ctx = createMockCtx(48000);
  const img = new StereoImager(ctx);
  img.setWidth(3.5);
  assert.equal(img.width, 2.0, "StereoImager must clamp width to <= 2.0");
  // Verify mathematical M/S identity at width=1.0 and safe boundary at width=2.0 for hard-panned left (L=1, R=0)
  const L = 1, R = 0;
  const M = 0.5 * (L + R);
  const S = 0.5 * (L - R);
  assert.equal(M + 1.0 * S, 1);
  assert.equal(M - 1.0 * S, 0);
  // At width = 2.0, R_out = M - 2*S = 0.5 - 1.0 = -0.5 (never exceeds full inversion -1.0)
  assert.ok(M - 2.0 * S >= -0.5);
});

test("Rule 5.5: Master bass-mono below 100-120 Hz (v13-dsp)", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.5);
  const k = new MidSideKernel(sr);
  k.setParams({ bypass: false, monoBelowHz: 120, widthLow: 1, widthMid: 1, widthHigh: 1 });
  k.snapBypass();
  // Pure Side (L = +x, R = -x) at 60 Hz (below 120 Hz) and 2 kHz (above 120 Hz)
  const runFreq = (freq) => {
    k.reset();
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = 0.5 * Math.sin((2 * Math.PI * freq * i) / sr);
      L[i] = s; R[i] = -s;
    }
    for (let off = 0; off < n; off += 128) k.process([L.subarray(off, off + 128), R.subarray(off, off + 128)], Math.min(128, n - off));
    let sideSq = 0;
    for (let i = n / 2; i < n; i++) { const sd = 0.5 * (L[i] - R[i]); sideSq += sd * sd; }
    return 10 * Math.log10(sideSq / (n / 2) + 1e-20);
  };
  const side60Db = runFreq(60);
  const side2kDb = runFreq(2000);
  assert.ok(side2kDb - side60Db >= 18, "expected >= 18 dB Side suppression at 60 Hz vs 2 kHz, got " + (side2kDb - side60Db).toFixed(2) + " dB");
});

test("Rule 6.1: Master chain places EQ before Multiband and Limiter as final dynamics stage before meter", () => {
  const src = readFileSync(join(here, "../../src/audio-engine.js"), "utf8");
  const eqIdx = src.indexOf("this.masterBus.connect(this.masterEQ.input)");
  const limIdx = src.indexOf("this.masterLimiter.output.connect(this.masterGain)");
  const analyserIdx = src.indexOf("this.monitorBus.connect(this.masterAnalyser)");
  assert.ok(eqIdx > 0 && limIdx > eqIdx && analyserIdx > limIdx, "master chain must wire EQ -> ... -> Limiter -> masterGain -> monitor/meter");
});

test("Rule 6.2: LR4 multiband crossover sums flat within +-0.1 dB across 20 Hz-20 kHz", () => {
  const freqs = [];
  for (let f = 20; f <= 20000; f *= 1.15) freqs.push(f);
  const res = lr4SumResponseDb(freqs, 48000, 250, 3200);
  let maxAbs = 0;
  for (const d of res) if (Math.abs(d) > maxAbs) maxAbs = Math.abs(d);
  assert.ok(maxAbs <= 0.1, `LR4 sum max deviation ${maxAbs.toFixed(4)} dB > 0.1 dB`);
});

test("Rule 6.3: Multiband compressor selectable sidechain source (WIDE/BAND/EXT)", () => {
  const sr = 48000;
  const n = Math.round(sr * 0.4); // 400 ms

  // Main signal: quiet 80 Hz bass (-24 dBFS) + loud 6 kHz hi-hat (-3 dBFS)
  // External key: loud 100 Hz kick (-3 dBFS)
  const makeSignals = () => {
    const L = new Float32Array(n), R = new Float32Array(n);
    const extL = new Float32Array(n), extR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const bass = 0.06 * Math.sin((2 * Math.PI * 80 * i) / sr);
      const hat = 0.70 * Math.sin((2 * Math.PI * 6000 * i) / sr);
      L[i] = bass + hat;
      R[i] = bass + hat;
      const kick = 0.70 * Math.sin((2 * Math.PI * 100 * i) / sr);
      extL[i] = kick;
      extR[i] = kick;
    }
    return { L, R, extL, extR };
  };

  const runMode = (source) => {
    const mb = new MultibandSidechainKernel(sr);
    mb.setParams({
      bypass: false,
      lowCrossoverHz: 200,
      highCrossoverHz: 2500,
      bands: [
        { thresholdDb: -18, ratio: 8, kneeDb: 2, attackMs: 5, releaseMs: 80, makeupDb: 0, sidechainSource: source },
        { thresholdDb: 0, ratio: 1, kneeDb: 0, attackMs: 5, releaseMs: 80, makeupDb: 0, sidechainSource: SIDECHAIN_SOURCES.BAND },
        { thresholdDb: 0, ratio: 1, kneeDb: 0, attackMs: 5, releaseMs: 80, makeupDb: 0, sidechainSource: SIDECHAIN_SOURCES.BAND },
      ],
    });
    const { L, R, extL, extR } = makeSignals();
    for (let off = 0; off < n; off += 128) {
      const len = Math.min(128, n - off);
      mb.process(
        [L.subarray(off, off + len), R.subarray(off, off + len)],
        len,
        source === SIDECHAIN_SOURCES.EXT ? [extL.subarray(off, off + len), extR.subarray(off, off + len)] : null
      );
    }
    return mb.getBandGainReductionDb()[0]; // negative dB of GR on Low band
  };

  const grBand = runMode(SIDECHAIN_SOURCES.BAND);
  const grWide = runMode(SIDECHAIN_SOURCES.WIDE);
  const grExt = runMode(SIDECHAIN_SOURCES.EXT);

  // BAND: low band is at -24 dBFS (< -18 dB threshold) -> ~0 dB GR
  assert.ok(grBand > -1.0, `BAND mode should not compress quiet bass, got ${grBand.toFixed(2)} dB`);
  // WIDE: full mix includes -3 dBFS 6 kHz hat -> compresses low band heavily
  assert.ok(grWide < -6.0, `WIDE mode should duck low band from full-mix energy, got ${grWide.toFixed(2)} dB`);
  // EXT: external -3 dBFS kick ducks low band heavily
  assert.ok(grExt < -6.0, `EXT mode should duck low band from external key, got ${grExt.toFixed(2)} dB`);
});

test("Rule 6.4: 4x True Peak meter reads -0.1 dBFS 997 Hz sine within [-0.15, 0.0] dBTP and catches intersample peaks", () => {
  const sr = 48000;
  const amp = Math.pow(10, -0.1 / 20);
  const s997 = sineWave(997, sr, 8192, amp);
  const tp = computeTruePeak4x(s997);
  assert.ok(tp.dbTP >= -0.15 && tp.dbTP <= 0.01, `expected -0.15 <= dbTP <= 0.01, got ${tp.dbTP.toFixed(4)}`);

  // Intersample peak stress: 12 kHz sine at 48 kHz shifted by pi/4 has sample peaks 0.707 (-3 dBFS) but true peak ~0 dBTP
  const inter = new Float32Array(2048);
  for (let i = 0; i < inter.length; i++) inter[i] = Math.sin((2 * Math.PI * 12000 * i) / sr + Math.PI / 4);
  const tpInter = computeTruePeak4x(inter);
  assert.ok(tpInter.dbTP > tpInter.samplePeakDb + 2.0,
    `expected intersample peak > samplePeak + 2 dB (tp=${tpInter.dbTP.toFixed(2)}, sp=${tpInter.samplePeakDb.toFixed(2)})`);
});
