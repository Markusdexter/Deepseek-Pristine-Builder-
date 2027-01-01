/**
 * AetherMix Pro v1.7 Milestone 4 (V17-4) —
 * Dark Studio UI for Multi-Track Stem Batch ZIP Export & Loudness-Matched A/B Reference Auditioning.
 */

import { engine } from "./ui.js";
import { LoudnessMatchedABController, exportStemBatchZip } from "./stem-batch-export.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".sr-panel .sr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 12px; }",
  ".sr-box { background: #0c111a; border: 1px solid #1e283a; border-radius: 7px; padding: 10px 12px; }",
  ".sr-box h3 { margin: 0 0 8px; font-size: 12.5px; color: #00d2ff; }",
  ".sr-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 11.5px; color: #c7d5e8; }",
  ".sr-box select, .sr-box input[type=number] { background: #090d14; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; padding: 3px 6px; font-size: 11.5px; }",
  ".sr-pill { background: #131c2b; border: 1px solid #2a3952; border-radius: 4px; padding: 3px 8px; font-size: 11px; color: #9fdfff; font-variant-numeric: tabular-nums; }",
  ".sr-btn-active { background: #16334a !important; border-color: #00d2ff !important; color: #ffffff !important; }"
].join("\n");

let abCtrl = null;

function injectStyles() {
  if ($("srStyles")) return;
  const s = document.createElement("style");
  s.id = "srStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function updateAbUi() {
  if (!abCtrl) return;
  $("btnSrModeMix")?.classList.toggle("sr-btn-active", abCtrl.mode === "mix");
  $("btnSrModeRef")?.classList.toggle("sr-btn-active", abCtrl.mode === "ref");
  const rd = $("srAbReadout");
  if (rd) {
    const m = Number.isFinite(abCtrl.mixLufs) ? abCtrl.mixLufs.toFixed(1) + " LUFS" : "--";
    const r = Number.isFinite(abCtrl.refLufs) ? abCtrl.refLufs.toFixed(1) + " LUFS" : "--";
    const g = (abCtrl.matchGainDb >= 0 ? "+" : "") + abCtrl.matchGainDb.toFixed(1) + " dB";
    rd.textContent = "Mode: " + abCtrl.mode.toUpperCase() + " | Mix: " + m + " | Ref: " + r + " | Match: " + g;
  }
  const ref = window.AetherMix && window.AetherMix.reference;
  if (ref && ref.gainNode) {
    ref.gainNode.gain.value = abCtrl.getRefGainLinear();
  }
}

function buildPanel() {
  if ($("stemRefPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "stemRefPanel";
  sec.className = "panel sr-panel";
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Stem Batch ZIP Export &amp; Loudness-Matched A/B Reference <span class="muted-label">(v1.7)</span></h2>' +
    '<span class="muted-label">One-click multi-track WAV ZIP + ITU-R BS.1770 LUFS-matched A/B auditioning</span>' +
    "</div>" +
    '<div class="sr-grid">' +
    '<div class="sr-box">' +
    "<h3>Multi-Track Stem Batch Export (ZIP)</h3>" +
    '<div class="sr-row">' +
    '<label>Bit Depth <select id="srBitDepth"><option value="16">16-bit</option><option value="24" selected>24-bit</option><option value="32">32-bit Float</option></select></label>' +
    '<label class="inline-check"><input type="checkbox" id="srEmbedBwf" checked> BWF/iXML</label>' +
    '<label class="inline-check"><input type="checkbox" id="srNormOn"> Normalize LUFS</label>' +
    '<input type="number" id="srNormLufs" value="-14" min="-30" max="-6" step="0.5" style="width:56px">' +
    "</div>" +
    '<div class="sr-row">' +
    '<button id="btnSrExportZip" class="primary">Render &amp; Download Stems ZIP</button>' +
    '<span class="sr-pill" id="srZipStatus">Ready</span>' +
    "</div>" +
    "</div>" +
    '<div class="sr-box">' +
    "<h3>Loudness-Matched A/B Reference Auditioning</h3>" +
    '<div class="sr-row">' +
    '<button id="btnSrAnalyzeRef">Measure Mix vs Ref LUFS</button>' +
    '<label class="inline-check"><input type="checkbox" id="srMatchOn" checked> Match Loudness</label>' +
    '<button id="btnSrModeMix" class="sr-btn-active">Mix</button>' +
    '<button id="btnSrModeRef">Ref</button>' +
    "</div>" +
    '<div class="sr-row"><span class="sr-pill" id="srAbReadout">Mode: MIX | Mix: -- | Ref: -- | Match: +0.0 dB</span></div>' +
    "</div>" +
    "</div>";

  mainCol.appendChild(sec);

  $("btnSrExportZip")?.addEventListener("click", async () => {
    const st = $("srZipStatus");
    if (st) st.textContent = "Rendering stems...";
    try {
      const normOn = Boolean($("srNormOn")?.checked);
      const res = await exportStemBatchZip(engine, {
        bitDepth: Number($("srBitDepth")?.value ?? 24),
        embedBwf: Boolean($("srEmbedBwf")?.checked),
        normalizeLufs: normOn ? Number($("srNormLufs")?.value ?? -14) : null,
        onProgress: (i, total, name) => {
          if (st) st.textContent = "Rendering " + (i + 1) + "/" + total + ": " + name;
        },
      });
      if (st) st.textContent = "Built ZIP: " + res.manifest.length + " stems (" + (res.zipBytes.length / 1024).toFixed(1) + " KB)";
      if (!window.__AETHERMIX_NO_DOWNLOAD) {
        const blob = new Blob([res.zipBytes], { type: "application/zip" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "aethermix-stems.zip";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
    } catch (err) {
      if (st) st.textContent = "Error: " + (err?.message || err);
    }
  });

  $("btnSrAnalyzeRef")?.addEventListener("click", async () => {
    const ref = window.AetherMix && window.AetherMix.reference;
    const mixBuf = await engine.renderOffline();
    const refBuf = (ref && ref.buffer) || mixBuf;
    abCtrl.analyze(mixBuf, refBuf);
    updateAbUi();
  });

  $("srMatchOn")?.addEventListener("change", () => {
    abCtrl.setMatchEnabled(Boolean($("srMatchOn").checked));
    updateAbUi();
  });

  $("btnSrModeMix")?.addEventListener("click", () => { abCtrl.setMode("mix"); updateAbUi(); });
  $("btnSrModeRef")?.addEventListener("click", () => { abCtrl.setMode("ref"); updateAbUi(); });
}

function boot() {
  injectStyles();
  abCtrl = new LoudnessMatchedABController();
  buildPanel();

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.stemRef = { ab: abCtrl, exportStemBatchZip };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
