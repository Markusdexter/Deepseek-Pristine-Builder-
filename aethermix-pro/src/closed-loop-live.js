/** Final master corrections, applied after the existing chain just as in the assistant preview. */
import { ClosedLoopStream } from "./dsp/closed-loop-stream.js";
import { renderMasterChainOffline } from "./analysis/closed-loop-master.js";

const loads = new WeakMap();

function load(ctx) {
  if (!ctx?.audioWorklet || typeof AudioWorkletNode === "undefined") return Promise.resolve(false);
  if (!loads.has(ctx)) {
    loads.set(ctx, ctx.audioWorklet.addModule(new URL("./worklets/closed-loop-processor.js", import.meta.url))
      .then(() => true, () => false));
  }
  return loads.get(ctx);
}

export class ClosedLoopLive {
  constructor(engine) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.stages = [];
    this.node = null;
    this.ready = load(this.ctx).then(ok => {
      if (ok) {
        try {
          const node = new AudioWorkletNode(this.ctx, "aethermix-closed-loop", {
            numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
            channelCount: 2, channelCountMode: "explicit",
            processorOptions: { stages: this.getState() }
          });
          node.port.postMessage({ type: "stages", stages: this.getState() });
          this.node = node;
          this.backend = "worklet";
        } catch {
          this.fallback();
        }
      } else {
        this.fallback();
      }
      this.rewire();
      return Boolean(this.node);
    });
  }

  fallback() {
    if (typeof this.ctx.createScriptProcessor !== "function") return;
    const sp = this.ctx.createScriptProcessor(1024, 2, 2);
    this.stream = new ClosedLoopStream(this.ctx.sampleRate, this.stages);
    const pair = [new Float32Array(1024), new Float32Array(1024)];
    sp.onaudioprocess = e => {
      pair[0].set(e.inputBuffer.getChannelData(0));
      pair[1].set(e.inputBuffer.getChannelData(e.inputBuffer.numberOfChannels > 1 ? 1 : 0));
      this.stream.process(pair, 1024);
      e.outputBuffer.getChannelData(0).set(pair[0]);
      e.outputBuffer.getChannelData(1).set(pair[1]);
    };
    this.node = sp;
    this.backend = "script-processor";
  }

  getState() {
    return JSON.parse(JSON.stringify(this.stages));
  }

  setState(stages) {
    this.stages = JSON.parse(JSON.stringify(Array.isArray(stages) ? stages : []));
    if (this.backend === "worklet") this.node.port.postMessage({ type: "stages", stages: this.getState() });
    else if (this.stream) this.stream.setStages(this.stages);
    this.rewire();
  }

  rewire() {
    const e = this.engine;
    if (!e.masterGain || !e.mixMonitorGain) return;
    const active = this.stages.length > 0 && this.node;
    const next = active ? "active" : "bypass";
    if (this.routing === next) return;
    try { e.masterGain.disconnect(e.mixMonitorGain); } catch {}
    if (this.node) {
      try { e.masterGain.disconnect(this.node); } catch {}
      try { this.node.disconnect(e.mixMonitorGain); } catch {}
    }
    if (active) {
      e.masterGain.connect(this.node);
      this.node.connect(e.mixMonitorGain);
    } else {
      e.masterGain.connect(e.mixMonitorGain);
    }
    this.routing = next;
  }
}

export function getClosedLoopLive(engine) {
  if (!engine.closedLoopMaster) engine.closedLoopMaster = new ClosedLoopLive(engine);
  return engine.closedLoopMaster;
}

/** Apply saved corrections to an offline mix without changing its length or alignment. */
export function applyClosedLoopOffline(buffer, stages) {
  if (!stages || !stages.length) return buffer;
  let current = buffer;
  for (const p of stages) current = renderMasterChainOffline(current, p);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    buffer.getChannelData(c).set(current.getChannelData(c));
  }
  return buffer;
}

export function snapshotClosedLoop(engine) {
  return engine.closedLoopMaster ? engine.closedLoopMaster.getState() : [];
}
