/**
 * AetherMix Pro v2.4 (V24-4) — Mastering Chain Macro Designer & 2D X/Y Morph Pad UI
 */
import { engine, setStatus } from "./ui.js";
import { MacroMorphPad } from "./macro-morph-pad.js";

function drawPad(canvas, x, y, recording) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#0b0f17";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(255,255,255,0.1)";
  ctx.beginPath();
  ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
  ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
  ctx.stroke();

  ctx.fillStyle = "#8aa0bc";
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillText("WARM", 6, 13);
  ctx.fillText("AIRY", w - 34, 13);
  ctx.fillText("PUNCHY", 6, h - 6);
  ctx.fillText("WIDE", w - 34, h - 6);

  const px = x * w, py = y * h;
  ctx.fillStyle = recording ? "#ff4d6d" : "#00d2ff";
  ctx.beginPath();
  ctx.arc(px, py, 7, 0, Math.PI * 2);
  ctx.fill();
}

function mountMacroMorphUI() {
  if (document.getElementById("v24MacroMorphPanel")) return;
  const host = document.getElementById("panel-master") || document.querySelector("main") || document.body;
  const pad = new MacroMorphPad();
  pad.bindParameter({ id: "warmthDb", label: "Low Shelf", corners: { nw: 2.5, ne: 0, sw: 1.5, se: -0.5 } });
  pad.bindParameter({ id: "airDb", label: "Air Shelf", corners: { nw: -0.5, ne: 3.0, sw: 0.5, se: 2.5 } });
  pad.bindParameter({ id: "glueDb", label: "Bus Glue", corners: { nw: 1.5, ne: 0.5, sw: 3.5, se: 2.0 } });
  pad.bindParameter({ id: "widthPct", label: "Stereo Width", corners: { nw: 95, ne: 105, sw: 100, se: 130 } });

  const sec = document.createElement("section");
  sec.id = "v24MacroMorphPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mastering Macro Designer & X/Y Morph Pad");
  sec.innerHTML = `
    <div class="panel-header"><h3>Mastering Macro Designer &amp; X/Y Morph Pad (v2.4)</h3></div>
    <div class="panel-body" style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap;">
      <canvas id="v24MorphCanvas" width="180" height="140" tabindex="0" aria-label="2D X/Y Macro Morph Pad" style="border:1px solid rgba(255,255,255,0.14);border-radius:6px;cursor:crosshair;"></canvas>
      <div style="flex:1;min-width:200px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
          <button id="v24MorphRecBtn" class="btn btn-sm">Record Automation</button>
          <button id="v24MorphClearBtn" class="btn btn-sm">Clear Lanes</button>
        </div>
        <div id="v24MorphReadout" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;"></div>
      </div>
    </div>`;
  host.appendChild(sec);

  const canvas = document.getElementById("v24MorphCanvas");
  const readout = document.getElementById("v24MorphReadout");
  const recBtn = document.getElementById("v24MorphRecBtn");

  const update = (x, y) => {
    const t = typeof engine.getCurrentTime === "function" ? engine.getCurrentTime() : performance.now() / 1000;
    const vals = pad.setPosition(x, y, pad.recording ? t : null);
    drawPad(canvas, pad.x, pad.y, pad.recording);
    readout.textContent = `X:${pad.x.toFixed(2)} Y:${pad.y.toFixed(2)} | Warm:${vals.warmthDb.toFixed(1)}dB Air:${vals.airDb.toFixed(1)}dB Glue:${vals.glueDb.toFixed(1)}dB Width:${Math.round(vals.widthPct)}% | Keyframes: ${pad.getKeyframes().length}`;
  };
  update(0.5, 0.5);

  let dragging = false;
  const fromPtr = (e) => {
    const r = canvas.getBoundingClientRect();
    update((e.clientX - r.left) / Math.max(1, r.width), (e.clientY - r.top) / Math.max(1, r.height));
  };
  canvas.addEventListener("pointerdown", (e) => { dragging = true; fromPtr(e); });
  window.addEventListener("pointermove", (e) => { if (dragging) fromPtr(e); });
  window.addEventListener("pointerup", () => { dragging = false; });
  canvas.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.05;
    if (e.key === "ArrowRight") { e.preventDefault(); update(pad.x + step, pad.y); }
    if (e.key === "ArrowLeft") { e.preventDefault(); update(pad.x - step, pad.y); }
    if (e.key === "ArrowDown") { e.preventDefault(); update(pad.x, pad.y + step); }
    if (e.key === "ArrowUp") { e.preventDefault(); update(pad.x, pad.y - step); }
  });

  recBtn.addEventListener("click", () => {
    if (pad.recording) { pad.stopRecording(); recBtn.textContent = "Record Automation"; }
    else { pad.startRecording(); recBtn.textContent = "Stop Recording"; }
    drawPad(canvas, pad.x, pad.y, pad.recording);
    setStatus(pad.recording ? "Macro Morph Pad recording automation." : `Macro automation saved (${pad.getKeyframes().length} keyframes).`);
  });
  document.getElementById("v24MorphClearBtn").addEventListener("click", () => {
    pad.clearKeyframes();
    update(pad.x, pad.y);
  });

  window.AetherMixMacroMorph = { pad, update };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountMacroMorphUI);
  else queueMicrotask(mountMacroMorphUI);
}
