/**
 * AetherMix Pro v2.4 (V24-3) — Broadcast & Dolby/Spatial Downmix QC Suite UI
 */
import { engine, setStatus } from "../ui.js";
import { runDownmixQcSuite } from "./downmix-qc.js";

function mountDownmixQcUI() {
  if (document.getElementById("v24DownmixQcPanel")) return;
  const host = document.getElementById("panel-qc") || document.getElementById("panel-analysis") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v24DownmixQcPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Broadcast & Dolby Downmix QC Suite");
  sec.innerHTML = `
    <div class="panel-header"><h3>Broadcast &amp; Dolby/Spatial Downmix QC Suite (v2.4)</h3></div>
    <div class="panel-body">
      <button id="v24DownmixRunBtn" class="btn btn-sm">Run Lo/Ro, Lt/Rt &amp; Mono-Collapse QC</button>
      <div id="v24DownmixSummary" role="status" aria-live="polite" style="font-size:12px;margin-top:8px;color:#9bb0cc;">Click to verify Lo/Ro, Lt/Rt, and Mono folddown compatibility.</div>
      <div id="v24DownmixAlertLog" style="font-size:11px;margin-top:6px;max-height:110px;overflow:auto;"></div>
    </div>`;
  host.appendChild(sec);

  let lastReport = null;
  const runQc = () => {
    const buf = engine.tracks?.[0]?.buffer || {
      sampleRate: 48000,
      numberOfChannels: 2,
      length: 4800,
      getChannelData: () => new Float32Array(4800)
    };
    lastReport = runDownmixQcSuite(buf);
    document.getElementById("v24DownmixSummary").textContent =
      `${lastReport.passed ? "PASS" : "FAIL"} | Corr: ${lastReport.correlation} | Mono Drop: ${lastReport.monoDropDb} dB | Lo/Ro: ${lastReport.loRo.integratedLUFS.toFixed(1)} LUFS | Lt/Rt: ${lastReport.ltRt.integratedLUFS.toFixed(1)} LUFS | Alerts: ${lastReport.monoCollapseAlerts.length}`;
    document.getElementById("v24DownmixAlertLog").innerHTML = lastReport.monoCollapseAlerts.length === 0
      ? "<div>No mono-collapse or phase-cancellation alerts detected.</div>"
      : lastReport.monoCollapseAlerts.slice(0, 20).map((a) =>
          `<div>[${a.severity.toUpperCase()}] @ ${a.timeSec}s — Corr ${a.correlation}, Mono Drop ${a.monoDropDb} dB</div>`
        ).join("");
    setStatus(`Downmix QC: ${lastReport.passed ? "PASS" : "FAIL"} (${lastReport.monoCollapseAlerts.length} alerts).`);
    return lastReport;
  };

  document.getElementById("v24DownmixRunBtn").addEventListener("click", runQc);
  window.AetherMixDownmixQC = { runQc, getLastReport: () => lastReport };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountDownmixQcUI);
  else queueMicrotask(mountDownmixQcUI);
}
