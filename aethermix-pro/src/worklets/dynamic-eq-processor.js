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
import { EqDspCore, MAX_EQ_BANDS } from "../eq-dsp.js";

/**
 * v1.3 integration (automation lanes + interactive EQ): per-band gain / frequency AudioParams
 * ("g<band>" in dB, "f<band>" in Hz). The automation lanes schedule EQ automation on the legacy
 * biquad filters of each ParametricEQ, which are disconnected once this worklet takes over, so
 * src/dynamic-eq.js mirrors those automation events onto these parameters.
 *
 * The main thread keeps these parameters equal to the band configuration whenever a band's gain or
 * frequency is edited, so without automation they simply reproduce the configured values.
 */
const AUTOMATION_PARAM_BANDS = MAX_EQ_BANDS;

class DynamicEqProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const d = [];
    for (let i = 0; i < AUTOMATION_PARAM_BANDS; i++) {
      d.push({ name: "g" + i, defaultValue: 0, minValue: -120, maxValue: 120, automationRate: "a-rate" });
      d.push({ name: "f" + i, defaultValue: 1000, minValue: 1, maxValue: 96000, automationRate: "a-rate" });
    }
    return d;
  }

  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.core = new EqDspCore(sampleRate, 2);
    if (opts.state) this.core.setConfig(opts.state);
    this.alive = true;
    this._reportCounter = 0;
    this._reportEvery = Math.max(1, Math.round((sampleRate * 0.04) / 128));
    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "config") {
        this.core.setConfig(msg.state || {});
      } else if (msg.type === "reset-report") {
        this._reportCounter = 0;
      } else if (msg.type === "dispose") {
        this.alive = false;
      }
    };
  }

  /** Follow the mirrored automation parameters (they always carry the audible gain / frequency). */
  _applyAutomationParams(parameters, frames) {
    const core = this.core;
    const n = Math.min(core.bands.length, AUTOMATION_PARAM_BANDS);
    for (let b = 0; b < n; b++) {
      const g = parameters["g" + b];
      const f = parameters["f" + b];
      if (!g || !f) continue;
      core.setBandAutomation(b, g[0], f[0]);
      if ((g.length > 1 && g[g.length - 1] !== g[0]) || (f.length > 1 && f[f.length - 1] !== f[0])) {
        core.setBandAutomationTarget(b, g[g.length - 1], f[f.length - 1], frames - 1);
      }
    }
  }

  process(inputs, outputs, parameters) {
    if (!this.alive) return false;
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const input = inputs[0] || [];
    if (parameters) this._applyAutomationParams(parameters, output[0].length);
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
