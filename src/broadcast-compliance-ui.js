/**
 * AetherMix Pro v2.7 (V27-4) — Broadcast Loudness Compliance Auto-Fixer UI
 */
import { engine, setStatus } from "../ui.js";
import { BROADCAST_STANDARDS, auditBroadcastCompliance, autoFixBroadcastCompliance } from "./broadcast-compliance.js";

function mountBroadcastUI() {
  if (document.getElementById("v27BroadcastPanel")) return;
  const host = document.getElementById("panel-analysis") || document.querySelector("main") || document.body;

  const opts = Object.values(BROADCAST_STANDARDS)
    .map((s) => `<option value="${s.id}">${s.name} (${s.targetLufs} ±${s.toleranceLu} LU, ${s.maxTruePeakDbTP} dBTP)</option>`)
    .join("");

  const sec = document.createElement("section");
  sec.id = "v27BroadcastPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Broadcast Loudness Compliance Auto-Fixer");
  sec.innerHTML = `
    <div class="panel-header"><h3>Broadcast Loudness Compliance Auto-Fixer (EBU R128 / ATSC A/85 / ARIB TR-B32 / OP-59)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <select id="v27BroadcastStd">${opts}</select>
        <button id="v27BroadcastAuditBtn" class="btn btn-sm">Audit</button>
        <button id="v27BroadcastFixBtn" class="btn btn-sm">Auto-Fix Compliance</button>
      </div>
      <div id="v27BroadcastStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Select a broadcast specification to audit or auto-fix.</div>
    </div>`;
  host.appendChild(sec);

  const getBuf = () => {
    const t0 = engine.tracks?.[0]?.buffer;
    if (t0) return t0;
    const n = 48000;
    const L = new Float32Array(n);
    for (let i = 0; i < n; i++) L[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000);
    return { numberOfChannels: 1, sampleRate: 48000, length: n, getChannelData: () => L };
  };

  const audit = () => {
    const id = document.getElementById("v27BroadcastStd").value;
    const r = auditBroadcastCompliance(getBuf(), id);
    document.getElementById("v27BroadcastStatus").textContent =
      `[${r.compliant ? "PASS" : "FAIL"}] ${r.standardName}: ${r.measuredLufs} LUFS (target ${r.targetLufs} ±${r.toleranceLu}), TP ${r.measuredTruePeakDbTP} dBTP (max ${r.maxTruePeakDbTP})`;
    setStatus(`Broadcast audit (${id}): ${r.compliant ? "COMPLIANT" : "NON-COMPLIANT"}`);
    return r;
  };

  const fix = () => {
    const id = document.getElementById("v27BroadcastStd").value;
    const r = autoFixBroadcastCompliance(getBuf(), id);
    document.getElementById("v27BroadcastStatus").textContent =
      `Auto-Fixed [${r.after.compliant ? "PASS" : "CHECK"}] ${r.standard.name}: ${r.before.measuredLufs} → ${r.after.measuredLufs} LUFS, TP ${r.after.measuredTruePeakDbTP} dBTP (gain ${r.appliedGainDb} dB)`;
    setStatus(`Broadcast auto-fix (${id}) complete.`);
    return r;
  };

  document.getElementById("v27BroadcastAuditBtn").addEventListener("click", audit);
  document.getElementById("v27BroadcastFixBtn").addEventListener("click", fix);
  window.AetherMixBroadcast = { audit, fix };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountBroadcastUI);
  else queueMicrotask(mountBroadcastUI);
}
