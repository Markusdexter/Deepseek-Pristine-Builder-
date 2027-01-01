/**
 * AetherMix Pro v2.1 (V21-1) — Interactive 24-Band Bark Masking Analyzer,
 * CMA-ES Mastering Panel & Portable .fmx Snapshot Export/Import UI.
 */

import { engine } from "../ui.js";
import { computeBarkSpectrum, computeBarkMaskingReport } from "./bark-psychoacoustics.js";
import { optimizeMasterChainCmaEs } from "./cmaes-master.js";
import { serializeFmxSnapshot, parseFmxSnapshot, FMX_MAX_BYTES } from "../fmx-snapshot.js";
import { getClosedLoopLive } from "../closed-loop-live.js";
import {
  clampBarkBandIndex,
  formatBarkBandSummary,
  buildFmxFromSessionState,
  restoreFmxIntoState,
} from "./bark-cmaes-ui-core.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".v21-bark-panel .v21-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 12px; }",
  ".v21-box { background: #0a0f18; border: 1px solid #1e2a3d; border-radius: 8px; padding: 11px 13px; }",
  ".v21-box h3 { margin: 0 0 8px; font-size: 12.5px; color: #38bdf8; letter-spacing: 0.02em; }",
  ".v21-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 11.5px; color: #cbd5e1; }",
  ".v21-box select, .v21-box input[type=text], .v21-box input[type=number] { background: #070b12; color: #e2e8f0; border: 1px solid #2b3950; border-radius: 4px; padding: 3px 7px; font-size: 11.5px; }",
  ".v21-canvas { width: 100%; height: 156px; display: block; background: #060910; border: 1px solid #1c283b; border-radius: 6px; cursor: crosshair; outline: none; }",
  ".v21-canvas:focus { border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56,189,248,0.28); }",
  ".v21-readout { font-family: ui-monospace, monospace; font-size: 11px; color: #94a3b8; margin-top: 6px; min-height: 16px; }",
  ".v21-kpis { display: grid; grid-template-columns: repeat(4, minmax(64px, 1fr)); gap: 6px; margin-top: 6px; }",
  ".v21-kpi { background: #0d1422; border: 1px solid #1e293b; border-radius: 5px; padding: 5px 7px; }",
  ".v21-kpi .k { font-size: 10px; color: #64748b; text-transform: uppercase; }",
  ".v21-kpi .v { font-family: ui-monospace, monospace; font-size: 12px; color: #e2e8f0; font-weight: 600; }",
  ".v21-status { font-size: 11.5px; color: #7dd3fc; margin-top: 6px; min-height: 16px; }",
].join("\n");

function injectCss() {
  if (document.getElementById("v21BarkCmaCss")) return;
  const st = document.createElement("style");
  st.id = "v21BarkCmaCss";
  st.textContent = CSS;
  document.head.appendChild(st);
}

function drawBarkCanvas(canvas, spectrum, selectedIdx, maskedBands = []) {
  if (!canvas || !spectrum) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Dark studio grid
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(148,163,184,0.12)";
  ctx.lineWidth = 1;
  for (let i = 1; i <= 4; i++) {
    const y = (h * i) / 5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const energies = spectrum.bandEnergiesDb || [];
  const masks = spectrum.maskingThresholdsDb || [];
  const maskedSet = new Set((maskedBands || []).map((m) => (m.band || 1) - 1));
  const padX = 8, usableW = w - padX * 2;
  const barW = usableW / 24;
  const mapY = (db) => {
    const clamped = Math.max(-96, Math.min(0, Number.isFinite(db) ? db : -96));
    return h - 14 - ((clamped + 96) / 96) * (h - 24);
  };

  // 24 Bark energy bars
  for (let i = 0; i < 24; i++) {
    const x = padX + i * barW + 1.5;
    const y = mapY(energies[i]);
    const bh = Math.max(2, h - 14 - y);
    const isSel = i === selectedIdx;
    const isMasked = maskedSet.has(i);
    ctx.fillStyle = isSel ? "#38bdf8" : (isMasked ? "#f59e0b" : "rgba(56,189,248,0.48)");
    ctx.fillRect(x, y, Math.max(3, barW - 3), bh);
    if (isSel) {
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x - 0.5, y - 0.5, Math.max(3, barW - 3) + 1, bh + 1);
    }
  }

  // Schroeder spreading masking threshold curve
  ctx.beginPath();
  ctx.strokeStyle = "#f43f5e";
  ctx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    const cx = padX + i * barW + barW * 0.5;
    const cy = mapY(masks[i]);
    if (i === 0) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  }
  ctx.stroke();

  // Footer band labels
  ctx.fillStyle = "#64748b";
  ctx.font = "9px ui-monospace, monospace";
  for (const b of [0, 5, 11, 17, 23]) {
    ctx.fillText("B" + (b + 1), padX + b * barW + 2, h - 3);
  }
}

