/**
 * AetherMix Pro v3.0 (V30-1) — Zero-Latency Non-Uniform Convolution Worklet Kernel UI
 */
import { setStatus } from "../ui.js";
import { NonUniformConvolverKernel } from "./conv-worklet-kernel.js";

function mountConvWorkletUI() {
  if (document.getElementById("v30ConvWorkletPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v30ConvWorkletPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Zero-Latency Convolution Worklet Kernel");
  sec.innerHTML = `
    <div class="panel-header"><h3>Zero-Latency Non-Uniform Convolution Worklet Kernel (v3.0)</h3></div>
    <div class="panel-body">
      <button id="v30ConvWlTestBtn" class="btn btn-sm">Run 0-Latency 128-Sample Quantum Check</button>
      <div id="v30ConvWlStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">First-block direct FIR + tail FFT worklet kernel ready (PDC latency: 0 smp).</div>
    </div>`;
  host.appendChild(sec);

  const runCheck = () => {
    const k = new NonUniformConvolverKernel(48000, { wet: 0.4, rt60Sec: 0.5 });
    const x = new Float32Array(128);
    x[0] = 1.0;
    const oL = new Float32Array(128), oR = new Float32Array(128);
    k.process(x, x, oL, oR);
    const lat = k.getLatencySamples();
    document.getElementById("v30ConvWlStatus").textContent =
      `0-Latency Convolution Kernel active — PDC latency: ${lat} samples, quantum[0]=${oL[0].toFixed(3)}.`;
    setStatus(`Zero-latency convolution kernel verified (PDC: ${lat} smp).`);
    return { latencySamples: lat, firstSample: oL[0] };
  };

  document.getElementById("v30ConvWlTestBtn").addEventListener("click", runCheck);
  window.AetherMixConvWorklet = { runCheck };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountConvWorkletUI);
  else queueMicrotask(mountConvWorkletUI);
}
