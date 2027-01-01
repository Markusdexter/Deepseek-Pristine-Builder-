import { applyA11yHardening } from "./a11y-hardening.js";
/**
 * AetherMix Pro v2.7 — UI/UX Coherence Pass & Dark Pro Tabbed Studio Drawer
 * Organizes all expansion studio panels into a clean, zero-overlap, collapsible
 * dark-pro tabbed workbench while keeping all DOM IDs live for accessibility and automation.
 */

export const STUDIO_CATEGORIES = Object.freeze([
  { id: "featured", label: "v2.7 Studio Suite" },
  { id: "mixing", label: "Mixing & Stems" },
  { id: "mastering", label: "Mastering & Spatial" },
  { id: "analysis", label: "Analysis & QC" },
  { id: "session", label: "Session & Export" }
]);

const FEATURED_IDS = new Set([
  "v27ChordKeyPanel",
  "v27DereverbPanel",
  "v27SpatialPannerPanel",
  "v27BroadcastPanel",
  "v27MixNotesPanel"
]);

export function classifyPanelCategory(id = "", title = "") {
  const s = `${id} ${title}`.toLowerCase();
  if (/chord|key|broadcast|qc|loudness|reference|match|spectrum|meter|audit/.test(s)) return "analysis";
  if (/dereverb|spatial|binaural|hrtf|limiter|translation|downmix|master|morph|chain|imager/.test(s)) return "mastering";
  if (/notes|adm|rf64|export|archive|album|snapshot|diff|midi|session|cue/.test(s)) return "session";
  return "mixing";
}

/** Pairwise bounding-box overlap detector (ignores 1px hairline border touching). */
export function detectRectOverlaps(rects, eps = 1.5) {
  const overlaps = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    if (!a || a.width <= 1 || a.height <= 1) continue;
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      if (!b || b.width <= 1 || b.height <= 1) continue;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > eps && oy > eps) overlaps.push([a.id || String(i), b.id || String(j)]);
    }
  }
  return overlaps;
}

