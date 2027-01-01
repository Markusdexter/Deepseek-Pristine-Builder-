/**
 * AetherMix Pro v1.8 Milestone 5 (V18-5) — Portable `.aethermix` Project Archive UI.
 */

import { engine, ensureAnalyzer, syncUIFromEngine } from "./ui.js";
import { saveEngineProjectArchive, restoreEngineProjectArchive } from "./project-archive-session.js";
import { packProjectArchive, unpackProjectArchive } from "./project-archive.js";

const $ = (id) => document.getElementById(id);

function buildPanel() {
  if ($("projectArchivePanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "projectArchivePanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Portable Project Archive Export and Import");
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Portable Project Archive <span class="muted-label">(v1.8 — Single-File .aethermix)</span></h2>' +
    '<span class="muted-label">Export/import full session state, automation &amp; WAV stems in one CRC-verified archive</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label>Project Name <input type="text" id="paProjectName" value="My AetherMix Project" style="background:#0c1017;color:#dbe4f0;border:1px solid #2b3445;border-radius:4px;padding:3px 6px;width:170px"></label>' +
    '<label>Stems <select id="paAudioFormat" aria-label="Archive stem audio format"><option value="wav">32-bit WAV</option><option value="flac">24-bit FLAC (lossless)</option></select></label><button id="btnPaExport" class="primary">Export .aethermix</button>' +
    '<input type="file" id="paImportInput" accept=".aethermix,.zip" style="display:none">' +
    '<button id="btnPaImport">Import .aethermix</button>' +
    '<span id="paStatus" class="muted-label" role="status" aria-live="polite">Ready</span>' +
    "</div>";

  mainCol.appendChild(sec);

  const context = () => ({
    sidechainRouter: window.AetherMix?.sidechainRouter,
    clipEditing: window.AetherMix?.clipEditing?.controller,
    history: window.AetherMix?.history,
    syncUI: () => {
      syncUIFromEngine();
      const fades = window.AetherMix?.clipEditing?.controller;
      if (!fades) return;
      if ($("ceBpm")) $("ceBpm").value = String(fades.bpm);
      if ($("ceSnapOn")) $("ceSnapOn").checked = fades.snapEnabled;
      if ($("ceSubdiv")) $("ceSubdiv").value = String(fades.subdivision);
      engine._notify();
    },
  });
  let busy = false;
  const setBusy = (value) => {
    busy = value;
    if ($("btnPaExport")) $("btnPaExport").disabled = value;
    if ($("btnPaImport")) $("btnPaImport").disabled = value;
  };

  $("btnPaExport")?.addEventListener("click", async () => {
    if (busy) return;
    setBusy(true);
    try {
      const name = $("paProjectName")?.value || "AetherMix Project";
      ensureAnalyzer();
      const audioFormat = $("paAudioFormat")?.value === "flac" ? "flac" : "wav";
      const bytes = await saveEngineProjectArchive(engine, name, { ...context(), audioFormat });
      if (!window.__AETHERMIX_NO_DOWNLOAD) {
        const blob = new Blob([bytes], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name.replace(/[^a-zA-Z0-9_-]+/g, "_") + ".aethermix";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      if (window.AetherMix) window.AetherMix.lastProjectArchive = bytes;
      if ($("paStatus")) $("paStatus").textContent = "Packed .aethermix (" + (bytes.length / 1024).toFixed(1) + " KB, " + (engine.tracks?.length || 0) + " tracks).";
    } catch (err) {
      if ($("paStatus")) $("paStatus").textContent = "Export error: " + (err?.message || err);
    } finally {
      setBusy(false);
    }
  });

  $("btnPaImport")?.addEventListener("click", () => $("paImportInput")?.click());
  $("paImportInput")?.addEventListener("change", async (ev) => {
    const input = ev.target;
    const file = input.files?.[0];
    if (!file || busy) return;
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      ensureAnalyzer();
      const unpacked = await restoreEngineProjectArchive(engine, new Uint8Array(buf), context());
      if ($("paProjectName")) $("paProjectName").value = unpacked.meta.name || "AetherMix Project";
      if ($("paStatus")) $("paStatus").textContent = "Verified & loaded: " + unpacked.meta.name + " (" + unpacked.tracks.length + " tracks).";
    } catch (err) {
      if ($("paStatus")) $("paStatus").textContent = "Import error: " + (err?.message || err);
    } finally {
      input.value = "";
      setBusy(false);
    }
  });
}

function boot() {
  buildPanel();
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.projectArchive = { packProjectArchive, unpackProjectArchive };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
