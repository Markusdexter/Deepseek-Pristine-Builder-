/**
 * AetherMix Pro v2.7 (V27-2) — Spectral De-Reverb & Room-Tail Suppressor UI
 */
import { engine, setStatus } from "../ui.js";
import { applySpectralDereverb, estimateReverbReductionDb } from "./spectral-dereverb.js";

function mountDereverbUI() {
  if (document.getElementById("v27DereverbPanel")) return;
  const host = document.getElementById("panel-mastering") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v27DereverbPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Spectral De-Reverb & Room-Tail Suppressor");
  sec.innerHTML = `
    <div class="panel-header"><h3>Spectral De-Reverb &amp; Room-Tail Suppressor (v2.7)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <label>Strength <input id="v27DereverbStrength" type="range" min="0" max="100" value="75" /></label>
        <label>Tail (ms) <input id="v27DereverbTail" type="range" min="60" max="800" value="250" /></label>
        <button id="v27DereverbApplyBtn" class="btn btn-sm">Suppress Room Tail</button>
      </div>
      <div id="v27DereverbStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">STFT late-reflection attenuation ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const strength = Number(document.getElementById("v27DereverbStrength").value) / 100;
    const tailMs = Number(document.getElementById("v27DereverbTail").value);
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(sr, t0?.length || 4800);
    const raw = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const proc = applySpectralDereverb(raw, sr, { strength, tailMs });
    const redDb = estimateReverbReductionDb(raw, proc, Math.floor(len * 0.3), len);
    document.getElementById("v27DereverbStatus").textContent =
      `De-Reverb applied (strength ${Math.round(strength * 100)}%, tail ${tailMs} ms) — tail reduction: ${redDb.toFixed(1)} dB`;
    setStatus(`Spectral De-Reverb complete (${redDb.toFixed(1)} dB tail attenuation).`);
    return { proc, redDb };
  };

  document.getElementById("v27DereverbApplyBtn").addEventListener("click", run);
  window.AetherMixDereverb = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountDereverbUI);
  else queueMicrotask(mountDereverbUI);
}
