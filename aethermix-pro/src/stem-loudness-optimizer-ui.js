/**
 * AetherMix Pro v2.9 (V29-3) — Stem-Level Loudness & DR Optimizer UI
 */
import { engine, setStatus } from "./ui.js";
import { optimizeStemBalance } from "./stem-loudness-optimizer.js";

function mountStemOptUI() {
  if (document.getElementById("v29StemOptPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v29StemOptPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Stem-Level Loudness & DR Optimizer");
  sec.innerHTML = `
    <div class="panel-header"><h3>Stem-Level Loudness &amp; Dynamic Range Target Optimizer (v2.9)</h3></div>
    <div class="panel-body">
      <button id="v29StemOptBtn" class="btn btn-sm">Optimize Per-Stem LUFS &amp; DR Balance</button>
      <div id="v29StemOptStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Per-stem LUFS/Crest role balancer ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const roles = ["drums", "bass", "vocals", "music"];
    const stems = (engine.tracks || []).filter((t) => t.buffer).map((t, i) => ({
      name: t.name,
      role: roles[i % roles.length],
      buffer: t.buffer
    }));
    const res = optimizeStemBalance(stems, { masterTargetLufs: -14.0, ceilingDb: -1.0 });
    document.getElementById("v29StemOptStatus").textContent =
      `Balanced ${res.stemReports.length} stem(s) → Master ${res.masterAfterLufs} LUFS, TP ${res.masterAfterTruePeakDb} dBTP`;
    setStatus(`Stem loudness optimizer complete (${res.masterAfterLufs} LUFS).`);
    return res;
  };

  document.getElementById("v29StemOptBtn").addEventListener("click", run);
  window.AetherMixStemOptimizer = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountStemOptUI);
  else queueMicrotask(mountStemOptUI);
}
