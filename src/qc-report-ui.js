/**
 * AetherMix Pro v1.8 Milestone 8 (V18-8) — Mastering Quality-Control (QC) Report UI.
 */

import { engine } from "./ui.js";
import { analyzeMasterQC, formatQCReportMarkdown } from "./qc-report.js";

const $ = (id) => document.getElementById(id);

function buildPanel() {
  if ($("qcReportPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "qcReportPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mastering QC and Mix Diagnostics Report");
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Mastering QC &amp; Mix Diagnostics Report <span class="muted-label">(v1.8)</span></h2>' +
    '<span class="muted-label">BS.1770-4 LUFS, 4x True Peak, DC Offset, Clipping &amp; 6-Platform Delivery Matrix</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;font-size:11.5px">' +
    '<button id="btnQcRun" class="primary">Run Full Master QC</button>' +
    '<span id="qcStatus" class="muted-label" role="status" aria-live="polite">Ready</span>' +
    "</div>" +
    '<pre id="qcReportPreview" style="margin:0;padding:8px;background:#090d14;border:1px solid #1c2536;border-radius:5px;font-size:11px;color:#c7e2ff;max-height:170px;overflow:auto"></pre>';

  mainCol.appendChild(sec);

  $("btnQcRun")?.addEventListener("click", async () => {
    if ($("qcStatus")) $("qcStatus").textContent = "Rendering & analyzing master...";
    const buf = await engine.renderOffline();
    const qc = analyzeMasterQC(buf, { title: "AetherMix Master" });
    const md = formatQCReportMarkdown(qc);
    if ($("qcReportPreview")) $("qcReportPreview").textContent = md;
    if ($("qcStatus")) {
      $("qcStatus").textContent = qc.integratedLufs + " LUFS | " + qc.truePeakDbtp + " dBTP | Clips: " + qc.clippedSamples + " | DC: " + (qc.dcOffsetPass ? "PASS" : "FAIL");
    }
    if (window.AetherMix) window.AetherMix.lastQcReport = qc;
  });
}

function boot() {
  buildPanel();
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.qcReport = { analyzeMasterQC, formatQCReportMarkdown };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
