/**
 * AetherMix Pro v1.6 — Studio UX Polish & Delivery/Hierarchy Audit UI
 *   - Master A/B Snapshot Compare with live parameter diff readout
 *   - Timeline Markers (M key) & Zoom (1x..16x, +/-/Fit)
 *   - Keyboard-Shortcut Overlay (? key / Escape)
 *   - Delivery Spec Compliance PASS/FAIL Audit & BP-4 Signal Priority Hierarchy Audit
 */

import { engine } from "./ui.js";
import { DELIVERY_PROFILES, auditDeliveryCompliance, auditSignalHierarchy, renderDeliveryMetrics } from "./analysis/delivery-audit.js";
import { MasterABManager, TimelineMarkerZoomManager } from "./v16-studio-ux-core.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".v16-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 8px 12px; background: #0e131d; border: 1px solid #222c3e; border-radius: 8px; margin-bottom: 10px; font-size: 11.5px; color: #c7d5e8; }",
  ".v16-group { display: flex; align-items: center; gap: 6px; }",
  ".v16-group-label { color: #8a9bb5; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }",
  ".v16-pill { background: #141c2b; border: 1px solid #2a374e; border-radius: 4px; padding: 2px 7px; color: #00d2ff; font-variant-numeric: tabular-nums; }",
  ".v16-btn { background: #151e2e; color: #dbe4f0; border: 1px solid #2b384f; border-radius: 4px; padding: 3px 8px; font-size: 11px; cursor: pointer; }",
  ".v16-btn:hover { border-color: #00d2ff; color: #ffffff; }",
  ".v16-btn.active { background: #16334a; border-color: #00d2ff; color: #e8f8ff; }",
  ".v16-markers { display: flex; flex-wrap: wrap; gap: 5px; width: 100%; padding-top: 4px; border-top: 1px solid #1b2333; }",
  ".v16-mk-chip { display: inline-flex; align-items: center; gap: 5px; background: #131c2b; border: 1px solid #283850; border-radius: 12px; padding: 2px 8px; font-size: 11px; color: #dbe4f0; cursor: pointer; }",
  ".v16-mk-chip b { color: #00d2ff; font-weight: 500; }",
  ".v16-mk-del { color: #f87171; font-weight: 700; margin-left: 2px; }",
  ".v16-modal-bg { position: fixed; inset: 0; background: rgba(5, 8, 14, 0.78); display: none; align-items: center; justify-content: center; z-index: 9999; }",
  ".v16-modal-bg.open { display: flex; }",
  ".v16-modal { background: #0f1522; border: 1px solid #2b3b54; border-radius: 10px; padding: 18px 22px; width: min(520px, 92vw); color: #dbe4f0; box-shadow: 0 18px 48px rgba(0,0,0,0.65); }",
  ".v16-modal h3 { margin: 0 0 10px; font-size: 14px; color: #00d2ff; display: flex; justify-content: space-between; align-items: center; }",
  ".v16-sc-table { width: 100%; border-collapse: collapse; font-size: 12px; }",
  ".v16-sc-table td { padding: 5px 6px; border-bottom: 1px solid #1b2434; }",
  ".v16-sc-kbd { display: inline-block; background: #182235; border: 1px solid #334663; border-radius: 4px; padding: 1px 6px; font-family: monospace; font-size: 11px; color: #7ee3ff; }",
  ".da-panel .da-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }",
  ".da-panel select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; padding: 4px 8px; font-size: 11.5px; }",
  ".da-panel table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-top: 6px; }",
  ".da-panel th, .da-panel td { padding: 5px 6px; border-bottom: 1px solid #1c2433; text-align: left; }",
  ".da-panel th { color: #8c9db5; font-weight: 500; }",
  ".da-pass { color: #4ade80; font-weight: 600; }",
  ".da-fail { color: #f87171; font-weight: 600; }",
  ".da-hierarchy { margin-top: 10px; padding-top: 8px; border-top: 1px solid #1e2736; font-size: 11.5px; color: #b7c6db; }"
].join("\n");

let abMgr = null;
let timelineMgr = null;

function injectStyles() {
  if ($("v16UxStyles")) return;
  const s = document.createElement("style");
  s.id = "v16UxStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function captureMasterState() {
  const m = engine.master || {};
  const rack = window.AetherMix && window.AetherMix.masterDsp;
  const dspSnap = rack && typeof rack.getState === "function" ? rack.getState() : {};
  return {
    masterGain: m.gain ?? 1,
    eqLow: m.eq?.low ?? 0,
    eqMid: m.eq?.mid ?? 0,
    eqHigh: m.eq?.high ?? 0,
    compThreshold: m.comp?.threshold ?? -18,
    compRatio: m.comp?.ratio ?? 3,
    limiterCeiling: m.limiter?.ceiling ?? -1.0,
    dsp: dspSnap,
  };
}

