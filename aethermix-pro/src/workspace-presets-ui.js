/**
 * AetherMix Pro v2.3 Milestone 5 (V23-5) — Keyboard Studio Navigation
 * & Collapsible Rack Workspace Presets Toolbar UI.
 */

import { WORKSPACE_PRESETS, WorkspacePresetManager, resolveHotkeyPreset } from "./workspace-presets.js";

const $ = (id) => document.getElementById(id);

const MANAGED_PANEL_IDS = [
  "sidechainRouterPanel", "albumSequencerPanel", "clipEditPanel", "projectArchivePanel", "qcReportPanel",
  "barkCmaPanel", "v21ResonanceNotchPanel", "v21BarkRefBlindPanel",
  "v22HeadroomPanel", "v22PhaseSubPanel", "v22TemplatesPanel", "v22DeliveryPanel", "v22ReadinessPanel",
  "v23MsImagerPanel", "v23LowLatencyPanel", "v23BatchMasterPanel", "v23AbcPanel",
];

function mountWorkspaceToolbar() {
  if ($("v23WorkspaceBar")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const mgr = new WorkspacePresetManager("all");
  const bar = document.createElement("nav");
  bar.id = "v23WorkspaceBar";
  bar.className = "panel";
  bar.setAttribute("role", "navigation");
  bar.setAttribute("aria-label", "Studio Workspace Presets and Keyboard Rack Navigation");
  bar.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;";
  bar.innerHTML = [
    '<strong style="font-size:12px;color:#38bdf8;">Workspace:</strong>',
    '<button id="btnWsAll" class="primary" data-ws="all" aria-pressed="true">All (Alt+0)</button>',
    '<button id="btnWsMix" data-ws="mix" aria-pressed="false">Mix (Alt+1)</button>',
    '<button id="btnWsMaster" data-ws="master" aria-pressed="false">Master (Alt+2)</button>',
    '<button id="btnWsQc" data-ws="qc" aria-pressed="false">QC &amp; Delivery (Alt+3)</button>',
    '<span id="v23WsStatus" class="muted-label" role="status" aria-live="polite" style="margin-left:auto;font-size:11.5px;">All panels expanded. Use Alt+0..3 or Alt+[/] to navigate racks.</span>',
  ].join("\n");
  mainCol.insertBefore(bar, mainCol.firstChild);

  let focusIdx = 0;

  function applyVisibility() {
    let shown = 0, collapsed = 0;
    for (const id of MANAGED_PANEL_IDS) {
      const el = $(id);
      if (!el) continue;
      const open = mgr.isPanelExpanded(id);
      el.style.display = open ? "" : "none";
      el.setAttribute("data-ws-expanded", String(open));
      if (open) shown++; else collapsed++;
    }
    for (const btn of bar.querySelectorAll("button[data-ws]")) {
      const active = btn.getAttribute("data-ws") === mgr.activePreset;
      btn.classList.toggle("primary", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    const st = $("v23WsStatus");
    if (st) st.textContent = `Workspace: ${WORKSPACE_PRESETS[mgr.activePreset].label} (${shown} open, ${collapsed} collapsed).`;
    return { preset: mgr.activePreset, shown, collapsed };
  }

  function setPreset(id) {
    mgr.setPreset(id);
    return applyVisibility();
  }

  function cycleRackFocus(dir = 1) {
    const visible = MANAGED_PANEL_IDS.map((id) => $(id)).filter((el) => el && el.style.display !== "none");
    if (!visible.length) return null;
    focusIdx = (focusIdx + dir + visible.length) % visible.length;
    const target = visible[focusIdx];
    target.setAttribute("tabindex", "-1");
    target.focus?.();
    return target.id;
  }

  for (const btn of bar.querySelectorAll("button[data-ws]")) {
    btn.addEventListener("click", () => setPreset(btn.getAttribute("data-ws")));
  }

  window.addEventListener("keydown", (ev) => {
    const preset = resolveHotkeyPreset(ev);
    if (preset) { ev.preventDefault(); setPreset(preset); return; }
    if (ev.altKey && ev.key === "]") { ev.preventDefault(); cycleRackFocus(1); }
    else if (ev.altKey && ev.key === "[") { ev.preventDefault(); cycleRackFocus(-1); }
  });

  const apiObj = { manager: mgr, setPreset, applyVisibility, cycleRackFocus };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.workspace = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountWorkspaceToolbar, 0);
