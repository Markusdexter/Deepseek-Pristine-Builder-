/**
 * AetherMix Pro v2.6 (V26-1) — Binaural 5.1 / 7.1.4 Virtual Room & Head-Tracked HRTF Monitor UI
 */
import { engine, setStatus } from "../ui.js";
import { renderBinauralMonitor } from "./binaural-hrtf-v26.js";

function mountBinauralHrtfUI() {
  if (document.getElementById("v26BinauralHrtfPanel")) return;
  const host = document.getElementById("panel-master") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v26BinauralHrtfPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Binaural 5.1 / 7.1.4 HRTF Monitor");
  sec.innerHTML = `
    <div class="panel-header"><h3>Binaural 5.1 / 7.1.4 Virtual Room &amp; Head-Tracked HRTF Monitor (v2.6)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <select id="v26HrtfLayout" aria-label="Speaker Layout">
          <option value="5.1">5.1 Surround</option>
          <option value="7.1.4" selected>7.1.4 Atmos Spatial</option>
        </select>
        <label>Head Yaw <input id="v26HrtfYaw" type="range" min="-180" max="180" step="5" value="0"></label>
        <label>Pitch <input id="v26HrtfPitch" type="range" min="-45" max="45" step="5" value="0"></label>
        <label>Room <input id="v26HrtfRoom" type="range" min="0" max="0.4" step="0.02" value="0.12"></label>
        <button id="v26HrtfRenderBtn" class="btn btn-sm">Render Binaural Preview</button>
      </div>
      <div id="v26HrtfStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">7.1.4 HRTF Virtual Room monitor ready.</div>
    </div>`;
  host.appendChild(sec);

  const renderPreview = () => {
    const buf = engine.tracks?.[0]?.buffer || { sampleRate: 48000, numberOfChannels: 2, length: 2400, getChannelData: () => new Float32Array(2400) };
    const res = renderBinauralMonitor(buf, {
      layout: document.getElementById("v26HrtfLayout").value,
      yawDeg: Number(document.getElementById("v26HrtfYaw").value),
      pitchDeg: Number(document.getElementById("v26HrtfPitch").value),
      roomMix: Number(document.getElementById("v26HrtfRoom").value)
    });
    document.getElementById("v26HrtfStatus").textContent =
      `Rendered ${res.layout} binaural monitor (Yaw ${res.yawDeg}°, Pitch ${res.pitchDeg}°, Max ITD ${res.maxItdMs} ms).`;
    setStatus(`Binaural ${res.layout} HRTF rendered (ITD ${res.maxItdMs} ms).`);
    return res;
  };

  document.getElementById("v26HrtfRenderBtn").addEventListener("click", renderPreview);
  window.AetherMixBinauralHrtf = { renderPreview };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountBinauralHrtfUI);
  else queueMicrotask(mountBinauralHrtfUI);
}
