/**
 * AetherMix Pro v1.6 — Track Audio Tools Panel
 *   - Tab 1: Track Repair (BP-1: De-Clip, De-Click, STFT Spectral De-Noise)
 *   - Tab 2: Clip Time-Stretch & Pitch-Shift (#63 Phase Vocoder — wired in M5)
 */

import { engine, hooks } from "../ui.js";
import { TrackRepairController, TimePitchController } from "./repair-vocoder-v15.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".tt-panel .tt-tabs { display: flex; gap: 6px; margin-bottom: 10px; border-bottom: 1px solid #1f2838; padding-bottom: 6px; }",
  ".tt-panel .tt-tab { background: #101622; color: #9aa8bd; border: 1px solid #263144; border-radius: 5px; padding: 4px 10px; font-size: 11.5px; cursor: pointer; }",
  ".tt-panel .tt-tab.active { background: #163046; color: #e8f6ff; border-color: #00d2ff; }",
  ".tt-panel .tt-pane { display: none; }",
  ".tt-panel .tt-pane.active { display: block; }",
  ".tt-panel .tt-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)); gap: 8px 12px; margin-bottom: 10px; }",
  ".tt-panel .tt-ctl { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #9aa8bd; }",
  ".tt-panel .tt-ctl span { display: flex; justify-content: space-between; }",
  ".tt-panel .tt-ctl b { color: #00d2ff; font-weight: 500; font-variant-numeric: tabular-nums; }",
  ".tt-panel .tt-ctl select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; font-size: 11.5px; padding: 3px 6px; }",
  ".tt-panel .tt-ctl input[type=range] { width: 100%; height: 14px; accent-color: #00d2ff; margin: 0; }",
  ".tt-panel .tt-checks { display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 8px; font-size: 11.5px; color: #c7d5e8; }",
  ".tt-panel .tt-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }",
  ".tt-panel .tt-status { font-size: 11.5px; color: #9fb0c7; margin-left: auto; }"
].join("\n");

let repairCtrl = null;
let timePitchCtrl = null;

function injectStyles() {
  if ($("ttStyles")) return;
  const s = document.createElement("style");
  s.id = "ttStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function syncSelectors() {
  const tracks = engine.tracks || [];
  const html = tracks.length
    ? tracks.map((t) => '<option value="' + t.id + '">' + t.name + "</option>").join("")
    : '<option value="">(No tracks)</option>';
  for (const id of ["trRepairTrack", "trVocoderTrack"]) {
    const sel = $(id);
    if (!sel) continue;
    const prev = sel.value;
    sel.innerHTML = html;
    if (prev && tracks.some((t) => t.id === prev)) sel.value = prev;
  }
  if ($("btnTrRepairRevert") && repairCtrl) {
    $("btnTrRepairRevert").disabled = !repairCtrl.hasOriginal($("trRepairTrack")?.value);
  }
  if ($("btnTrVocoderRevert") && timePitchCtrl) {
    $("btnTrVocoderRevert").disabled = !timePitchCtrl.hasOriginal($("trVocoderTrack")?.value);
  }
}

