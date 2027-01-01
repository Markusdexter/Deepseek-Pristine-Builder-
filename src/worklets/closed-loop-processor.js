import { ClosedLoopStream } from "../dsp/closed-loop-stream.js";

class ClosedLoopProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.stream = new ClosedLoopStream(sampleRate, options?.processorOptions?.stages || []);
    this.pair = [new Float32Array(0), new Float32Array(0)];
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data?.type === "stages") this.stream.setStages(e.data.stages);
      else if (e.data?.type === "dispose") this.alive = false;
    };
  }
  process(inputs, outputs) {
    if (!this.alive) return false;
    const input = inputs[0] || [];
    const output = outputs[0];
    if (!output || !output.length) return true;
    const L = output[0], R = output[1] || output[0];
    if (input.length) {
      L.set(input[0]);
      if (R !== L) R.set(input[1] || input[0]);
    } else {
      L.fill(0);
      R.fill(0);
    }
    this.pair[0] = L;
    this.pair[1] = R;
    this.stream.process(this.pair, L.length);
    return true;
  }
}
registerProcessor("aethermix-closed-loop", ClosedLoopProcessor);
