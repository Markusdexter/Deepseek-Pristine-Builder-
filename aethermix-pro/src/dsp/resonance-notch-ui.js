/**
 * AetherMix Pro v2.1 (V21-2) — Automatic Harmonic Spur Auto-Notch Scan (`harmnotch`)
 * & Live Dynamic Resonance Suppressor (`specproc` #93) UI Wiring.
 */

import { engine } from "../ui.js";
import { scanTrackForHarmonicNotch } from "./harmonic-notch-v20.js";

const $ = (id) => document.getElementById(id);

function mountResonanceNotchPanel() {
  if ($("v21ResonanceNotchPanel")) return;
  const host = document.querySelector(".main-col");
  if (!host) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v21ResonanceNotchPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Auto-Notch Spur Scanner and Live Resonance Suppressor");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Auto-Notch Spur Scanner &amp; Live Resonance Suppressor (v2.1)</h2>',
    '  <span class="muted-label">Median-MAD Harmonic Auto-Notch &bull; Real-Time STFT Resonance Suppressor (#93)</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:10px; font-size:12px;">',
    '  <label>Track <select id="v21RnTrackSel" aria-label="Target track for auto-notch and resonance suppressor"></select></label>',
    '  <button id="btnV21AutoNotchScan" class="primary">Scan &amp; Auto-Notch (harmnotch)</button>',
    '  <button id="btnV21ResToggle">Enable Live Resonance Suppressor</button>',
    '  <label>Threshold <input id="v21ResThresh" type="range" min="-48" max="-6" step="1" value="-24" /> <span id="v21ResThreshVal">-24 dB</span></label>',
    '  <label>Max Cut <input id="v21ResCut" type="range" min="1" max="24" step="0.5" value="9" /> <span id="v21ResCutVal">9.0 dB</span></label>',
    '</div>',
    '<div id="v21RnStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Select a track to scan harmonic spurs or toggle live resonance suppression.</div>',
  ].join("\n");
  host.appendChild(sec);

  const setStatus = (msg) => { const el = $("v21RnStatus"); if (el) el.textContent = msg; };

  function refreshTrackOptions() {
    const sel = $("v21RnTrackSel");
    if (!sel) return;
    const prev = sel.value;
    sel.textContent = "";
    for (const t of engine.tracks || []) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.name || t.id;
      sel.appendChild(opt);
    }
    if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  function getSelectedTrack() {
    refreshTrackOptions();
    const id = $("v21RnTrackSel")?.value;
    return (engine.tracks || []).find((t) => t.id === id) || engine.tracks?.[0] || null;
  }

  function scanAndApplyAutoNotch(trackOverride = null) {
    const tr = trackOverride || getSelectedTrack();
    if (!tr || !tr.buffer) {
      setStatus("No audio buffer on selected track to scan.");
      return { ok: false };
    }
    const scan = scanTrackForHarmonicNotch(tr.buffer);
    let slot = (tr.inserts || []).find((ins) => ins.type === "harmnotch");
    if (!slot) slot = tr.addInsert("harmnotch");
    if (slot?.processor?.setParams) {
      slot.processor.setParams({
        fundamentalHz: scan.fundamentalHz,
        harmonics: scan.harmonics,
        q: scan.q,
        depth: 1.0,
        bypass: false,
      });
    }
    setStatus(
      scan.detected
        ? `Auto-Notch applied on "${tr.name}": f0=${scan.fundamentalHz} Hz, ${scan.harmonics} harmonic(s), Q=${scan.q} (${scan.spurs.length} spur(s)).`
        : `No strong harmonic spurs found on "${tr.name}"; armed default harmnotch (f0=${scan.fundamentalHz} Hz).`
    );
    return { ok: true, scan, slotId: slot?.id || null };
  }

  function toggleLiveResonance(trackOverride = null) {
    const tr = trackOverride || getSelectedTrack();
    if (!tr) return { ok: false };
    let slot = (tr.inserts || []).find((ins) => ins.type === "specproc");
    if (slot) {
      tr.removeInsert(slot.id);
      if ($("btnV21ResToggle")) $("btnV21ResToggle").textContent = "Enable Live Resonance Suppressor";
      setStatus(`Removed live resonance suppressor from "${tr.name}".`);
      return { ok: true, enabled: false };
    }
    slot = tr.addInsert("specproc");
    const thresh = Number($("v21ResThresh")?.value ?? -24);
    const maxCut = Number($("v21ResCut")?.value ?? 9);
    slot?.processor?.setParams?.({ mode: "resonance", thresholdDb: thresh, maxCutDb: maxCut, mix: 1.0, bypass: false });
    if ($("btnV21ResToggle")) $("btnV21ResToggle").textContent = "Disable Live Resonance Suppressor";
    setStatus(`Live Resonance Suppressor (#93) active on "${tr.name}" (thresh ${thresh} dB, max cut ${maxCut} dB).`);
    return { ok: true, enabled: true, slotId: slot?.id || null };
  }

  function syncResParams() {
    const thresh = Number($("v21ResThresh")?.value ?? -24);
    const maxCut = Number($("v21ResCut")?.value ?? 9);
    if ($("v21ResThreshVal")) $("v21ResThreshVal").textContent = thresh + " dB";
    if ($("v21ResCutVal")) $("v21ResCutVal").textContent = maxCut.toFixed(1) + " dB";
    const tr = getSelectedTrack();
    const slot = (tr?.inserts || []).find((ins) => ins.type === "specproc");
    if (slot?.processor?.setParams) {
      slot.processor.setParams({ mode: "resonance", thresholdDb: thresh, maxCutDb: maxCut });
    }
  }

  refreshTrackOptions();
  $("btnV21AutoNotchScan")?.addEventListener("click", () => scanAndApplyAutoNotch());
  $("btnV21ResToggle")?.addEventListener("click", () => toggleLiveResonance());
  $("v21ResThresh")?.addEventListener("input", syncResParams);
  $("v21ResCut")?.addEventListener("input", syncResParams);

  const apiObj = {
    refreshTrackOptions,
    scanAndApplyAutoNotch,
    toggleLiveResonance,
  };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.resonanceNotch = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => setTimeout(mountResonanceNotchPanel, 0));
} else {
  setTimeout(mountResonanceNotchPanel, 0);
}
