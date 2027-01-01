/**
 * AetherMix Pro v3.0 (V30-1) — Zero-Latency First-Block Non-Uniform Partitioned
 * Convolution Reverb Kernel (AudioWorklet-compatible, 0-sample PDC latency).
 *
 * Architecture:
 * - Head segment (samples 0..127): Direct time-domain FIR on each 128-sample quantum -> 0 samples latency.
 * - Tail segment (samples 128..irLength-1): Partitioned FFT overlap-add in 128-sample sub-blocks
 *   (or 512-sample uniform tail blocks aligned at delay 128) for exact <1e-5 linear convolution.
 */

import { PartitionedConvolver, generateSyntheticRoomIR } from "./convolution-reverb.js";

class MonoNonUniformConvolver {
  constructor(irSamples) {
    this.headLen = 128;
    this.loadIR(irSamples || new Float32Array([1]));
  }

  loadIR(irSamples) {
    const ir = irSamples && irSamples.length ? irSamples : new Float32Array([1]);
    const hLen = Math.min(this.headLen, ir.length);
    this.headIr = new Float32Array(this.headLen);
    for (let i = 0; i < hLen; i++) this.headIr[i] = ir[i];
    this.headHistory = new Float32Array(this.headLen * 2);

    // Tail starts at sample 128 -> processed by uniform 128-sample partitioned FFT convolver
    // fed with the previous quantum (exact 128-sample alignment = 0 extra latency!)
    if (ir.length > this.headLen) {
      this.tailConv = new PartitionedConvolver(ir.subarray(this.headLen), this.headLen);
      this.prevQuantum = new Float32Array(this.headLen);
    } else {
      this.tailConv = null;
      this.prevQuantum = null;
    }
  }

  reset() {
    this.headHistory.fill(0);
    if (this.tailConv) this.tailConv.reset();
    if (this.prevQuantum) this.prevQuantum.fill(0);
  }

  /** Process one 128-sample quantum with zero latency. */
  processQuantum(input, output) {
    const H = this.headLen;
    const len = Math.min(H, input.length);
    // Shift head history left by H and append new quantum
    this.headHistory.copyWithin(0, H);
    for (let i = 0; i < len; i++) this.headHistory[H + i] = input[i];
    for (let i = len; i < H; i++) this.headHistory[H + i] = 0;

    // 1. Direct zero-latency head FIR (0..127)
    const hist = this.headHistory;
    const hIr = this.headIr;
    for (let n = 0; n < len; n++) {
      let acc = 0;
      const base = H + n;
      for (let k = 0; k < H; k++) acc += hist[base - k] * hIr[k];
      output[n] = acc;
    }

    // 2. Tail FFT partitions fed with prevQuantum (delayed by exact 128 samples -> aligns with ir[128..])
    if (this.tailConv) {
      const tailOut = this.tailConv.processBlock(this.prevQuantum);
      for (let n = 0; n < len; n++) output[n] += tailOut[n];
      this.prevQuantum.fill(0);
      for (let i = 0; i < len; i++) this.prevQuantum[i] = input[i];
    }
  }
}

export class NonUniformConvolverKernel {
  constructor(sampleRate = 48000, params = {}) {
    this.sampleRate = sampleRate;
    this.wet = Math.max(0, Math.min(1, params.wet ?? 0.3));
    this.bypass = Boolean(params.bypass);
    const ir = params.ir || generateSyntheticRoomIR(sampleRate, { rt60Sec: params.rt60Sec ?? 0.8, predelayMs: 0 });
    this.convL = new MonoNonUniformConvolver(ir);
    this.convR = new MonoNonUniformConvolver(ir);
    this._tmpL = new Float32Array(128);
    this._tmpR = new Float32Array(128);
  }

  /** Zero latency: first 128-sample IR block runs via direct FIR on the current worklet quantum. */
  getLatencySamples() {
    return 0;
  }

  loadIR(irL, irR = irL) {
    this.convL.loadIR(irL);
    this.convR.loadIR(irR);
  }

  setParams(p = {}) {
    if (typeof p.wet === "number") this.wet = Math.max(0, Math.min(1, p.wet));
    if (typeof p.bypass === "boolean") this.bypass = p.bypass;
    if (p.ir) this.loadIR(p.ir, p.irR || p.ir);
  }

  reset() {
    this.convL.reset();
    this.convR.reset();
  }

  /** Process stereo AudioWorklet quantum (<= 128 samples). */
  process(inL, inR, outL, outR) {
    const n = inL.length;
    if (this.bypass) {
      outL.set(inL);
      outR.set(inR);
      return;
    }
    this.convL.processQuantum(inL, this._tmpL);
    this.convR.processQuantum(inR, this._tmpR);
    const w = this.wet, d = 1 - w;
    for (let i = 0; i < n; i++) {
      outL[i] = d * inL[i] + w * this._tmpL[i];
      outR[i] = d * inR[i] + w * this._tmpR[i];
    }
  }
}
