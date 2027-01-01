/**
 * AetherMix Pro v2.3 Milestone 2 (V23-2) — Zero-Latency / Low-Latency
 * Live Monitoring Mode Toggle UI.
 */

import { engine } from "./ui.js";
import { LowLatencyController } from "./low-latency-mode.js";

const $ = (id) => document.getElementById(id);

function mountLowLatencyPanel() {
  if ($("v23LowLatencyPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const ctrl = new LowLatencyController(engine, { maxLatencySamples: 16 });
  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v23LowLatencyPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Low-Latency Live Monitoring Mode");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Low-Latency Live Monitoring Mode (v2.3)</h2>',
    '  <span class="muted-label">Auto-Bypass High-Latency FIR/STFT Inserts During Tracking</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px;">',
    '  <button id="btnV23LowLatency" class="primary" aria-pressed="false">Low-Latency Mode: OFF</button>',
    '  <label>Threshold <select id="v23LlThresh"><option value="0">0 smp (Zero-Latency)</option><option value="16" selected>16 smp (&lt;0.35 ms)</option><option value="64">64 smp (&lt;1.4 ms)</option></select></label>',
    '  <span id="v23LlStatus" class="muted-label" role="status" aria-live="polite">Standard full-PDC monitoring active.</span>',
    '</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  function syncUi(res) {
    const btn = $("btnV23LowLatency");
    if (btn) {
      btn.textContent = res.enabled ? "Low-Latency Mode: ON" : "Low-Latency Mode: OFF";
      btn.setAttribute("aria-pressed", String(res.enabled));
      btn.classList.toggle("active-on", res.enabled);
    }
    const st = $("v23LlStatus");
    if (st) {
      st.textContent = res.enabled
        ? `LOW-LATENCY ACTIVE: bypassed ${res.bypassedCount} high-latency insert(s), saved ${res.savedLatencySamples} smp (${res.savedMs} ms).`
        : `Standard monitoring active (restored ${res.restoredCount || 0} insert(s)).`;
    }
  }

  $("btnV23LowLatency")?.addEventListener("click", () => syncUi(ctrl.toggle()));
  $("v23LlThresh")?.addEventListener("change", () => syncUi(ctrl.setThreshold(Number($("v23LlThresh").value))));

  const apiObj = { controller: ctrl, toggle: () => { const r = ctrl.toggle(); syncUi(r); return r; } };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.lowLatency = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountLowLatencyPanel, 0);
