/**
 * AetherMix Pro v2.9 (V29-1) — Partitioned Convolution Reverb & IR Loader UI
 */
import { engine, setStatus } from "../ui.js";
import { PartitionedConvolver, generateSyntheticRoomIR } from "./convolution-reverb.js";

function mountConvReverbUI() {
  if (document.getElementById("v29ConvReverbPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v29ConvReverbPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Partitioned Convolution Reverb & IR Loader");
  sec.innerHTML = `
    <div class="panel-header"><h3>Partitioned FFT Convolution Reverb &amp; IR Loader (v2.9)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <label>RT60 (s) <input id="v29ConvRt60" type="range" min="2" max="30" value="12" /></label>
        <label>Wet (%) <input id="v29ConvWet" type="range" min="0" max="100" value="35" /></label>
        <button id="v29ConvRunBtn" class="btn btn-sm">Convolve Preview</button>
      </div>
      <div id="v29ConvStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Uniform partitioned FFT convolver ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const rt60Sec = Number(document.getElementById("v29ConvRt60").value) / 10;
    const dryWet = Number(document.getElementById("v29ConvWet").value) / 100;
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.4), t0?.length || 8192);
    const raw = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const ir = generateSyntheticRoomIR(sr, { rt60Sec });
    const conv = new PartitionedConvolver(ir, 512);
    const out = conv.convolve(raw, { dryWet });
    document.getElementById("v29ConvStatus").textContent =
      `Convolved ${out.length} samples with ${conv.numPartitions} FFT partitions (RT60 ${rt60Sec.toFixed(1)}s, wet ${Math.round(dryWet * 100)}%).`;
    setStatus("Partitioned convolution reverb preview complete.");
    return { out, partitions: conv.numPartitions };
  };

  document.getElementById("v29ConvRunBtn").addEventListener("click", run);
  window.AetherMixConvReverb = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountConvReverbUI);
  else queueMicrotask(mountConvReverbUI);
}
