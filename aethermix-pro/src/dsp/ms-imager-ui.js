/**
 * AetherMix Pro v2.3 Milestone 1 (V23-1) — Mid-Side Dynamic EQ & Band-Split
 * Stereo Imager UI with Live Goniometer Lissajous Overlay.
 */

import { engine } from "../ui.js";
import { computeGoniometerPoints } from "./ms-dyn-imager-v23.js";

const $ = (id) => document.getElementById(id);

function drawGoniometer(canvas, gonio) {
  if (!canvas || !gonio) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  const cx = w * 0.5, cy = h * 0.5, rad = Math.min(cx, cy) - 10;

  ctx.fillStyle = "#050912";
  ctx.fillRect(0, 0, w, h);

  // Polar circle + L/R/M/S axes
  ctx.strokeStyle = "rgba(148,163,184,0.18)";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - rad, cy); ctx.lineTo(cx + rad, cy);
  ctx.moveTo(cx, cy - rad); ctx.lineTo(cx, cy + rad);
  ctx.moveTo(cx - rad * 0.7, cy - rad * 0.7); ctx.lineTo(cx + rad * 0.7, cy + rad * 0.7);
  ctx.moveTo(cx + rad * 0.7, cy - rad * 0.7); ctx.lineTo(cx - rad * 0.7, cy + rad * 0.7);
  ctx.stroke();

  // Lissajous stereo cloud
  ctx.fillStyle = "rgba(56,189,248,0.75)";
  for (const p of gonio.points) {
    const px = cx + p.x * rad * 1.4;
    const py = cy - p.y * rad * 1.4;
    ctx.fillRect(px, py, 2, 2);
  }

  ctx.fillStyle = "#94a3b8";
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillText(`r=${gonio.correlation >= 0 ? "+" : ""}${gonio.correlation} | S/M=${Math.round(gonio.widthRatio * 100)}%`, 8, h - 6);
}

function mountMsImagerPanel() {
  if ($("v23MsImagerPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v23MsImagerPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mid-Side Dynamic EQ, Band-Split Stereo Imager and Goniometer");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>M/S Dynamic EQ &amp; Band-Split Imager + Goniometer (v2.3)</h2>',
    '  <span class="muted-label">3-Band Stereo Width &bull; Dynamic Side EQ &bull; Lissajous Goniometer</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px; font-size:12px;">',
    '  <canvas id="v23GonioCanvas" width="220" height="130" style="border:1px solid #1e293b;border-radius:6px;background:#050912;" role="img" aria-label="Stereo goniometer Lissajous display"></canvas>',
    '  <div style="display:flex; flex-direction:column; gap:6px; flex:1; min-width:220px;">',
    '    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">',
    '      <label>Low W <input id="v23MsLowW" type="range" min="0" max="2" step="0.05" value="0.4" /></label>',
    '      <label>Mid W <input id="v23MsMidW" type="range" min="0" max="2" step="0.05" value="1.0" /></label>',
    '      <label>High W <input id="v23MsHiW" type="range" min="0" max="2" step="0.05" value="1.25" /></label>',
    '    </div>',
    '    <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">',
    '      <button id="btnV23ScanGonio" class="primary">Scan Master Goniometer</button>',
    '      <button id="btnV23ArmMsImager">Arm M/S Imager (Track 1)</button>',
    '    </div>',
    '    <div id="v23MsStatus" class="muted-label" role="status" aria-live="polite">Ready.</div>',
    '  </div>',
    '</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (m) => { const el = $("v23MsStatus"); if (el) el.textContent = m; };

  async function scanGoniometer() {
    const buf = await engine.renderOffline();
    const L = buf.getChannelData(0);
    const R = buf.numberOfChannels >= 2 ? buf.getChannelData(1) : L;
    const g = computeGoniometerPoints(L, R, 512);
    drawGoniometer($("v23GonioCanvas"), g);
    setStatus(`Goniometer: correlation r=${g.correlation}, side energy ${Math.round(g.widthRatio * 100)}%.`);
    return g;
  }

  function armImager(track = null) {
    const tr = track || engine.tracks?.[0];
    if (!tr) return { ok: false };
    let slot = (tr.inserts || []).find((i) => i.type === "msdynimager");
    if (!slot) slot = tr.addInsert("msdynimager");
    slot?.processor?.setParams?.({
      lowWidth: Number($("v23MsLowW")?.value ?? 0.4),
      midWidth: Number($("v23MsMidW")?.value ?? 1.0),
      highWidth: Number($("v23MsHiW")?.value ?? 1.25),
      bypass: false,
    });
    setStatus(`Armed M/S Dynamic Imager on "${tr.name}".`);
    return { ok: true, slotId: slot?.id || null };
  }

  $("btnV23ScanGonio")?.addEventListener("click", () => { scanGoniometer().catch((e) => setStatus("Error: " + e.message)); });
  $("btnV23ArmMsImager")?.addEventListener("click", () => armImager());

  const apiObj = { scanGoniometer, armImager };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.msImager = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountMsImagerPanel, 0);
