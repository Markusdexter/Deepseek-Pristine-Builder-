/**
 * AetherMix Pro v2.5 (V25-4) — Tempo-Synced LFO & Envelope Modulation Matrix UI
 */
import { setStatus } from "../ui.js";
import { ModulationMatrix } from "./modulation-matrix.js";

function mountModMatrixUI() {
  if (document.getElementById("v25ModMatrixPanel")) return;
  const host = document.getElementById("panel-master") || document.querySelector("main") || document.body;
  const matrix = new ModulationMatrix({ bpm: 120, sampleRate: 48000 });
  matrix.addRoute({ source: "lfo1", targetPath: "master.eq.band2.freq", baseValue: 1000, min: 200, max: 4000, depth: 0.25 });

  const sec = document.createElement("section");
  sec.id = "v25ModMatrixPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Tempo-Synced LFO & Envelope Modulation Matrix");
  sec.innerHTML = `
    <div class="panel-header"><h3>Tempo-Synced LFO &amp; Envelope Modulation Matrix (v2.5)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <label>BPM <input id="v25ModBpm" type="number" value="120" min="40" max="240" style="width:60px"></label>
        <select id="v25ModWave" aria-label="LFO Waveform">
          <option value="sine">Sine</option><option value="triangle">Triangle</option><option value="saw">Saw</option><option value="square">Square</option><option value="sh">S&amp;H</option>
        </select>
        <select id="v25ModDiv" aria-label="LFO Sync Division">
          <option value="1/16">1/16</option><option value="1/8">1/8</option><option value="1/4" selected>1/4</option><option value="1/2">1/2</option><option value="1bar">1 Bar</option>
        </select>
        <button id="v25ModEvalBtn" class="btn btn-sm">Evaluate Matrix</button>
      </div>
      <div id="v25ModStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">1 modulation route active (LFO1 → master.eq.band2.freq).</div>
    </div>`;
  host.appendChild(sec);

  const evaluateNow = (t = 0.125) => {
    matrix.bpm = Number(document.getElementById("v25ModBpm").value) || 120;
    matrix.configureLfo("lfo1", {
      waveform: document.getElementById("v25ModWave").value,
      division: document.getElementById("v25ModDiv").value
    });
    const out = matrix.evaluate(t, new Float32Array(256).fill(0.4));
    document.getElementById("v25ModStatus").textContent =
      `LFO1=${out.sources.lfo1.toFixed(2)} ENV1=${out.sources.env1.toFixed(2)} | Targets: ${JSON.stringify(out.targets)}`;
    setStatus("Evaluated tempo-synced modulation matrix.");
    return out;
  };

  document.getElementById("v25ModEvalBtn").addEventListener("click", () => evaluateNow(0.125));
  window.AetherMixModMatrix = { matrix, evaluateNow };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountModMatrixUI);
  else queueMicrotask(mountModMatrixUI);
}
