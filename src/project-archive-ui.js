/**
 * AetherMix Pro v1.8 Milestone 5 (V18-5) — Portable `.aethermix` Project Archive UI.
 */

import { engine } from "./ui.js";
import { packProjectArchive, unpackProjectArchive } from "./project-archive.js";

const $ = (id) => document.getElementById(id);

function buildPanel() {
  if ($("projectArchivePanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "projectArchivePanel";
  sec.className = "panel";
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Portable Project Archive <span class="muted-label">(v1.8 — Single-File .aethermix)</span></h2>' +
    '<span class="muted-label">Export/import full session state, automation &amp; WAV stems in one CRC-verified archive</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label>Project Name <input type="text" id="paProjectName" value="My AetherMix Project" style="background:#0c1017;color:#dbe4f0;border:1px solid #2b3445;border-radius:4px;padding:3px 6px;width:170px"></label>' +
    '<button id="btnPaExport" class="primary">Export .aethermix</button>' +
    '<input type="file" id="paImportInput" accept=".aethermix,.zip" style="display:none">' +
    '<button id="btnPaImport">Import .aethermix</button>' +
    '<span id="paStatus" class="muted-label">Ready</span>' +
    "</div>";

  mainCol.appendChild(sec);

  $("btnPaExport")?.addEventListener("click", () => {
    const name = $("paProjectName")?.value || "AetherMix Project";
    const autoJson = window.AetherMixAutomation?.store ? window.AetherMixAutomation.store.toJSON() : null;
    const session = {
      masterVolumeDb: engine.masterVolumeDb ?? 0,
      masterDsp: window.AetherMix?.masterDsp?.getState ? window.AetherMix.masterDsp.getState() : null,
      automation: autoJson,
    };
    const bytes = packProjectArchive({ name }, session, engine.tracks || [], { bitDepth: 16 });
    if ($("paStatus")) $("paStatus").textContent = "Packed .aethermix (" + (bytes.length / 1024).toFixed(1) + " KB, " + (engine.tracks?.length || 0) + " tracks).";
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
  });

  $("btnPaImport")?.addEventListener("click", () => $("paImportInput")?.click());
  $("paImportInput")?.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const unpacked = unpackProjectArchive(new Uint8Array(buf));
      if ($("paStatus")) $("paStatus").textContent = "Verified & loaded: " + unpacked.meta.name + " (" + unpacked.tracks.length + " tracks).";
    } catch (err) {
      if ($("paStatus")) $("paStatus").textContent = "Import error: " + (err?.message || err);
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
