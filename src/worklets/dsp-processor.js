/**
 * AetherMix Pro v1.3 — Mastering DSP AudioWorkletProcessor
 *
 * One processor class ("aethermix-dsp") hosts any of the v1.3 kernels selected through
 * processorOptions.type: clipper, deesser, transient, exciter, tape, midside, glue.
 *
 * Real-time safety:
 *  - The kernel and the channel pointer array are created in the constructor.
 *  - process() only copies samples and calls kernel.process(); it never allocates.
 *  - Parameters arrive as complete plain objects through the message port and are
 *    smoothed inside the kernels, so control changes do not zipper.
 *
 * Messages in:  { type: "params", params } | { type: "reset" }
 * Messages out: { type: "meter", grDb, latency } about every 40 ms.
 */

import { createKernel } from "../dsp/processors.js";

class AetherMixDspProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.kernel = createKernel(opts.type, sampleRate);
    if (opts.params) this.kernel.setParams(opts.params);
    this.kernel.snapBypass();
    this.channels = [null, null];
    this.meterCountdown = 0;
    this.alive = true;
    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "params" && msg.params) {
        this.kernel.setParams(msg.params);
      } else if (msg.type === "reset") {
        this.kernel.reset();
      } else if (msg.type === "dispose") {
        this.alive = false;
      }
    };
  }

  process(inputs, outputs) {
    if (!this.alive) return false;
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const n = output[0].length;
    const inCh = input ? input.length : 0;
    const outCh = Math.min(2, output.length);

    if (inCh === 0) {
      // No connected source: output silence but keep the processor alive.
      for (let c = 0; c < output.length; c++) output[c].fill(0);
      return true;
    }

    const chans = this.channels;
    for (let c = 0; c < outCh; c++) {
      const src = inCh > c ? input[c] : input[0]; // up-mix mono to stereo
      const dst = output[c];
      if (src !== dst) dst.set(src);
      chans[c] = dst;
    }
    for (let c = outCh; c < output.length; c++) output[c].fill(0);

    if (outCh === 1) {
      this.kernel.process(chans[0] ? [chans[0]] : [], n);
    } else {
      const scIn = inputs[1];
    const scChans = scIn && scIn.length > 0 ? [scIn[0], scIn[1] || scIn[0]] : null;
    this.kernel.process(chans, n, scChans);
    }

    this.meterCountdown -= n;
    if (this.meterCountdown <= 0) {
      this.meterCountdown = Math.round(sampleRate * 0.04);
      this.port.postMessage({
        type: "meter",
        grDb: (this.kernel.meter ? this.kernel.meter.grDb : 0),
        latency: this.kernel.latencySamples
      });
    }
    return true;
  }
}

registerProcessor("aethermix-dsp", AetherMixDspProcessor);
