/**
 * AetherMix Pro v2.5 (V25-3) — Mix-Bus Translation Simulator UI
 */
import { engine, setStatus } from "../ui.js";
import { runTranslationReport } from "./translation-sim.js";

function mountTranslationSimUI() {
  if (document.getElementById("v25TranslationPanel")) return;
  const host = document.getElementById("panel-qc") || document.getElementById("panel-analysis") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v25TranslationPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mix-Bus Translation Simulator");
  sec.innerHTML = `
    <div class="panel-header"><h3>Automated Mix-Bus Translation Simulator (v2.5)</h3></div>
    <div class="panel-body">
      <button id="v25TransRunBtn" class="btn btn-sm">Simulate All 5 Environments (Car / Phone / Club / Nearfield / Earbuds)</button>
      <div id="v25TransOut" role="status" aria-live="polite" style="font-size:12px;margin-top:8px;color:#9bb0cc;">Click to test mix translation across 5 playback systems.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const buf = engine.tracks?.[0]?.buffer || {
      sampleRate: 48000, numberOfChannels: 2, length: 4800,
      getChannelData: () => new Float32Array(4800)
    };
    const rep = runTranslationReport(buf);
    document.getElementById("v25TransOut").textContent =
      `Avg Score: ${rep.averageScore}/100 (Weakest: ${rep.weakestProfile}) | ` +
      rep.profiles.map((p) => `${p.name}: ${p.translationScore} (${p.rmsDeltaDb >= 0 ? "+" : ""}${p.rmsDeltaDb} dB)`).join(" • ");
    setStatus(`Translation Simulator avg score: ${rep.averageScore}/100.`);
    return rep;
  };

  document.getElementById("v25TransRunBtn").addEventListener("click", run);
  window.AetherMixTranslationSim = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountTranslationSimUI);
  else queueMicrotask(mountTranslationSimUI);
}
