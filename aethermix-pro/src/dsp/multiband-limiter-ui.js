/**
 * AetherMix Pro v2.5 (V25-1) — True-Peak Lookahead 4-Band Multiband Limiter UI
 */
import { engine, setStatus } from "../ui.js";
import { MultibandLimiterKernel, MBLIMITER_DEFAULTS } from "./multiband-limiter-v25.js";

function mountMbLimiterUI() {
  if (document.getElementById("v25MbLimiterPanel")) return;
  const host = document.getElementById("panel-master") || document.querySelector("main") || document.body;
  const previewKernel = new MultibandLimiterKernel(48000);

  const sec = document.createElement("section");
  sec.id = "v25MbLimiterPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "True-Peak Lookahead Multiband Mastering Limiter");
  sec.innerHTML = `
    <div class="panel-header"><h3>True-Peak Lookahead Multiband Limiter (v2.5)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <label>Ceiling (dBTP) <input id="v25MbCeil" type="number" step="0.1" min="-6" max="0" value="-1.0" style="width:64px"></label>
        <label>Lookahead (ms) <input id="v25MbLook" type="number" step="0.5" min="0" max="10" value="2.5" style="width:60px"></label>
        <label>Band Link <input id="v25MbLink" type="range" min="0" max="1" step="0.05" value="0.25"></label>
        <button id="v25MbAuditBtn" class="btn btn-sm">Analyze 4-Band GR</button>
      </div>
      <div id="v25MbStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">4-Band LR4 (120 / 1200 / 6500 Hz) True-Peak Limiter ready.</div>
    </div>`;
  host.appendChild(sec);

  const runPreview = () => {
    const buf = engine.tracks?.[0]?.buffer;
    const sr = buf?.sampleRate || 48000;
    const k = new MultibandLimiterKernel(sr);
    const n = buf ? Math.min(buf.length, sr) : 4800;
    const L = buf ? Float32Array.from(buf.getChannelData(0).subarray(0, n)) : new Float32Array(n);
    const R = buf && buf.numberOfChannels > 1 ? Float32Array.from(buf.getChannelData(1).subarray(0, n)) : Float32Array.from(L);
    const params = {
      ...MBLIMITER_DEFAULTS,
      bypass: false,
      ceilingDb: Number(document.getElementById("v25MbCeil").value),
      lookaheadMs: Number(document.getElementById("v25MbLook").value),
      bandLink: Number(document.getElementById("v25MbLink").value)
    };
    for (let off = 0; off < n; off += 128) {
      const end = Math.min(n, off + 128);
      k.processBlock([L.subarray(off, end), R.subarray(off, end)], end - off, params);
    }
    const m = k.getMeter();
    document.getElementById("v25MbStatus").textContent =
      `GR: ${m.grDb} dB | Bands [L:${m.bandGrDb[0]} LM:${m.bandGrDb[1]} HM:${m.bandGrDb[2]} H:${m.bandGrDb[3]}] dB | Out TP: ${m.truePeakDb} dBTP`;
    setStatus(`Multiband Limiter GR: ${m.grDb} dB (TP ${m.truePeakDb} dBTP).`);
    return m;
  };

  document.getElementById("v25MbAuditBtn").addEventListener("click", runPreview);
  window.AetherMixMbLimiter = { previewKernel, runPreview };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountMbLimiterUI);
  else queueMicrotask(mountMbLimiterUI);
}
