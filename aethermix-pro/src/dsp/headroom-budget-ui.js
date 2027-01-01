/**
 * AetherMix Pro v2.2 Milestone 1 (V22-1) — Stem-to-Master Headroom Budget Visualizer
 * & True-Peak Stem Bus Limiter UI.
 */

import { engine } from "../ui.js";
import { computeHeadroomBudget } from "./stem-bus-limiter-v22.js";

const $ = (id) => document.getElementById(id);

function drawBudgetCanvas(canvas, budget) {
  if (!canvas || !budget) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#060a12";
  ctx.fillRect(0, 0, w, h);

  const colors = ["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#f472b6", "#fb7185"];
  const barY = 18, barH = 26, padX = 10, usableW = w - padX * 2;
  let x = padX;
  for (let i = 0; i < budget.stems.length; i++) {
    const s = budget.stems[i];
    const segW = Math.max(4, (s.sharePct / 100) * usableW);
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(x, barY, Math.min(segW, padX + usableW - x), barH);
    ctx.fillStyle = "#060a12";
    ctx.font = "bold 10px ui-monospace, monospace";
    if (segW > 42) ctx.fillText(s.name.slice(0, 8) + " " + s.sharePct + "%", x + 4, barY + 16);
    x += segW;
  }

  ctx.fillStyle = budget.overBudget ? "#f43f5e" : "#34d399";
  ctx.font = "11px ui-monospace, monospace";
  ctx.fillText(
    `Combined: ${budget.combinedPeakDb} dBTP | Ceiling: ${budget.ceilingDb} dBTP | Margin: ${budget.headroomMarginDb >= 0 ? "+" : ""}${budget.headroomMarginDb} dB`,
    padX,
    h - 10
  );
}

function mountHeadroomPanel() {
  if ($("v22HeadroomPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v22HeadroomPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Stem-to-Master Headroom Budget and True-Peak Stem Bus Limiter");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Stem-to-Master Headroom Budget &amp; Bus Limiter (v2.2)</h2>',
    '  <span class="muted-label">4x True-Peak Stem Share &bull; Auto-Trim &bull; `stembuslim` AudioWorklet</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:8px; font-size:12px;">',
    '  <label>Ceiling <input id="v22BudgetCeil" type="number" step="0.1" min="-6" max="-0.1" value="-1.0" style="width:60px" /> dBTP</label>',
    '  <button id="btnV22ScanBudget" class="primary">Analyze Headroom Budget</button>',
    '  <button id="btnV22ApplyTrim">Auto-Trim Over-Budget Stems</button>',
    '  <button id="btnV22ArmBusLim">Arm Stem Bus Limiter (Track 1)</button>',
    '</div>',
    '<canvas id="v22BudgetCanvas" width="560" height="66" style="width:100%;height:66px;border:1px solid #1e293b;border-radius:6px;display:block;" role="img" aria-label="Stem headroom budget bar chart"></canvas>',
    '<div id="v22BudgetStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Ready.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (msg) => { const el = $("v22BudgetStatus"); if (el) el.textContent = msg; };
  let lastBudget = null;

  function analyzeBudget() {
    const ceil = Number($("v22BudgetCeil")?.value ?? -1.0);
    lastBudget = computeHeadroomBudget(engine.tracks || [], ceil);
    drawBudgetCanvas($("v22BudgetCanvas"), lastBudget);
    setStatus(
      lastBudget.overBudget
        ? `Over budget by ${Math.abs(lastBudget.headroomMarginDb).toFixed(1)} dB (${lastBudget.stems.length} stems). Recommended trim: ${lastBudget.recommendedGlobalTrimDb} dB.`
        : `Headroom OK: +${lastBudget.headroomMarginDb.toFixed(1)} dB margin across ${lastBudget.stems.length} stem(s).`
    );
    return lastBudget;
  }

  function applyAutoTrim() {
    const b = analyzeBudget();
    if (!b.overBudget) { setStatus("No trim needed — stems are within ceiling."); return { trimmed: 0 }; }
    const mult = Math.pow(10, b.recommendedGlobalTrimDb / 20);
    let trimmed = 0;
    for (const t of engine.tracks || []) {
      if (t.muted) continue;
      const nextVol = Math.max(0.01, (t.volume ?? 1) * mult);
      if (typeof t.setVolume === "function") t.setVolume(nextVol);
      else t.volume = nextVol;
      trimmed++;
    }
    analyzeBudget();
    setStatus(`Applied ${b.recommendedGlobalTrimDb} dB headroom trim across ${trimmed} stem(s).`);
    return { trimmed, trimDb: b.recommendedGlobalTrimDb };
  }

  function armBusLimiter(track = null) {
    const tr = track || engine.tracks?.[0];
    if (!tr) return { ok: false };
    let slot = (tr.inserts || []).find((i) => i.type === "stembuslim");
    if (!slot) slot = tr.addInsert("stembuslim");
    const ceil = Number($("v22BudgetCeil")?.value ?? -1.0);
    slot?.processor?.setParams?.({ ceilingDb: ceil, driveDb: 0, releaseMs: 80, bypass: false });
    setStatus(`Armed True-Peak Stem Bus Limiter on "${tr.name}" (ceiling ${ceil} dBTP).`);
    return { ok: true, slotId: slot?.id || null };
  }

  $("btnV22ScanBudget")?.addEventListener("click", analyzeBudget);
  $("btnV22ApplyTrim")?.addEventListener("click", applyAutoTrim);
  $("btnV22ArmBusLim")?.addEventListener("click", () => armBusLimiter());

  const apiObj = { analyzeBudget, applyAutoTrim, armBusLimiter };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.headroomBudget = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountHeadroomPanel, 0);
