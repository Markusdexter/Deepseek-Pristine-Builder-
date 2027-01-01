/**
 * AetherMix Pro v2.9 (V29-2) — Multi-Band Transient Shaper UI
 */
import { engine, setStatus } from "../ui.js";
import { applyMultibandTransientShaper } from "./multiband-transient-shaper.js";

function mountTransientShaperUI() {
  if (document.getElementById("v29TransientShaperPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v29TransientShaperPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Multi-Band Transient Shaper");
  sec.innerHTML = `
    <div class="panel-header"><h3>Multi-Band Transient Shaper &amp; Envelope Designer (v2.9)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <label>Low Atk <input id="v29TsLowAtk" type="range" min="-12" max="12" value="4" /></label>
        <label>Mid Sus <input id="v29TsMidSus" type="range" min="-12" max="12" value="-3" /></label>
        <label>High Atk <input id="v29TsHighAtk" type="range" min="-12" max="12" value="3" /></label>
        <button id="v29TsRunBtn" class="btn btn-sm">Shape Transients</button>
      </div>
      <div id="v29TsStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">3-band Attack/Sustain envelope designer ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const lowAtk = Number(document.getElementById("v29TsLowAtk").value);
    const midSus = Number(document.getElementById("v29TsMidSus").value);
    const highAtk = Number(document.getElementById("v29TsHighAtk").value);
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.4), t0?.length || 8192);
    const raw = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const out = applyMultibandTransientShaper(raw, sr, {
      low: { attackDb: lowAtk, sustainDb: 0 },
      mid: { attackDb: 0, sustainDb: midSus },
      high: { attackDb: highAtk, sustainDb: 0 }
    });
    document.getElementById("v29TsStatus").textContent =
      `Shaped ${out.length} samples (Low Atk ${lowAtk} dB, Mid Sus ${midSus} dB, High Atk ${highAtk} dB).`;
    setStatus("Multi-band transient shaping complete.");
    return out;
  };

  document.getElementById("v29TsRunBtn").addEventListener("click", run);
  window.AetherMixTransientShaper = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountTransientShaperUI);
  else queueMicrotask(mountTransientShaperUI);
}
