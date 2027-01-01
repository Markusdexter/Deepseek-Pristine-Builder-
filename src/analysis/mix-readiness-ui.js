/**
 * AetherMix Pro v2.2 Milestone 5 (V22-5) — Automated Mix-Readiness Pre-Master
 * Diagnostic Checklist UI with 1-Click Fixes.
 */

import { engine } from "../ui.js";
import { getClosedLoopLive } from "../closed-loop-live.js";
import { evaluateMixReadiness, applyMixReadinessFix } from "./mix-readiness.js";

const $ = (id) => document.getElementById(id);

function mountMixReadinessPanel() {
  if ($("v22ReadinessPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v22ReadinessPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Pre-Master Mix-Readiness Diagnostic Checklist");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Pre-Master Mix-Readiness Checklist (v2.2)</h2>',
    '  <span class="muted-label" id="v22ReadinessScore">Score: --/100</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:8px; font-size:12px;">',
    '  <button id="btnV22RunReadiness" class="primary">Run Pre-Master Diagnostic</button>',
    '</div>',
    '<div id="v22ReadinessList" style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:6px;"></div>',
    '<div id="v22ReadinessStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Run diagnostic to check headroom, crest, mud, phase, tilt, and DC offset.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (msg) => { const el = $("v22ReadinessStatus"); if (el) el.textContent = msg; };

  function renderChecks(report) {
    const list = $("v22ReadinessList");
    if (!list) return;
    list.textContent = "";
    for (const c of report.checks) {
      const card = document.createElement("div");
      card.style.cssText = "background:#0b111d;border:1px solid #1e293b;border-radius:6px;padding:7px 9px;display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11.5px;";
      const color = c.status === "PASS" ? "#34d399" : (c.status === "WARN" ? "#fbbf24" : "#f43f5e");
      const info = document.createElement("div");
      const strong = document.createElement("strong");
      strong.style.color = color;
      strong.textContent = `[${c.status}] ${c.label}`;
      const val = document.createElement("div");
      val.className = "muted-label";
      val.textContent = c.valueText;
      info.appendChild(strong);
      info.appendChild(val);
      card.appendChild(info);

      if (c.status !== "PASS") {
        const btn = document.createElement("button");
        btn.textContent = c.fixLabel;
        btn.addEventListener("click", () => {
          const res = applyMixReadinessFix(c.fixId, engine, getClosedLoopLive(engine));
          setStatus(res.message);
        });
        card.appendChild(btn);
      }
      list.appendChild(card);
    }
  }

  async function runDiagnostic() {
    setStatus("Rendering mix for pre-master readiness audit...");
    const buf = await engine.renderOffline();
    const report = evaluateMixReadiness(buf);
    if ($("v22ReadinessScore")) {
      $("v22ReadinessScore").textContent = `Score: ${report.score}/100 (${report.ready ? "READY" : "NEEDS FIX"})`;
    }
    renderChecks(report);
    setStatus(`Pre-master readiness: ${report.score}/100 — ${report.checks.filter((c) => c.status === "PASS").length}/6 checks PASS.`);
    return report;
  }

  $("btnV22RunReadiness")?.addEventListener("click", () => { runDiagnostic().catch((e) => setStatus("Error: " + e.message)); });

  const apiObj = { runDiagnostic, applyFix: (id) => applyMixReadinessFix(id, engine, getClosedLoopLive(engine)) };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.mixReadiness = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountMixReadinessPanel, 0);
