/**
 * AetherMix Pro v2.4 (V24-1) — Multi-Reference Spectral Match EQ Blender UI
 */
import { engine, setStatus, syncUIFromEngine } from "../ui.js";
import { SpectralMatchBlender } from "./spectral-match-blender.js";

const PRESET_CURVES = {
  "Modern Pop": [-18,-15,-14,-15,-16,-17,-18,-18,-18,-17,-16,-16,-15,-15,-14,-14,-14,-15,-16,-17,-18,-20,-22,-25],
  "Warm Analog": [-16,-13,-12,-13,-14,-15,-16,-16,-17,-17,-18,-18,-19,-19,-20,-21,-22,-23,-24,-26,-28,-30,-32,-35],
  "Club Sub-Heavy": [-12,-10,-11,-13,-16,-18,-19,-19,-18,-17,-16,-16,-15,-15,-15,-16,-16,-17,-18,-19,-21,-23,-25,-28]
};

function drawBlenderCanvas(canvas, result) {
  if (!canvas || !result) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#0b0f17";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();

  const drawCurve = (arr, color, yScale, yOffset) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = (i / (arr.length - 1)) * w;
      const y = h / 2 - (arr[i] - yOffset) * yScale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  };
  drawCurve(result.correctionDb, "#00d2ff", h / 16, 0);
}

function mountSpectralBlenderUI() {
  if (document.getElementById("v24SpectralBlenderPanel")) return;
  const host = document.getElementById("panel-analysis") || document.querySelector("main") || document.body;
  const blender = new SpectralMatchBlender();
  blender.setReference(0, "Modern Pop", PRESET_CURVES["Modern Pop"], 0.6);
  blender.setReference(1, "Warm Analog", PRESET_CURVES["Warm Analog"], 0.4);
  blender.setReference(2, "Club Sub-Heavy", PRESET_CURVES["Club Sub-Heavy"], 0.0);

  const sec = document.createElement("section");
  sec.id = "v24SpectralBlenderPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Multi-Reference Spectral Match EQ Blender");
  sec.innerHTML = `
    <div class="panel-header"><h3>Multi-Reference Spectral Match EQ Blender (v2.4)</h3></div>
    <div class="panel-body">
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px;">
        <label>Ref 1 (Modern Pop) <input id="v24BlendW0" type="range" min="0" max="1" step="0.05" value="0.6"></label>
        <label>Ref 2 (Warm Analog) <input id="v24BlendW1" type="range" min="0" max="1" step="0.05" value="0.4"></label>
        <label>Ref 3 (Club Sub) <input id="v24BlendW2" type="range" min="0" max="1" step="0.05" value="0"></label>
      </div>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
        <label>Amount <input id="v24BlendAmt" type="range" min="0" max="1" step="0.05" value="0.75"></label>
        <label>Smoothing <input id="v24BlendSmooth" type="range" min="0" max="1" step="0.05" value="0.35"></label>
        <button id="v24BlendComputeBtn" class="btn btn-sm">Compute Match Curve</button>
        <button id="v24BlendApplyBtn" class="btn btn-sm">Apply to Master EQ</button>
      </div>
      <canvas id="v24BlenderCanvas" width="480" height="90" style="width:100%;height:90px;border-radius:4px;"></canvas>
      <div id="v24BlendStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Ready (3 reference curves loaded).</div>
    </div>`;
  host.appendChild(sec);

  let lastResult = null;
  const computeNow = () => {
    blender.setWeight(0, Number(document.getElementById("v24BlendW0").value));
    blender.setWeight(1, Number(document.getElementById("v24BlendW1").value));
    blender.setWeight(2, Number(document.getElementById("v24BlendW2").value));
    const buf = engine.tracks?.[0]?.buffer || new Float32Array(4096);
    lastResult = blender.compute(buf, {
      amount: Number(document.getElementById("v24BlendAmt").value),
      smoothing: Number(document.getElementById("v24BlendSmooth").value)
    });
    drawBlenderCanvas(document.getElementById("v24BlenderCanvas"), lastResult);
    document.getElementById("v24BlendStatus").textContent =
      `Blended ${lastResult.activeReferences} ref(s) — RMS match delta: ${lastResult.rmsDeltaDb} dB.`;
    return lastResult;
  };

  document.getElementById("v24BlendComputeBtn").addEventListener("click", computeNow);
  document.getElementById("v24BlendApplyBtn").addEventListener("click", () => {
    const res = lastResult || computeNow();
    if (engine.eq && Array.isArray(engine.eq.bands)) {
      res.eqBands.forEach((b, i) => {
        if (engine.eq.bands[i]) {
          engine.eq.bands[i].frequency = b.frequency;
          engine.eq.bands[i].gain = b.gainDb;
          engine.eq.bands[i].Q = b.q;
        }
      });
      if (typeof engine.eq.update === "function") engine.eq.update();
      syncUIFromEngine();
    }
    setStatus(`Applied Multi-Reference Spectral Match EQ (${res.activeReferences} refs, ${res.rmsDeltaDb} dB RMS delta).`);
  });

  window.AetherMixSpectralBlender = { blender, computeNow, getLastResult: () => lastResult };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountSpectralBlenderUI);
  else queueMicrotask(mountSpectralBlenderUI);
}
