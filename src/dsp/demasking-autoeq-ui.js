/**
 * AetherMix Pro v2.6 (V26-3) — Real-Time Dynamic De-Masking Auto-EQ UI
 */
import { engine, setStatus } from "../ui.js";
import { applyDynamicDemasking } from "./demasking-autoeq.js";

function mountDemaskingUI() {
  if (document.getElementById("v26DemaskingPanel")) return;
  const host = document.getElementById("panel-analysis") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v26DemaskingPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Real-Time Dynamic De-Masking Auto-EQ");
  sec.innerHTML = `
    <div class="panel-header"><h3>Real-Time Dynamic De-Masking Auto-EQ (v2.6)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <label>Max Cut (dB) <input id="v26DemaskCut" type="number" value="6" min="1" max="12" step="0.5" style="width:58px"></label>
        <button id="v26DemaskRunBtn" class="btn btn-sm">Run 2-Track Bark De-Masking</button>
      </div>
      <div id="v26DemaskStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">Dynamic 24-band Bark collision de-masker ready.</div>
    </div>`;
  host.appendChild(sec);

  const runDemask = () => {
    const t0 = engine.tracks?.[0]?.buffer;
    const t1 = engine.tracks?.[1]?.buffer || t0;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(sr, t0?.length || 4800, t1?.length || 4800);
    const p = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const t = t1 ? t1.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const res = applyDynamicDemasking(p, t, sr, { maxCutDb: Number(document.getElementById("v26DemaskCut").value) || 6 });
    document.getElementById("v26DemaskStatus").textContent =
      `Carved ${res.cuts.length} Bark band(s) | Masking: ${res.beforeMaskingDb} → ${res.afterMaskingDb} dB (-${res.reductionDb} dB).`;
    setStatus(`De-Masking Auto-EQ reduced masking by ${res.reductionDb} dB.`);
    return res;
  };

  document.getElementById("v26DemaskRunBtn").addEventListener("click", runDemask);
  window.AetherMixDemasking = { runDemask };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountDemaskingUI);
  else queueMicrotask(mountDemaskingUI);
}
