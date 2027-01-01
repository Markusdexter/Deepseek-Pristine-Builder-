/**
 * AetherMix Pro v2.3 Milestone 4 (V23-4) — Loudness-Normalized 3-Way A/B/C
 * Master Chain Comparator & Bark Spectral Diff UI.
 */

import { engine } from "../ui.js";
import { getClosedLoopLive } from "../closed-loop-live.js";
import { AbcMasterComparator } from "./abc-comparator.js";

const $ = (id) => document.getElementById(id);

function drawDiffCanvas(canvas, diff) {
  if (!canvas || !diff) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height, midY = h * 0.5;
  ctx.fillStyle = "#060a12";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(148,163,184,0.28)";
  ctx.beginPath(); ctx.moveTo(0, midY); ctx.lineTo(w, midY); ctx.stroke();

  const padX = 8, barW = (w - padX * 2) / 24;
  for (let i = 0; i < 24; i++) {
    const d = Math.max(-12, Math.min(12, diff.deltaDb[i]));
    const bh = (Math.abs(d) / 12) * (midY - 8);
    ctx.fillStyle = d >= 0 ? "#38bdf8" : "#f472b6";
    ctx.fillRect(padX + i * barW + 1.5, d >= 0 ? midY - bh : midY, Math.max(3, barW - 3), Math.max(1, bh));
  }
}

function mountAbcPanel() {
  if ($("v23AbcPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const cmp = new AbcMasterComparator();
  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v23AbcPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "3-Way A B C Master Chain Comparator with Bark Spectral Diff");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>3-Way A/B/C Master Comparator &amp; Bark Diff (v2.3)</h2>',
    '  <span class="muted-label">Loudness-Normalized A/B/C &bull; 24-Band Bark Spectral Difference</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-bottom:8px; font-size:12px;">',
    '  <button id="btnV23SaveA">Save A</button><button id="btnV23SaveB">Save B</button><button id="btnV23SaveC">Save C</button>',
    '  <span class="muted-label">|</span>',
    '  <button id="btnV23SelA" class="primary">Monitor A</button><button id="btnV23SelB">Monitor B</button><button id="btnV23SelC">Monitor C</button>',
    '</div>',
    '<canvas id="v23AbcDiffCanvas" width="520" height="72" style="width:100%;height:72px;border:1px solid #1e293b;border-radius:6px;display:block;" role="img" aria-label="24-band Bark spectral difference between A/B/C slots"></canvas>',
    '<div id="v23AbcStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Capture slots A, B, or C to compare loudness-normalized master chains.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (m) => { const el = $("v23AbcStatus"); if (el) el.textContent = m; };

  async function saveSlot(slot) {
    const buf = await engine.renderOffline();
    const live = getClosedLoopLive(engine);
    const chain = live?.getChain?.() || {};
    const e = cmp.captureSlot(slot, { label: "Master " + slot, chain, buffer: buf });
    const diff = slot !== "A" && cmp.slots.A ? cmp.computeBarkDiff("A", slot) : null;
    if (diff) drawDiffCanvas($("v23AbcDiffCanvas"), diff);
    setStatus(`Captured Slot ${slot}: ${e.integratedLufs} LUFS, ${e.truePeakDbTp} dBTP${diff ? " | RMS Bark diff vs A: " + diff.rmsDiffDb + " dB" : ""}.`);
    return e;
  }

  function monitorSlot(slot) {
    const res = cmp.selectSlot(slot, getClosedLoopLive(engine));
    const diff = slot !== "A" && cmp.slots.A ? cmp.computeBarkDiff("A", slot) : null;
    if (diff) drawDiffCanvas($("v23AbcDiffCanvas"), diff);
    setStatus(`Monitoring Slot ${slot} (${res.integratedLufs} LUFS, auto-trim ${res.loudnessTrimDb >= 0 ? "+" : ""}${res.loudnessTrimDb} dB vs A).`);
    return res;
  }

  for (const s of ["A", "B", "C"]) {
    $("btnV23Save" + s)?.addEventListener("click", () => { saveSlot(s).catch((e) => setStatus("Error: " + e.message)); });
    $("btnV23Sel" + s)?.addEventListener("click", () => { try { monitorSlot(s); } catch (e) { setStatus(e.message); } });
  }

  const apiObj = { comparator: cmp, saveSlot, monitorSlot };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.abcComparator = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountAbcPanel, 0);