function buildPanel() {
  if ($("trackToolsPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const section = document.createElement("section");
  section.className = "panel tt-panel";
  section.id = "trackToolsPanel";
  section.innerHTML =
    '<div class="panel-header">' +
    '<h2>Track Restoration &amp; Time/Pitch Tools <span class="muted-label">(BP-1 Repair &amp; #63 Phase Vocoder)</span></h2>' +
    '<span class="muted-label">Non-destructive per-track offline DSP with instant revert</span>' +
    "</div>" +
    '<div class="tt-tabs">' +
    '<button class="tt-tab active" data-tt-tab="repair">Track Repair (BP-1)</button>' +
    '<button class="tt-tab" data-tt-tab="vocoder">Time-Stretch &amp; Pitch (#63)</button>' +
    "</div>" +
    '<div class="tt-pane active" id="ttPaneRepair">' +
    '<div class="tt-checks">' +
    '<label class="inline-check"><input type="checkbox" id="trDeClipOn" checked> De-Clip (C1 Hermite)</label>' +
    '<label class="inline-check"><input type="checkbox" id="trDeClickOn" checked> De-Click (MAD Impulse)</label>' +
    '<label class="inline-check"><input type="checkbox" id="trDeNoiseOn" checked> STFT De-Noise (Wiener)</label>' +
    "</div>" +
    '<div class="tt-grid">' +
    '<label class="tt-ctl"><span>Target Track</span><select id="trRepairTrack"></select></label>' +
    '<label class="tt-ctl"><span>De-Clip Thresh <b id="trDeClipThreshVal">0.985</b></span><input type="range" id="trDeClipThresh" min="0.85" max="0.999" step="0.005" value="0.985"></label>' +
    '<label class="tt-ctl"><span>De-Click Sens <b id="trDeClickThreshVal">6.0x</b></span><input type="range" id="trDeClickThresh" min="3.0" max="12.0" step="0.5" value="6.0"></label>' +
    '<label class="tt-ctl"><span>De-Noise Cut <b id="trDeNoiseCutVal">12.0 dB</b></span><input type="range" id="trDeNoiseCut" min="0" max="30" step="1" value="12"></label>' +
    '<label class="tt-ctl"><span>Noise Profile Mult <b id="trDeNoiseSensVal">1.5x</b></span><input type="range" id="trDeNoiseSens" min="0.5" max="3.0" step="0.1" value="1.5"></label>' +
    "</div>" +
    '<div class="tt-actions">' +
    '<button id="btnTrRepairApply" class="primary">Apply Track Repair</button>' +
    '<button id="btnTrRepairRevert" disabled>Revert Track</button>' +
    '<span class="tt-status" id="trRepairStatus">Ready — select track and repair stages.</span>' +
    "</div>" +
    "</div>" +
    '<div class="tt-pane" id="ttPaneVocoder">' +
    '<div class="tt-grid">' +
    '<label class="tt-ctl"><span>Target Track</span><select id="trVocoderTrack"></select></label>' +
    '<label class="tt-ctl"><span>Time Stretch <b id="trStretchVal">1.00x</b></span><input type="range" id="trStretch" min="0.5" max="2.0" step="0.05" value="1.0"></label>' +
    '<label class="tt-ctl"><span>Pitch Shift <b id="trPitchVal">0.0 st</b></span><input type="range" id="trPitch" min="-12" max="12" step="0.5" value="0"></label>' +
    '<label class="tt-ctl"><span>FFT Size</span><select id="trVocoderFft"><option value="1024">1024</option><option value="2048" selected>2048</option><option value="4096">4096</option></select></label>' +
    '</div>' +
    '<div class="tt-checks">' +
    '<label class="inline-check"><input type="checkbox" id="trPhaseLock" checked> Laroche-Dolson Identity Phase Locking</label>' +
    '</div>' +
    '<div class="tt-actions">' +
    '<button id="btnTrVocoderApply" class="primary">Apply Time/Pitch (#63)</button>' +
    '<button id="btnTrVocoderRevert" disabled>Revert Track</button>' +
    '<span class="tt-status" id="trVocoderStatus">Ready — choose stretch ratio and/or pitch shift.</span>' +
    '</div>' +
    '</div>';

  mainCol.appendChild(section);
  syncSelectors();

  section.querySelectorAll("[data-tt-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.ttTab;
      section.querySelectorAll("[data-tt-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      $("ttPaneRepair")?.classList.toggle("active", tab === "repair");
      $("ttPaneVocoder")?.classList.toggle("active", tab === "vocoder");
    });
  });

  const bind = (id, fmt) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", () => {
      const l = $(id + "Val");
      if (l) l.textContent = fmt(Number(el.value));
    });
  };
  bind("trDeClipThresh", (v) => v.toFixed(3));
  bind("trDeClickThresh", (v) => v.toFixed(1) + "x");
  bind("trDeNoiseCut", (v) => v.toFixed(1) + " dB");
  bind("trDeNoiseSens", (v) => v.toFixed(1) + "x");
  bind("trStretch", (v) => v.toFixed(2) + "x");
  bind("trPitch", (v) => (v > 0 ? "+" : "") + v.toFixed(1) + " st");

  $("trVocoderTrack")?.addEventListener("change", () => {
    if ($("btnTrVocoderRevert") && timePitchCtrl) {
      $("btnTrVocoderRevert").disabled = !timePitchCtrl.hasOriginal($("trVocoderTrack").value);
    }
  });

  $("btnTrVocoderApply")?.addEventListener("click", () => {
    const trId = $("trVocoderTrack")?.value;
    const opts = {
      stretchRatio: Number($("trStretch")?.value ?? 1.0),
      pitchSemitones: Number($("trPitch")?.value ?? 0),
      fftSize: Number($("trVocoderFft")?.value ?? 2048),
      phaseLock: Boolean($("trPhaseLock")?.checked),
    };
    const run = () => timePitchCtrl.apply(trId, opts);
    const res = hooks.commitAction ? (hooks.commitAction("Apply #63 time-stretch/pitch", run), timePitchCtrl.lastResult) : run();
    if (res && res.ok) {
      if ($("trVocoderStatus")) {
        $("trVocoderStatus").textContent = "Applied " + res.stretchRatio.toFixed(2) + "x, " + (res.pitchSemitones >= 0 ? "+" : "") + res.pitchSemitones.toFixed(1) + " st (" + res.originalLength + " -> " + res.newLength + " smp).";
      }
      if ($("btnTrVocoderRevert")) $("btnTrVocoderRevert").disabled = !timePitchCtrl.hasOriginal(trId);
    } else if ($("trVocoderStatus")) {
      $("trVocoderStatus").textContent = (res && res.error) || "Time/Pitch failed.";
    }
  });

  $("btnTrVocoderRevert")?.addEventListener("click", () => {
    const trId = $("trVocoderTrack")?.value;
    if (timePitchCtrl.revert(trId)) {
      if ($("trVocoderStatus")) $("trVocoderStatus").textContent = "Reverted track to original duration & pitch.";
      if ($("btnTrVocoderRevert")) $("btnTrVocoderRevert").disabled = true;
    }
  });

  $("trRepairTrack")?.addEventListener("change", () => {
    if ($("btnTrRepairRevert") && repairCtrl) {
      $("btnTrRepairRevert").disabled = !repairCtrl.hasOriginal($("trRepairTrack").value);
    }
  });

  $("btnTrRepairApply")?.addEventListener("click", () => {
    const trId = $("trRepairTrack")?.value;
    const opts = {
      deClip: Boolean($("trDeClipOn")?.checked),
      deClipThreshold: Number($("trDeClipThresh")?.value ?? 0.985),
      deClick: Boolean($("trDeClickOn")?.checked),
      deClickThreshold: Number($("trDeClickThresh")?.value ?? 6.0),
      deNoise: Boolean($("trDeNoiseOn")?.checked),
      deNoiseReductionDb: Number($("trDeNoiseCut")?.value ?? 12),
      deNoiseSensitivity: Number($("trDeNoiseSens")?.value ?? 1.5),
    };
    const run = () => repairCtrl.apply(trId, opts);
    const res = hooks.commitAction ? (hooks.commitAction("Apply BP-1 track repair", run), repairCtrl.lastResult) : run();
    if (res && res.ok) {
      if ($("trRepairStatus")) {
        $("trRepairStatus").textContent = "Repaired: " + res.clipsDetected + " clips, " +
          res.clicksDetected + " clicks, -" + res.noiseReductionDb.toFixed(1) + " dB noise.";
      }
      if ($("btnTrRepairRevert")) $("btnTrRepairRevert").disabled = !repairCtrl.hasOriginal(trId);
    } else if ($("trRepairStatus")) {
      $("trRepairStatus").textContent = (res && res.error) || "Repair failed.";
    }
  });

  $("btnTrRepairRevert")?.addEventListener("click", () => {
    const trId = $("trRepairTrack")?.value;
    if (repairCtrl.revert(trId)) {
      if ($("trRepairStatus")) $("trRepairStatus").textContent = "Reverted track to original audio.";
      if ($("btnTrRepairRevert")) $("btnTrRepairRevert").disabled = true;
    }
  });
}

function boot() {
  injectStyles();
  repairCtrl = new TrackRepairController(engine);
  timePitchCtrl = new TimePitchController(engine);
  buildPanel();
  engine.onChange(() => syncSelectors());

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.trackTools = { repair: repairCtrl, timePitch: timePitchCtrl, syncSelectors };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
