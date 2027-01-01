/**
 * AetherMix Pro v2.4 (V24-2) — Stem-Aware Bus Glue & Sidechain Ducking Matrix UI
 */
import { engine, setStatus } from "../ui.js";
import { StemDuckingMatrix } from "./stem-ducking-matrix.js";

function mountDuckingMatrixUI() {
  if (document.getElementById("v24DuckingMatrixPanel")) return;
  const host = document.getElementById("panel-mixer") || document.querySelector("main") || document.body;
  const matrix = new StemDuckingMatrix();
  matrix.addRoute({ sourceId: "Kick", targetId: "Bass", thresholdDb: -18, ratio: 4, depthDb: 9, scFilterType: "lp", scFilterFreqHz: 180 });
  matrix.addRoute({ sourceId: "Vocal", targetId: "Music", thresholdDb: -20, ratio: 3, depthDb: 6, scFilterType: "bp", scFilterFreqHz: 2000 });

  const sec = document.createElement("section");
  sec.id = "v24DuckingMatrixPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Stem-Aware Bus Glue & Sidechain Ducking Matrix");
  sec.innerHTML = `
    <div class="panel-header"><h3>Stem-Aware Bus Glue &amp; Sidechain Ducking Matrix (v2.4)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <input id="v24ScSrc" type="text" value="Snare" style="width:90px" aria-label="Source Stem">
        <span>→</span>
        <input id="v24ScTgt" type="text" value="Pads" style="width:90px" aria-label="Target Bus">
        <select id="v24ScFilt" aria-label="Sidechain Filter">
          <option value="off">SC Filter: Off</option>
          <option value="lp">SC LP</option>
          <option value="hp">SC HP</option>
          <option value="bp" selected>SC BP</option>
        </select>
        <input id="v24ScFreq" type="number" value="1200" min="30" max="16000" style="width:72px" aria-label="SC Filter Hz">
        <label><input id="v24ScAud" type="checkbox"> Audition SC</label>
        <button id="v24ScAddBtn" class="btn btn-sm">Add Route</button>
      </div>
      <div id="v24ScRouteList" style="font-size:12px;margin-bottom:6px;"></div>
      <div id="v24ScStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">2 stem ducking routes active.</div>
    </div>`;
  host.appendChild(sec);

  const render = () => {
    const routes = matrix.listRoutes();
    document.getElementById("v24ScRouteList").innerHTML = routes.map((r) =>
      `<div style="display:flex;justify-content:space-between;padding:2px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
        <span><b>${r.sourceId}</b> → <b>${r.targetId}</b> (${r.thresholdDb} dB, ${r.ratio}:1, SC ${r.scFilterType.toUpperCase()} ${r.scFilterFreqHz} Hz${r.auditionSidechain ? " [AUDITION]" : ""})</span>
        <button data-rm="${r.id}" class="btn btn-sm">×</button>
      </div>`
    ).join("");
    document.getElementById("v24ScRouteList").querySelectorAll("button[data-rm]").forEach((btn) => {
      btn.addEventListener("click", () => { matrix.removeRoute(btn.dataset.rm); render(); });
    });
    document.getElementById("v24ScStatus").textContent = `${routes.length} stem ducking route(s) active.`;
  };
  render();

  document.getElementById("v24ScAddBtn").addEventListener("click", () => {
    try {
      const r = matrix.addRoute({
        sourceId: document.getElementById("v24ScSrc").value,
        targetId: document.getElementById("v24ScTgt").value,
        scFilterType: document.getElementById("v24ScFilt").value,
        scFilterFreqHz: Number(document.getElementById("v24ScFreq").value),
        auditionSidechain: document.getElementById("v24ScAud").checked
      });
      render();
      setStatus(`Added sidechain ducking route ${r.sourceId} → ${r.targetId}.`);
    } catch (e) {
      document.getElementById("v24ScStatus").textContent = e.message;
    }
  });

  window.AetherMixDuckingMatrix = { matrix, render };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountDuckingMatrixUI);
  else queueMicrotask(mountDuckingMatrixUI);
}
