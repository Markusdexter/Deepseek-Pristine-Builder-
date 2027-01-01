/**
 * AetherMix Pro — CPU / DSP Load Meter Worklet (v1.3 platform)
 *
 * Pass-through processor placed after the monitor bus. Chrome does not expose performance.now()
 * inside AudioWorkletGlobalScope, so timing uses Date.now() (1 ms resolution) and averages over
 * ~0.5 s windows:
 *   - callbackMs: mean wall time spent inside this callback (includes a fixed calibration spin so
 *     the measurement rises above the 1 ms clock granularity)
 *   - periodMs: mean wall time between consecutive render quanta. A healthy audio thread delivers
 *     quanta at the nominal period (128 / sampleRate); sustained lateness indicates overload.
 * The main thread converts these into a 0..1 load estimate. Silent and allocation-free in process().
 */

class CpuMeterProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lastStart = -1;
    this.busyAccum = 0;
    this.periodAccum = 0;
    this.quanta = 0;
    this.now = typeof performance !== "undefined" && typeof performance.now === "function"
      ? () => performance.now()
      : () => Date.now();
    this.clock = this.now === null ? "none" : (typeof performance !== "undefined" ? "performance" : "date");
    this.callbackAccum = 0;
    this.sink = 0;
    this.reportEvery = Math.max(16, Math.round((sampleRate * 0.5) / 128));
    this.port.onmessage = (ev) => {
      if (ev.data === "reset") { this.busyAccum = 0; this.periodAccum = 0; this.quanta = 0; }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (input && output) {
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || input[0];
        if (src) output[ch].set(src);
        else output[ch].fill(0);
      }
    }
    const start = this.now();
    if (this.lastStart >= 0) {
      const period = start - this.lastStart;
      const quantumMs = (128 / sampleRate) * 1000;
      // Ignore gaps caused by a suspended context (period far larger than a quantum).
      if (period >= 0 && period < quantumMs * 20) {
        this.periodAccum += period;
        this.quanta++;
      }
    }
    this.lastStart = start;
    // Fixed calibration workload (~tens of microseconds) lifts the busy time above clock granularity.
    let x = this.sink;
    for (let k = 0; k < 400; k++) x += Math.sqrt(k + (x % 1));
    this.sink = x % 1000;
    this.callbackAccum += this.now() - start;

    if (this.quanta >= this.reportEvery) {
      const quantumMs = (128 / sampleRate) * 1000;
      this.port.postMessage({
        type: "cpu",
        callbackMs: this.callbackAccum / this.quanta,
        avgPeriodMs: this.periodAccum / this.quanta,
        quantumMs,
        quanta: this.quanta,
        clock: this.clock
      });
      this.periodAccum = 0;
      this.callbackAccum = 0;
      this.quanta = 0;
    }
    return true;
  }
}

registerProcessor("aethermix-cpu-meter", CpuMeterProcessor);