function mountPanel() {
  if ($("barkCmaPanel")) return;
  injectCss();
  const host = document.querySelector(".main-col");
  if (!host) return;

  const sec = document.createElement("section");
  sec.className = "panel v21-bark-panel";
  sec.id = "barkCmaPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Bark Psychoacoustic Analyzer, CMA-ES Mastering & .fmx Snapshots");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Bark Psychoacoustics, CMA-ES Mastering &amp; .fmx Snapshots (v2.1)</h2>',
    '  <span class="muted-label">24-Band Schroeder Masking &bull; Evolutionary Optimizer &bull; &lt;15 KB .fmx</span>',
    '</div>',
    '<div class="v21-grid">',
    '  <div class="v21-box">',
    '    <h3>24-Band Bark Masking Analyzer</h3>',
    '    <div class="v21-row">',
    '      <button id="btnBarkAnalyze" class="primary">Analyze Master</button>',
    '      <button id="btnBarkMaskCompare" title="Compare Track 1 vs Track 2 masking">Compare Track 1 vs 2</button>',
    '      <span id="barkMudReadout" class="muted-label">Mud: -- | Centroid: --</span>',
    '    </div>',
    '    <canvas id="barkCanvas" class="v21-canvas" width="520" height="156" tabindex="0" role="img" aria-label="24-band Bark psychoacoustic spectrum and Schroeder masking curve. Use Left and Right arrow keys to inspect bands."></canvas>',
    '    <div id="barkBandReadout" class="v21-readout">Focus canvas and press Left/Right arrows to inspect bands 1–24.</div>',
    '  </div>',
    '  <div class="v21-box">',
    '    <h3>CMA-ES Mastering &amp; .fmx Snapshot</h3>',
    '    <div class="v21-row">',
    '      <label>Target <select id="cmaTargetLufs"><option value="-14">Spotify (-14 LUFS)</option><option value="-16">Apple (-16 LUFS)</option><option value="-8.5">Club (-8.5 LUFS)</option><option value="-23">EBU R128 (-23 LUFS)</option></select></label>',
    '      <label>Gens <input id="cmaGens" type="number" min="4" max="24" value="8" style="width:52px" /></label>',
    '      <button id="btnCmaRun" class="primary">Run CMA-ES</button>',
    '      <button id="btnCmaApply" disabled>Apply Chain</button>',
    '    </div>',
    '    <div class="v21-kpis">',
    '      <div class="v21-kpi"><div class="k">Loss</div><div class="v" id="cmaKpiLoss">--</div></div>',
    '      <div class="v21-kpi"><div class="k">LUFS</div><div class="v" id="cmaKpiLufs">--</div></div>',
    '      <div class="v21-kpi"><div class="k">True Peak</div><div class="v" id="cmaKpiTp">--</div></div>',
    '      <div class="v21-kpi"><div class="k">Crest</div><div class="v" id="cmaKpiCrest">--</div></div>',
    '    </div>',
    '    <div class="v21-row" style="margin-top:9px">',
    '      <input id="fmxSnapName" type="text" value="AetherMix v2.1 Master" aria-label="FMX snapshot name" style="flex:1; min-width:120px" />',
    '      <button id="btnFmxExport">Export .fmx</button>',
    '      <button id="btnFmxImport">Import .fmx</button>',
    '      <input id="fmxFileInput" type="file" accept=".fmx,application/json" hidden />',
    '    </div>',
    '    <div id="v21BarkCmaStatus" class="v21-status" role="status" aria-live="polite">Ready.</div>',
    '  </div>',
    '</div>',
  ].join("\n");
  host.appendChild(sec);

  const state = {
    spectrum: null,
    maskedBands: [],
    selectedBand: 8,
    lastCma: null,
    lastFmxJson: "",
  };

  const setStatus = (msg) => { const el = $("v21BarkCmaStatus"); if (el) el.textContent = msg; };

  function updateBandReadout() {
    const el = $("barkBandReadout");
    if (!el || !state.spectrum) return;
    const sum = formatBarkBandSummary(state.spectrum, state.selectedBand);
    el.textContent = sum.text;
    drawBarkCanvas($("barkCanvas"), state.spectrum, state.selectedBand, state.maskedBands);
  }

  async function runBarkMasterAnalysis() {
    setStatus("Rendering master for 24-band Bark analysis...");
    const buf = await engine.renderOffline();
    const ch0 = buf.getChannelData(0);
    state.spectrum = computeBarkSpectrum(ch0, buf.sampleRate);
    state.maskedBands = [];
    const mud = $("barkMudReadout");
    if (mud) {
      mud.textContent = `Mud: ${state.spectrum.mudIndexDb.toFixed(1)} dB | Centroid: ${state.spectrum.spectralCentroidBark.toFixed(1)} Bark`;
    }
    updateBandReadout();
    setStatus("Bark analysis complete (24 critical bands).");
    return state.spectrum;
  }

  async function runBarkTrackCompare() {
    if (engine.tracks.length < 2 || !engine.tracks[0].buffer || !engine.tracks[1].buffer) {
      setStatus("Need at least 2 tracks with audio buffers to compare masking.");
      return null;
    }
    const b0 = engine.tracks[0].buffer, b1 = engine.tracks[1].buffer;
    const rep = computeBarkMaskingReport(b0.getChannelData(0), b1.getChannelData(0), b0.sampleRate);
    state.spectrum = rep.targetSpectrum;
    state.maskedBands = rep.maskedBands || [];
    updateBandReadout();
    setStatus(`Masking compare: ${state.maskedBands.length} masked band(s), total excess ${rep.totalMaskingDb} dB.`);
    return rep;
  }

  async function runCmaOptimize() {
    const targetLufs = Number($("cmaTargetLufs")?.value || -14);
    const maxGenerations = Math.max(4, Math.min(24, Number($("cmaGens")?.value || 8)));
    setStatus(`Running CMA-ES (${maxGenerations} gens, target ${targetLufs} LUFS)...`);
    const buf = await engine.renderOffline();
    const res = optimizeMasterChainCmaEs(buf, { targetLufs, maxGenerations, seed: 42 });
    state.lastCma = res;
    if ($("cmaKpiLoss")) $("cmaKpiLoss").textContent = Number(res.bestLoss).toFixed(2);
    const lufs = res.bestMetrics?.lufs ?? res.bestMetrics?.integratedLufs ?? 0;
    const tp = res.bestMetrics?.truePeakDb ?? res.bestMetrics?.truePeak ?? 0;
    const crest = res.bestMetrics?.crestDb ?? 0;
    if ($("cmaKpiLufs")) $("cmaKpiLufs").textContent = Number(lufs).toFixed(1) + " LUFS";
    if ($("cmaKpiTp")) $("cmaKpiTp").textContent = Number(tp).toFixed(1) + " dBTP";
    if ($("cmaKpiCrest")) $("cmaKpiCrest").textContent = Number(crest).toFixed(1) + " dB";
    if ($("btnCmaApply")) $("btnCmaApply").disabled = false;
    setStatus(`CMA-ES converged: loss ${Number(res.initialLoss).toFixed(2)} -> ${Number(res.bestLoss).toFixed(2)}.`);
    return res;
  }

  function applyCmaChain() {
    if (!state.lastCma?.bestParams) return false;
    const live = getClosedLoopLive(engine);
    if (live && typeof live.applyChain === "function") {
      live.applyChain(state.lastCma.bestParams);
    }
    if ($("btnCmaApply")) $("btnCmaApply").disabled = true;
    setStatus("Applied CMA-ES mastering chain to live master bus.");
    return true;
  }

  function exportFmx({ download = true } = {}) {
    const snap = buildFmxFromSessionState({
      name: $("fmxSnapName")?.value || "AetherMix v2.1 Master",
      sampleRate: engine.ctx?.sampleRate || 48000,
      targetLufs: Number($("cmaTargetLufs")?.value || -14),
      tracks: engine.tracks || [],
      cmaResult: state.lastCma,
    });
    const json = serializeFmxSnapshot(snap);
    state.lastFmxJson = json;
    const bytes = new TextEncoder().encode(json).length;
    if (download && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (snap.name || "snapshot").replace(/[^a-z0-9_-]+/gi, "_") + ".fmx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setStatus(`Exported .fmx snapshot (${bytes} B / ${FMX_MAX_BYTES} B limit, CRC-32 verified).`);
    return { json, bytes };
  }

  function importFmxText(text) {
    const parsed = parseFmxSnapshot(text);
    const restored = restoreFmxIntoState(parsed, engine.tracks || []);
    if ($("fmxSnapName")) $("fmxSnapName").value = restored.name;
    if ($("cmaTargetLufs")) $("cmaTargetLufs").value = String(restored.targetLufs);
    if (restored.bestParams) {
      state.lastCma = { ...(state.lastCma || {}), bestParams: restored.bestParams, bestLoss: restored.bestLoss };
      if ($("btnCmaApply")) $("btnCmaApply").disabled = false;
    }
    setStatus(`Imported .fmx "${restored.name}" (${restored.appliedStems} stem delta(s) applied).`);
    return restored;
  }

  // Event wiring + full keyboard accessibility on Bark canvas
  $("btnBarkAnalyze")?.addEventListener("click", () => { runBarkMasterAnalysis().catch((e) => setStatus("Error: " + e.message)); });
  $("btnBarkMaskCompare")?.addEventListener("click", () => { runBarkTrackCompare().catch((e) => setStatus("Error: " + e.message)); });
  $("btnCmaRun")?.addEventListener("click", () => { runCmaOptimize().catch((e) => setStatus("Error: " + e.message)); });
  $("btnCmaApply")?.addEventListener("click", applyCmaChain);
  $("btnFmxExport")?.addEventListener("click", () => { try { exportFmx({ download: true }); } catch (e) { setStatus("Export error: " + e.message); } });
  $("btnFmxImport")?.addEventListener("click", () => $("fmxFileInput")?.click());
  $("fmxFileInput")?.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try { importFmxText(await file.text()); } catch (e) { setStatus("Import error: " + e.message); }
    ev.target.value = "";
  });

  const canvas = $("barkCanvas");
  canvas?.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowRight") { ev.preventDefault(); state.selectedBand = clampBarkBandIndex(state.selectedBand + 1); updateBandReadout(); }
    else if (ev.key === "ArrowLeft") { ev.preventDefault(); state.selectedBand = clampBarkBandIndex(state.selectedBand - 1); updateBandReadout(); }
    else if (ev.key === "Home") { ev.preventDefault(); state.selectedBand = 0; updateBandReadout(); }
    else if (ev.key === "End") { ev.preventDefault(); state.selectedBand = 23; updateBandReadout(); }
  });
  canvas?.addEventListener("click", (ev) => {
    const rect = canvas.getBoundingClientRect();
    const rel = Math.max(0, Math.min(0.999, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    state.selectedBand = clampBarkBandIndex(Math.floor(rel * 24));
    updateBandReadout();
  });

  const apiObj = {
    state,
    runBarkMasterAnalysis,
    runBarkTrackCompare,
    runCmaOptimize,
    applyCmaChain,
    exportFmx,
    importFmxText,
  };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.barkCma = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => setTimeout(mountPanel, 0));
} else {
  setTimeout(mountPanel, 0);
}
