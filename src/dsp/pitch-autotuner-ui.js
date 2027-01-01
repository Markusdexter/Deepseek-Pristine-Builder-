/**
 * AetherMix Pro v2.8 (V28-1) — Scale-Locked Pitch Correction & Formant Auto-Tuner UI
 */
import { engine, setStatus } from "../ui.js";
import { SCALES, correctVocalPitch } from "./pitch-autotuner.js";

function mountAutoTunerUI() {
  if (document.getElementById("v28AutoTunerPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const scaleOpts = Object.keys(SCALES).map((s) => `<option value="${s}">${s}</option>`).join("");
  const sec = document.createElement("section");
  sec.id = "v28AutoTunerPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Scale-Locked Vocal Pitch Auto-Tuner");
  sec.innerHTML = `
    <div class="panel-header"><h3>Scale-Locked Vocal Pitch &amp; Formant Auto-Tuner (v2.8)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <select id="v28TuneScale">${scaleOpts}</select>
        <label>Strength <input id="v28TuneStrength" type="range" min="0" max="100" value="100" /></label>
        <button id="v28TuneRunBtn" class="btn btn-sm">Auto-Tune Vocal</button>
      </div>
      <div id="v28TuneStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">TD-PSOLA formant-preserving pitch correction ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const scale = document.getElementById("v28TuneScale").value;
    const strength = Number(document.getElementById("v28TuneStrength").value) / 100;
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(sr, t0?.length || 12000);
    const raw = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const res = correctVocalPitch(raw, sr, { rootPc: 0, scale, strength });
    document.getElementById("v28TuneStatus").textContent =
      `Detected: ${res.detectedHz} Hz → Target: ${res.targetHz} Hz (ratio ${res.ratio}, scale: ${scale})`;
    setStatus(`Vocal auto-tune applied (${res.detectedHz} → ${res.targetHz} Hz).`);
    return res;
  };

  document.getElementById("v28TuneRunBtn").addEventListener("click", run);
  window.AetherMixAutoTuner = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAutoTunerUI);
  else queueMicrotask(mountAutoTunerUI);
}
