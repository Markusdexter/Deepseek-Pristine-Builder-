/**
 * AetherMix Pro v2.8 (V28-2) — HPSS + Mid-Side Vocal-Center Stem Separator UI
 */
import { engine, setStatus } from "../ui.js";
import { separateStemsHpssMidSide } from "./stem-separator.js";

function mountStemSepUI() {
  if (document.getElementById("v28StemSepPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v28StemSepPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "HPSS + Mid-Side Stem Separator");
  sec.innerHTML = `
    <div class="panel-header"><h3>HPSS + Mid-Side Vocal-Center Stem Separator (v2.8)</h3></div>
    <div class="panel-body">
      <button id="v28StemSepRunBtn" class="btn btn-sm">Separate Vocals / Drums / Harmonic / Other</button>
      <div id="v28StemSepStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">4-stem HPSS + Mid-Side separator ready.</div>
    </div>`;
  host.appendChild(sec);

  const run = () => {
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.5), t0?.length || 12000);
    const L = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const R = t0 && t0.numberOfChannels > 1 ? t0.getChannelData(1).subarray(0, len) : L;
    const stems = separateStemsHpssMidSide(L, R, sr);
    const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return (10 * Math.log10(Math.max(1e-12, s / Math.max(1, a.length)))).toFixed(1); };
    document.getElementById("v28StemSepStatus").textContent =
      `Stems extracted — Vocals: ${rms(stems.vocals)} dB | Drums: ${rms(stems.drums)} dB | Harmonic: ${rms(stems.harmonic)} dB | Other: ${rms(stems.other)} dB`;
    setStatus("HPSS + Mid-Side 4-stem separation complete.");
    return stems;
  };

  document.getElementById("v28StemSepRunBtn").addEventListener("click", run);
  window.AetherMixStemSep = { run };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountStemSepUI);
  else queueMicrotask(mountStemSepUI);
}
