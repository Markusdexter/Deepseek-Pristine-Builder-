/**
 * AetherMix Pro v2.8 (V28-3) — Vinyl & Cassette Mastering Simulation UI
 */
import { engine, setStatus } from "../ui.js";
import { simulateVinylLathe, simulateCassetteTape } from "./analog-media-master.js";

function mountAnalogMediaUI() {
  if (document.getElementById("v28AnalogMediaPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v28AnalogMediaPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Vinyl & Cassette Mastering Pre-Emphasis");
  sec.innerHTML = `
    <div class="panel-header"><h3>Vinyl &amp; Cassette Mastering Pre-Emphasis + RIAA / Lathe Sim (v2.8)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <select id="v28MediaMode">
          <option value="vinyl">Vinyl Lathe (RIAA + 150 Hz Elliptical)</option>
          <option value="cassette">Cassette Tape (IEC Type II CrO2 70µs)</option>
        </select>
        <button id="v28MediaRunBtn" class="btn btn-sm">Simulate Analog Master</button>
      </div>
      <div id="v28MediaStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Loudness-matched RIAA lathe &amp; cassette simulator ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const mode = document.getElementById("v28MediaMode").value;
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.5), t0?.length || 12000);
    const L = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const R = t0 && t0.numberOfChannels > 1 ? t0.getChannelData(1).subarray(0, len) : L;
    const res = mode === "vinyl" ? simulateVinylLathe(L, R, sr) : simulateCassetteTape(L, R, sr);
    document.getElementById("v28MediaStatus").textContent =
      `Simulated ${mode === "vinyl" ? "Vinyl Lathe (IEC 60098 RIAA)" : "Cassette CrO2 (70µs)"} — ${res.left.length} samples loudness-matched.`;
    setStatus(`Analog media simulation (${mode}) complete.`);
    return res;
  };

  document.getElementById("v28MediaRunBtn").addEventListener("click", run);
  window.AetherMixAnalogMedia = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAnalogMediaUI);
  else queueMicrotask(mountAnalogMediaUI);
}