function applyMasterState(snap) {
  if (!snap) return;
  if (typeof engine.setMasterGain === "function" && Number.isFinite(snap.masterGain)) {
    engine.setMasterGain(snap.masterGain);
  }
  const rack = window.AetherMix && window.AetherMix.masterDsp;
  if (snap.dsp && rack && typeof rack.applyState === "function") {
    rack.applyState(snap.dsp);
  }
  if (typeof engine._notify === "function") engine._notify();
}

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(1).padStart(4, "0");
  return m + ":" + r;
}

function renderMarkers() {
  const wrap = $("v16MarkersList");
  if (!wrap || !timelineMgr) return;
  const list = timelineMgr.getMarkers();
  if (!list.length) {
    wrap.innerHTML = '<span class="muted-label">No markers yet — press M or click + Marker to drop a cue.</span>';
    return;
  }
  wrap.innerHTML = list.map((m) =>
    '<span class="v16-mk-chip" data-mk-seek="' + m.timeSec + '">' +
    '<b>' + fmtSec(m.timeSec) + '</b> ' + m.label +
    ' <span class="v16-mk-del" data-mk-del="' + m.id + '" title="Delete marker">&times;</span></span>'
  ).join("");

  wrap.querySelectorAll("[data-mk-seek]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if (ev.target.dataset.mkDel) return;
      const t = Number(el.dataset.mkSeek);
      if (typeof engine.seek === "function") engine.seek(t);
    });
  });
  wrap.querySelectorAll("[data-mk-del]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      timelineMgr.removeMarker(el.dataset.mkDel);
      renderMarkers();
    });
  });
}

function renderABStatus() {
  const pill = $("v16AbStatus");
  if (!pill || !abMgr) return;
  const hasA = Boolean(abMgr.slots.A);
  const hasB = Boolean(abMgr.slots.B);
  const diffs = abMgr.diff();
  $("btnV16SlotA")?.classList.toggle("active", abMgr.activeSlot === "A" && hasA);
  $("btnV16SlotB")?.classList.toggle("active", abMgr.activeSlot === "B" && hasB);
  pill.textContent = "Active: " + abMgr.activeSlot + " | A:" + (hasA ? "Saved" : "-") + " B:" + (hasB ? "Saved" : "-") +
    (hasA && hasB ? " (" + diffs.length + " diffs)" : "");
}

function renderZoom() {
  if (!timelineMgr) return;
  const lbl = $("v16ZoomVal");
  if (lbl) lbl.textContent = timelineMgr.zoom.toFixed(0) + "x";
  const wf = $("waveformCanvas");
  if (wf) wf.style.transform = timelineMgr.zoom > 1 ? "scaleX(" + timelineMgr.zoom + ")" : "";
  if (wf) wf.style.transformOrigin = "left center";
}

