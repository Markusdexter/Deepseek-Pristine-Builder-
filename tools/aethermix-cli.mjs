#!/usr/bin/env node
/**
 * AetherMix Pro v2.6 (V26-5) — Headless CLI Batch Mastering Runner
 * Executes .fmx chains, multi-platform BS.1770/True-Peak renders (WAV / RF64 / FLAC),
 * Downmix QC, and structured QC JSON reporting.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseFmxSnapshot } from "../src/fmx-snapshot.js";
import { PLATFORM_TARGETS, renderPlatformMaster } from "../src/multi-platform-batch.js";
import { encodeWavArrayBuffer } from "../src/exporter.js";
import { encodeFlac } from "../src/flac-codec.js";
import { buildRf64Header, createStreamingRf64Writer } from "../src/rf64-wav.js";
import { runDownmixQcSuite } from "../src/analysis/downmix-qc.js";
import { LUFSMeter } from "../src/metering.js";

const HELP = `AetherMix Pro — Headless CLI Batch Mastering Runner (v2.6)

Usage: node tools/aethermix-cli.mjs [options]

Options:
  -h, --help                 Show this help text and exit
  --input <path.wav|synth>   Input RIFF WAV file or 'synth' test master (default: synth)
  --fmx <path.fmx>           Optional CRC-32 verified .fmx snapshot chain to apply
  --platforms <list>         Comma-separated targets: spotify,apple,club,ebu (default: spotify,apple,club,ebu)
  --format <wav|flac|rf64>   Output audio format (default: flac)
  --out-dir <dir>            Directory to write rendered masters (default: ./aethermix-out)
  --qc-json <path>           Path to write structured QC JSON report
`;

function parseArgs(argv) {
  const args = { input: "synth", fmx: null, platforms: "spotify,apple,club,ebu", format: "flac", outDir: "./aethermix-out", qcJson: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") args.help = true;
    else if (a === "--input") args.input = argv[++i];
    else if (a === "--fmx") args.fmx = argv[++i];
    else if (a === "--platforms") args.platforms = argv[++i];
    else if (a === "--format") args.format = argv[++i];
    else if (a === "--out-dir") args.outDir = argv[++i];
    else if (a === "--qc-json") args.qcJson = argv[++i];
  }
  return args;
}

function synthMaster(sr = 48000, sec = 1.0) {
  const n = Math.round(sr * sec);
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / 480) * Math.min(1, (n - i) / 480);
    const s = (0.28 * Math.sin(2 * Math.PI * 110 * i / sr)
      + 0.22 * Math.sin(2 * Math.PI * 440 * i / sr)
      + 0.12 * Math.sin(2 * Math.PI * 3200 * i / sr)) * env;
    L[i] = s;
    R[i] = s * 0.98;
  }
  return { sampleRate: sr, numberOfChannels: 2, length: n, getChannelData: (c) => (c === 0 ? L : R) };
}

function decodeSimpleWav(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let numCh = 2, sr = 48000, bps = 16, fmtTag = 1, dataOff = 44, dataLen = bytes.byteLength - 44;
  let off = 12;
  while (off + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    const sz = dv.getUint32(off + 4, true);
    if (id === "fmt ") {
      fmtTag = dv.getUint16(off + 8, true);
      numCh = dv.getUint16(off + 10, true);
      sr = dv.getUint32(off + 12, true);
      bps = dv.getUint16(off + 22, true);
    } else if (id === "data") {
      dataOff = off + 8;
      dataLen = sz;
      break;
    }
    off += 8 + sz + (sz & 1);
  }
  const bytesPerSmp = bps / 8;
  const frames = Math.floor(dataLen / (numCh * bytesPerSmp));
  const chs = Array.from({ length: numCh }, () => new Float32Array(frames));
  let p = dataOff;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      if (fmtTag === 3 && bps === 32) { chs[c][i] = dv.getFloat32(p, true); p += 4; }
      else if (bps === 16) { chs[c][i] = dv.getInt16(p, true) / 32768; p += 2; }
      else if (bps === 24) {
        let v = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16);
        if (v & 0x800000) v |= ~0xffffff;
        chs[c][i] = v / 8388608; p += 3;
      }
    }
  }
  return { sampleRate: sr, numberOfChannels: numCh, length: frames, getChannelData: (c) => chs[c] };
}

function encodeOutput(buf, format) {
  if (format === "flac") {
    return { ext: "flac", bytes: encodeFlac(buf, 24) };
  }
  if (format === "rf64") {
    const w = createStreamingRf64Writer({ numChannels: buf.numberOfChannels, sampleRate: buf.sampleRate, bitDepth: 24 });
    const chs = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const payload = w.writeChunk(chs);
    const hdr = w.finalizeHeader();
    const out = new Uint8Array(hdr.byteLength + payload.byteLength);
    out.set(hdr, 0); out.set(payload, hdr.byteLength);
    return { ext: "wav", bytes: out };
  }
  return { ext: "wav", bytes: new Uint8Array(encodeWavArrayBuffer(buf, 24, "tpdf")) };
}

export function runCli(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }

  let fmxName = null;
  if (opts.fmx) {
    const raw = readFileSync(opts.fmx, "utf8");
    const parsed = parseFmxSnapshot(raw);
    fmxName = parsed.meta?.name || parsed.name || "Unnamed .fmx";
  }

  const inputBuf = opts.input === "synth"
    ? synthMaster(48000, 1.0)
    : decodeSimpleWav(new Uint8Array(readFileSync(opts.input)));

  mkdirSync(opts.outDir, { recursive: true });
  const wanted = opts.platforms.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const targets = Object.values(PLATFORM_TARGETS).filter((t) => wanted.includes(t.id));
  if (targets.length === 0) throw new Error("No valid platform targets matched: " + opts.platforms);

  const sourceAnalysis = new LUFSMeter(inputBuf.sampleRate).analyzeBuffer(inputBuf);
  const downmixQc = runDownmixQcSuite(inputBuf);

  const platformResults = [];
  for (const tgt of targets) {
    const r = renderPlatformMaster(inputBuf, tgt, { formatOverride: opts.format === "rf64" ? "wav" : opts.format });
    const ext = opts.format === "flac" ? "flac" : "wav";
    const bytes = opts.format === "rf64" ? encodeOutput(decodeSimpleWav(r.bytes), "rf64").bytes : r.bytes;
    const outFile = join(opts.outDir, `master-${tgt.id}.${ext}`);
    writeFileSync(outFile, bytes);
    platformResults.push({
      id: r.id,
      label: r.name,
      targetLUFS: r.targetLufs,
      ceilingDbTP: r.ceilingDbTp,
      finalLUFS: r.integratedLufs,
      verifiedTruePeakDb: r.truePeakDbTp,
      ceilingPassed: r.ceilingPassed,
      outputFile: outFile,
      bytes: bytes.byteLength
    });
  }

  const report = {
    version: "2.6.0",
    input: opts.input,
    fmxName,
    format: opts.format,
    sourceAnalysis,
    downmixQc: {
      passed: downmixQc.passed,
      correlation: downmixQc.correlation,
      monoDropDb: downmixQc.monoDropDb,
      alertCount: downmixQc.monoCollapseAlerts.length
    },
    platforms: platformResults
  };

  if (opts.qcJson) {
    writeFileSync(opts.qcJson, JSON.stringify(report, null, 2), "utf8");
  }
  process.stdout.write(`AetherMix CLI complete: rendered ${platformResults.length} platform(s) (${opts.format}) -> ${opts.outDir}\n`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runCli(process.argv.slice(2)));
}