function injectCoherenceStyles() {
  if (document.getElementById("v27CoherenceStyles")) return;
  const style = document.createElement("style");
  style.id = "v27CoherenceStyles";
  style.textContent = `
    #v27StudioSuite {
      margin: 14px 16px 24px;
      background: var(--bg-panel, #141a26);
      border: 1px solid var(--border, #273248);
      border-radius: 10px;
      overflow: hidden;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }
    .v27-suite-bar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 8px; padding: 10px 14px;
      background: #0f1520;
      border-bottom: 1px solid var(--border, #273248);
    }
    .v27-suite-tabs {
      display: flex; flex-wrap: wrap; gap: 6px;
    }
    .v27-suite-tab {
      background: var(--bg-card, #1b2333);
      color: var(--text-muted, #8b9bb4);
      border: 1px solid var(--border, #273248);
      border-radius: 6px;
      padding: 5px 11px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color 0.15s, color 0.15s, background 0.15s;
    }
    .v27-suite-tab:hover { color: var(--text-main, #e6edf7); border-color: var(--accent, #00d2ff); }
    .v27-suite-tab.active {
      background: rgba(0, 210, 255, 0.14);
      color: var(--accent, #00d2ff);
      border-color: var(--accent, #00d2ff);
    }
    .v27-suite-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
      gap: 12px;
      padding: 14px;
      align-items: start;
    }
    @media (max-width: 900px) {
      .v27-suite-grid { grid-template-columns: 1fr; }
    }
    #v27StudioSuite .panel {
      margin: 0 !important;
      background: var(--bg-card, #1b2333);
      border: 1px solid var(--border, #273248);
      border-radius: 8px;
      padding: 10px 12px;
      min-width: 0;
      position: static !important;
    }
    #v27StudioSuite .panel.v27-tab-hidden {
      display: none !important;
    }
    #v27StudioSuite .panel-header {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; cursor: pointer; user-select: none;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(39, 50, 72, 0.65);
    }
    #v27StudioSuite .panel-header h3 {
      font-size: 13px; font-weight: 600; color: var(--text-main, #e6edf7); margin: 0;
    }
    #v27StudioSuite .panel.v27-collapsed .panel-header { border-bottom: none; padding-bottom: 0; }
    #v27StudioSuite .panel.v27-collapsed .panel-body {
      max-height: 0 !important; overflow: hidden !important;
      padding-top: 0 !important; padding-bottom: 0 !important;
      margin-top: 0 !important; opacity: 0; pointer-events: none;
    }
    #v27StudioSuite .panel-body { padding-top: 8px; }
    #v27StudioSuite input[type="text"], #v27StudioSuite input[type="number"] {
      background: #0d131f;
      color: var(--text-main, #e6edf7);
      border: 1px solid var(--border, #273248);
      border-radius: 5px;
      padding: 4px 8px;
      font-size: 12px;
    }
    .v27-acc-pill {
      font-size: 10px; padding: 2px 6px; border-radius: 4px;
      background: rgba(0, 210, 255, 0.1); color: var(--accent, #00d2ff);
      border: 1px solid rgba(0, 210, 255, 0.25);
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(style);
}

/** Collect appended expansion panels into the unified Dark Pro Studio Suite Drawer. */
export function organizeStudioPanels() {
  if (typeof document === "undefined") return null;
  injectCoherenceStyles();

  let suite = document.getElementById("v27StudioSuite");
  if (!suite) {
    suite = document.createElement("section");
    suite.id = "v27StudioSuite";
    suite.setAttribute("role", "region");
    suite.setAttribute("aria-label", "AetherMix Pro Studio Tool Suite");
    suite.innerHTML = `
      <div class="v27-suite-bar">
        <div class="v27-suite-tabs" role="tablist" aria-label="Studio Tool Categories">
          ${STUDIO_CATEGORIES.map((c, idx) =>
            `<button class="v27-suite-tab${idx === 0 ? " active" : ""}" role="tab" aria-selected="${idx === 0}" data-v27-tab="${c.id}">${c.label}</button>`
          ).join("")}
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button id="v27ExpandAllBtn" class="btn btn-sm">Expand All</button>
          <button id="v27CollapseAllBtn" class="btn btn-sm">Collapse All</button>
        </div>
      </div>
      <div id="v27SuiteGrid" class="v27-suite-grid"></div>
    `;
    const main = document.querySelector("main") || document.body;
    main.parentNode.insertBefore(suite, main.nextSibling);
  }

  const grid = document.getElementById("v27SuiteGrid");
  const coreKeep = new Set(["tracksPanel", "masterPanel", "analysisPanel", "meteringPanel", "v27StudioSuite"]);

  // Gather secondary appended .panel sections (v1.7–v2.7 expansion panels)
  const candidates = Array.from(document.querySelectorAll("section.panel")).filter((el) => {
    if (!el.id || coreKeep.has(el.id)) return false;
    if (el.closest("#v27StudioSuite")) return false;
    return /^(v[23][0-9]|stemRef|midi|presetMorph|sidechainRouter|albumSequencer|clipEdit|projectArchive|qcReport|reference|multiPlatform|abcChain|downmix|macro|snapshot|translation|modMatrix|binaural|admBwf|demasking|comping)/i.test(el.id);
  });

  for (const panel of candidates) {
    const title = panel.querySelector("h3")?.textContent || panel.id;
    const cat = classifyPanelCategory(panel.id, title);
    panel.dataset.v27Cat = cat;
    if (FEATURED_IDS.has(panel.id)) panel.dataset.v27Featured = "true";

    const hdr = panel.querySelector(".panel-header");
    if (hdr && !hdr.querySelector(".v27-acc-pill")) {
      const pill = document.createElement("span");
      pill.className = "v27-acc-pill";
      pill.textContent = "Hide";
      hdr.appendChild(pill);
      hdr.addEventListener("click", () => {
        const collapsed = panel.classList.toggle("v27-collapsed");
        pill.textContent = collapsed ? "Show" : "Hide";
      });
    }
    grid.appendChild(panel);
  }

  const applyTab = (tabId) => {
    suite.dataset.activeTab = tabId;
    suite.querySelectorAll(".v27-suite-tab").forEach((btn) => {
      const on = btn.dataset.v27Tab === tabId;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    grid.querySelectorAll("section.panel").forEach((p) => {
      const show = tabId === "featured"
        ? p.dataset.v27Featured === "true"
        : p.dataset.v27Cat === tabId;
      p.classList.toggle("v27-tab-hidden", !show);
    });
  };

  if (!suite.dataset.wired) {
    suite.dataset.wired = "true";
    suite.querySelectorAll(".v27-suite-tab").forEach((btn) => {
      btn.addEventListener("click", () => applyTab(btn.dataset.v27Tab));
    });
    document.getElementById("v27ExpandAllBtn").addEventListener("click", () => {
      grid.querySelectorAll("section.panel").forEach((p) => {
        p.classList.remove("v27-collapsed");
        const pill = p.querySelector(".v27-acc-pill");
        if (pill) pill.textContent = "Hide";
      });
    });
    document.getElementById("v27CollapseAllBtn").addEventListener("click", () => {
      grid.querySelectorAll("section.panel").forEach((p) => {
        p.classList.add("v27-collapsed");
        const pill = p.querySelector(".v27-acc-pill");
        if (pill) pill.textContent = "Show";
      });
    });
  }

  applyTab(suite.dataset.activeTab || "featured");

  const auditLayout = () => {
    const visiblePanels = Array.from(grid.querySelectorAll("section.panel:not(.v27-tab-hidden)")).map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.id, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
    const overlaps = detectRectOverlaps(visiblePanels);
    const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth + 2;
    return {
      totalOrganized: grid.querySelectorAll("section.panel").length,
      visibleCount: visiblePanels.length,
      overlapCount: overlaps.length,
      overlaps,
      horizontalOverflow,
      activeTab: suite.dataset.activeTab
    };
  };

  applyA11yHardening(document);
  window.AetherMixCoherence = { organizeStudioPanels, applyTab, auditLayout, applyA11yHardening };
  return auditLayout();
}

if (typeof document !== "undefined") {
  const boot = () => setTimeout(() => organizeStudioPanels(), 60);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
}
