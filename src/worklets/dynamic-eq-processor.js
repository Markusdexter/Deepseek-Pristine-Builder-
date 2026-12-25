/**
 * AetherMix Pro v1.3 — Dynamic EQ AudioWorklet processor.
 *
 * Runs the shared EqDspCore on the audio thread. The main thread sends the full EQ state
 * ({ bypass, bands }) through the port whenever a parameter changes; the processor reports
 * the current dynamic gain offsets and detector levels back about every 40 ms so the UI can
 * draw the moving dynamic curve in real time.
 *
 * Works identically inside OfflineAudioContext, so dynamic EQ is rendered into exports.
 */
import { EqDspCore } from "../eq-dsp.js";

class DynamicEqProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.core = new EqDspCore(sampleRate, 2);
    if (opts.state) this.core.setConfig(opts.state);
    this._reportCounter = 0;
    this._reportEvery = Math.max(1, Math.round((sampleRate * 0.04) / 128));
    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "config") {
        this.core.setConfig(msg.state || {});
      } else if (msg.type === "reset-report") {
        this._reportCounter = 0;
      }
    };
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const input = inputs[0] || [];
    this.core.process(input, output, output[0].length);

    if (++this._reportCounter >= this._reportEvery) {
      this._reportCounter = 0;
      const deltas = this.core.getDynamicDeltas();
      let active = false;
      for (let i = 0; i < deltas.length; i++) {
        if (Math.abs(deltas[i]) > 0.01) { active = true; break; }
      }
      // Always report while dynamics are active, and once when they settle back to zero.
      if (active || this._wasActive) {
        this.port.postMessage({
          type: "dyn",
          deltas: Array.from(deltas),
          levels: Array.from(this.core.getDetectorLevels())
        });
      }
      this._wasActive = active;
    }
    return true;
  }
}

registerProcessor("aethermix-dynamic-eq", DynamicEqProcessor);