function buildStudioBar() {
  if ($("v16StudioBar")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const bar = document.createElement("div");
  bar.id = "v16StudioBar";
  bar.className = "v16-bar";
  bar.innerHTML =
    '<div class="v16-group">' +
    '<span class="v16-group-label">Master A/B</span>' +
    '<button class="v16-btn" id="btnV16SaveA">Save A</button>' +
    '<button class="v16-btn" id="btnV16SaveB">Save B</button>' +
    '<button class="v16-btn" id="btnV16SlotA">A</button>' +
    '<button class="v16-btn" id="btnV16SlotB">B</button>' +
    '<button class="v16-btn" id="btnV16ToggleAB">A/B</button>' +
    '<span class="v16-pill" id="v16AbStatus">Active: A | A:- B:-</span>' +
    "</div>" +
    '<div class="v16-group">' +
    '<span class="v16-group-label">Timeline Zoom</span>' +
    '<button class="v16-btn" id="btnV16ZoomOut">-</button>' +
    '<span class="v16-pill" id="v16ZoomVal">1x</span>' +
    '<button class="v16-btn" id="btnV16ZoomIn">+</button>' +
    '<button class="v16-btn" id="btnV16ZoomFit">Fit</button>' +
    '<button class="v16-btn" id="btnV16AddMarker">+ Marker (M)</button>' +
    "</div>" +
    '<div class="v16-group" style="margin-left:auto">' +
    '<button class="v16-btn" id="btnV16Shortcuts">Shortcuts (?)</button>' +
    "</div>" +
    '<div class="v16-markers" id="v16MarkersList"></div>';

  mainCol.insertBefore(bar, mainCol.firstChild);

  $("btnV16SaveA")?.addEventListener("click", () => { abMgr.saveSlot("A"); renderABStatus(); });
  $("btnV16SaveB")?.addEventListener("click", () => { abMgr.saveSlot("B"); renderABStatus(); });
  $("btnV16SlotA")?.addEventListener("click", () => { abMgr.recall("A"); renderABStatus(); });
  $("btnV16SlotB")?.addEventListener("click", () => { abMgr.recall("B"); renderABStatus(); });
  $("btnV16ToggleAB")?.addEventListener("click", () => { abMgr.toggle(); renderABStatus(); });

  $("btnV16ZoomIn")?.addEventListener("click", () => { timelineMgr.zoomIn(); renderZoom(); });
  $("btnV16ZoomOut")?.addEventListener("click", () => { timelineMgr.zoomOut(); renderZoom(); });
  $("btnV16ZoomFit")?.addEventListener("click", () => { timelineMgr.zoomFit(); renderZoom(); });
  $("btnV16AddMarker")?.addEventListener("click", () => {
    const dur = typeof engine.getDuration === "function" ? engine.getDuration() : 60;
    if (dur > 0) timelineMgr.setDuration(dur);
    const t = typeof engine.getCurrentTime === "function" ? engine.getCurrentTime() : 0;
    timelineMgr.addMarker(t);
    renderMarkers();
  });
  $("btnV16Shortcuts")?.addEventListener("click", openShortcuts);

  renderMarkers();
  renderABStatus();
}

function buildShortcutsModal() {
  if ($("v16ShortcutsModal")) return;
  const bg = document.createElement("div");
  bg.id = "v16ShortcutsModal";
  bg.className = "v16-modal-bg";
  bg.innerHTML =
    '<div class="v16-modal" role="dialog" aria-label="Keyboard Shortcuts">' +
    '<h3><span>AetherMix Pro — Keyboard Shortcuts</span><button class="v16-btn" id="btnV16CloseSc">Esc</button></h3>' +
    '<table class="v16-sc-table">' +
    '<tr><td><span class="v16-sc-kbd">Space</span></td><td>Play / Pause transport</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">M</span></td><td>Add Timeline Marker at playhead</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">Shift+A</span> / <span class="v16-sc-kbd">Shift+B</span></td><td>Recall Master Snapshot A / B</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">+</span> / <span class="v16-sc-kbd">-</span> / <span class="v16-sc-kbd">0</span></td><td>Timeline Zoom In / Out / Fit (1x)</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">Ctrl+Z</span> / <span class="v16-sc-kbd">Ctrl+Y</span></td><td>Undo / Redo session edit</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">?</span></td><td>Toggle Keyboard-Shortcut Overlay</td></tr>' +
    '<tr><td><span class="v16-sc-kbd">Esc</span></td><td>Close active overlay</td></tr>' +
    "</table></div>";
  document.body.appendChild(bg);
  bg.addEventListener("click", (e) => { if (e.target === bg) closeShortcuts(); });
  $("btnV16CloseSc")?.addEventListener("click", closeShortcuts);
}

export function openShortcuts() {
  $("v16ShortcutsModal")?.classList.add("open");
}

export function closeShortcuts() {
  $("v16ShortcutsModal")?.classList.remove("open");
}

function buildDeliveryAuditPanel() {
  if ($("deliveryAuditPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const opts = Object.values(DELIVERY_PROFILES)
    .map((p) => '<option value="' + p.id + '">' + p.name + " (" + p.lufsTarget + " LUFS / " + p.truePeakMaxDbtp + " dBTP)</option>")
    .join("");

  const sec = document.createElement("section");
  sec.id = "deliveryAuditPanel";
  sec.className = "panel da-panel";
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Delivery Spec Compliance &amp; Signal Hierarchy Audit <span class="muted-label">(PASS/FAIL &amp; BP-4)</span></h2>' +
    '<span class="muted-label">ITU-R BS.1770-4 / EBU R128 + 8-stage causal chain check</span>' +
    "</div>" +
    '<div class="da-row">' +
    '<select id="daProfileSelect">' + opts + "</select>" +
    '<button id="btnDaRunAudit" class="primary">Run Compliance &amp; Hierarchy Audit</button>' +
    '<span id="daSummaryBadge" class="muted-label">Ready</span>' +
    "</div>" +
    '<div id="daResultsWrap"></div>' +
    '<div id="daHierarchyWrap" class="da-hierarchy"></div>';

  mainCol.appendChild(sec);
  $("btnDaRunAudit")?.addEventListener("click", () => runDeliveryAndHierarchyAudit());
}

let deliveryAuditRunning = false;

function showDeliveryAudit(metrics, profileId, error = null) {
  const audit = auditDeliveryCompliance(error ? {} : metrics, profileId);
  const badge = $("daSummaryBadge");
  if (badge) {
    badge.className = audit.passed ? "da-pass" : "da-fail";
    badge.textContent = (audit.passed ? "PASS" : "FAIL") + " (" + audit.passCount + "/" + audit.rules.length + " rules — " + audit.profile.name + ")";
  }
  const wrap = $("daResultsWrap");
  if (wrap) {
    wrap.innerHTML = "<table><thead><tr><th>Rule</th><th>Actual</th><th>Target</th><th>Verdict</th><th>Action</th></tr></thead><tbody>" +
      audit.rules.map((r) =>
        "<tr><td>" + r.label + "</td><td>" + r.actual + "</td><td>" + r.target + "</td>" +
        '<td class="' + (r.pass ? "da-pass" : "da-fail") + '">' + (r.pass ? "PASS" : "FAIL") + "</td>" +
        "<td>" + r.recommendation + "</td></tr>"
      ).join("") + "</tbody></table>";
  }

  if (error && badge) badge.textContent = "FAIL (" + error + ")";

  const masterTypes = [];
  const rack = window.AetherMix && window.AetherMix.masterDsp;
  if (rack && rack.stages) {
    for (const [k, st] of Object.entries(rack.stages)) {
      if (st && !st.bypass) masterTypes.push(k);
    }
  }
  const hier = auditSignalHierarchy(masterTypes);
  const hw = $("daHierarchyWrap");
  if (hw) {
    hw.innerHTML = "<strong>BP-4 Signal Priority Hierarchy:</strong> " +
      (!masterTypes.length
        ? "No active master DSP rack stages."
        : hier.passed
          ? '<span class="da-pass">PASS</span> &mdash; Active chain (' + masterTypes.join(" -> ") + ") follows causal 8-stage order."
          : '<span class="da-fail">FAIL (' + hier.violations.length + ' violations)</span> &mdash; Suggested: ' + hier.suggestedOrder.join(" -> "));
  }
  return { audit, hierarchy: hier };
}

export function runDeliveryAndHierarchyAudit(overrideMetrics) {
  const profileId = $("daProfileSelect")?.value || "spotify";
  if (overrideMetrics && typeof overrideMetrics === "object" &&
      Object.prototype.hasOwnProperty.call(overrideMetrics, "integratedLufs")) {
    return showDeliveryAudit(overrideMetrics, profileId);
  }
  if (deliveryAuditRunning) return;

  const exportOptions = {
    normalize: Boolean($("exportNorm")?.checked),
    targetLUFS: Number($("exportTargetLufs")?.value) || -14,
  };
  const button = $("btnDaRunAudit");
  const badge = $("daSummaryBadge");
  deliveryAuditRunning = true;
  if (button) button.disabled = true;
  if (badge) {
    badge.className = "muted-label";
    badge.textContent = "Rendering and measuring the master...";
  }
  for (const id of ["daResultsWrap", "daHierarchyWrap"]) {
    if ($(id)) $(id).innerHTML = "";
  }
  return renderDeliveryMetrics(engine, exportOptions)
    .then((metrics) => showDeliveryAudit(metrics, profileId))
    .catch((err) => showDeliveryAudit({}, profileId, (err && err.message) || "Audit failed."))
    .finally(() => {
      deliveryAuditRunning = false;
      if (button) button.disabled = false;
    });
}

function bindGlobalShortcuts() {
  if (window.__v16ShortcutsBound) return;
  window.__v16ShortcutsBound = true;
  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "?") {
      e.preventDefault();
      const modal = $("v16ShortcutsModal");
      if (modal?.classList.contains("open")) closeShortcuts();
      else openShortcuts();
    } else if (e.key === "Escape") {
      closeShortcuts();
    } else if (e.key === "m" || e.key === "M") {
      const t = typeof engine.getCurrentTime === "function" ? engine.getCurrentTime() : 0;
      timelineMgr.addMarker(t);
      renderMarkers();
    } else if (e.shiftKey && (e.key === "A" || e.key === "a")) {
      abMgr.recall("A");
      renderABStatus();
    } else if (e.shiftKey && (e.key === "B" || e.key === "b")) {
      abMgr.recall("B");
      renderABStatus();
    } else if (e.key === "=" || e.key === "+") {
      timelineMgr.zoomIn();
      renderZoom();
    } else if (e.key === "-") {
      timelineMgr.zoomOut();
      renderZoom();
    } else if (e.key === "0") {
      timelineMgr.zoomFit();
      renderZoom();
    }
  });
}

function boot() {
  injectStyles();
  abMgr = new MasterABManager({ capture: captureMasterState, apply: applyMasterState });
  timelineMgr = new TimelineMarkerZoomManager({ durationSec: 60 });
  buildStudioBar();
  buildShortcutsModal();
  buildDeliveryAuditPanel();
  bindGlobalShortcuts();

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.studioUx = {
      ab: abMgr,
      timeline: timelineMgr,
      openShortcuts,
      closeShortcuts,
      runAudit: runDeliveryAndHierarchyAudit,
    };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
