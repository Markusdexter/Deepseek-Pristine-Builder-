/**
 * AetherMix Pro v3.0 (V30-2) — Dynamic Spectral De-Esser UI
 */
import { engine, setStatus } from "../ui.js";
import { applySpectralDeesser } from "./spectral-deesser.js";

function mountDeesserUI() {
  if (document.getElementById("v30DeesserPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v30DeesserPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Dynamic Spectral De-Esser");
  sec.innerHTML = `
    <div class="panel-header"><h3>Dynamic Spectral De-Esser (4.5–10.5 kHz Split-Band) (v3.0)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <label>Threshold (dB) <input id="v30DeessThresh" type="range" min="-40" max="-6" value="-24" /></label>
        <label>Ratio <input id="v30DeessRatio" type="range" min="2" max="12" value="6" /></label>
        <button id="v30DeessRunBtn" class="btn btn-sm">De-Ess Preview</button>
      </div>
      <div id="v30DeessStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Adaptive split-band sibilance compressor ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const thresholdDb = Number(document.getElementById("v30DeessThresh").value);
    const ratio = Number(document.getElementById("v30DeessRatio").value);
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.4), t0?.length || 8192);
    const raw = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const res = applySpectralDeesser(raw, sr, { thresholdDb, ratio });
    document.getElementById("v30DeessStatus").textContent =
      `De-Esser applied (thresh ${thresholdDb} dB, ${ratio}:1) — max GR: ${res.maxGainReductionDb} dB (${res.sibilantFramesPct}% active).`;
    setStatus(`Spectral de-esser complete (max GR ${res.maxGainReductionDb} dB).`);
    return res;
  };

  document.getElementById("v30DeessRunBtn").addEventListener("click", run);
  window.AetherMixDeesser = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountDeesserUI);
  else queueMicrotask(mountDeesserUI);
}
