/**
 * AetherMix Pro v2.2 Milestone 3 (V22-3) — Session Template Library & Genre Mastering Chains UI.
 */

import { engine } from "./ui.js";
import { getClosedLoopLive } from "./closed-loop-live.js";
import {
  listGenreTemplates,
  exportTemplateAsFmx,
  importTemplateFromFmx,
  applyTemplateToEngine,
} from "./session-templates.js";

const $ = (id) => document.getElementById(id);

function mountTemplatePanel() {
  if ($("v22TemplatesPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const opts = listGenreTemplates().map((t) => `<option value="${t.id}">${t.name}</option>`).join("");
  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v22TemplatesPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Session Template Library and Genre Mastering Chains");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Genre Mastering Templates &amp; .fmx Library (v2.2)</h2>',
    '  <span class="muted-label">6 Studio Genre Chains &bull; 1-Click Apply &bull; Portable .fmx Export/Import</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px;">',
    `  <select id="v22TemplateSel" aria-label="Genre mastering template">${opts}</select>`,
    '  <button id="btnV22ApplyTpl" class="primary">Apply Genre Chain</button>',
    '  <button id="btnV22ExportTplFmx">Export Template .fmx</button>',
    '  <button id="btnV22ImportTplFmx">Import Custom .fmx</button>',
    '  <input id="v22TplFileInput" type="file" accept=".fmx,application/json" hidden />',
    '</div>',
    '<div id="v22TplStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Select a genre chain or import a custom .fmx template.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (msg) => { const el = $("v22TplStatus"); if (el) el.textContent = msg; };

  function applySelected(idOverride = null) {
    const id = idOverride || $("v22TemplateSel")?.value || "spotify-pop";
    const res = applyTemplateToEngine(id, engine, getClosedLoopLive(engine));
    setStatus(`Applied "${res.name}" (target ${res.targetLufs} LUFS, ceiling ${res.ceilingDb} dBTP).`);
    return res;
  }

  function exportSelected({ download = true } = {}) {
    const id = $("v22TemplateSel")?.value || "spotify-pop";
    const fmx = exportTemplateAsFmx(id);
    if (download && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const url = URL.createObjectURL(new Blob([fmx], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = id + ".fmx"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setStatus(`Exported template "${id}" as .fmx (${fmx.length} bytes, CRC-32 verified).`);
    return fmx;
  }

  function importCustomFmx(text) {
    const tpl = importTemplateFromFmx(text);
    const res = applyTemplateToEngine(tpl, engine, getClosedLoopLive(engine));
    setStatus(`Imported & applied custom .fmx "${res.name}" (${res.targetLufs} LUFS).`);
    return res;
  }

  $("btnV22ApplyTpl")?.addEventListener("click", () => applySelected());
  $("btnV22ExportTplFmx")?.addEventListener("click", () => exportSelected({ download: true }));
  $("btnV22ImportTplFmx")?.addEventListener("click", () => $("v22TplFileInput")?.click());
  $("v22TplFileInput")?.addEventListener("change", async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    try { importCustomFmx(await f.text()); } catch (e) { setStatus("Import error: " + e.message); }
    ev.target.value = "";
  });

  const apiObj = { applySelected, exportSelected, importCustomFmx, listGenreTemplates };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.templates = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountTemplatePanel, 0);
