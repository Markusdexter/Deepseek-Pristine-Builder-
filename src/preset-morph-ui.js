/**
 * AetherMix Pro v1.7 Milestone 6 (V17-6) — Master Preset Morphing & Genre Calibration UI.
 */

import { engine } from "./ui.js";
import { CALIBRATION_GENRES, morphParameterObjects, computeCalibrationPlan } from "./preset-morph.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".pm-panel .pm-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 8px; font-size: 11.5px; color: #c7d5e8; }",
  ".pm-panel select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; padding: 3px 8px; font-size: 11.5px; }",
  ".pm-panel input[type=range] { width: 180px; accent-color: #00d2ff; }",
  ".pm-panel .pm-pill { background: #131c2b; border: 1px solid #2a3952; border-radius: 4px; padding: 3px 8px; font-size: 11px; color: #9fdfff; font-variant-numeric: tabular-nums; }"
].join("\n");

let lastPlan = null;

function injectStyles() {
  if ($("pmStyles")) return;
  const s = document.createElement("style");
  s.id = "pmStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function buildPanel() {
  if ($("presetMorphPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const gOpts = Object.values(CALIBRATION_GENRES)
    .map((g) => '<option value="' + g.id + '">' + g.name + " (" + g.targetLufs + " LUFS)</option>")
    .join("");

  const sec = document.createElement("section");
  sec.id = "presetMorphPanel";
  sec.className = "panel pm-panel";
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Master Snapshot Morphing &amp; Mix-Bus Calibration <span class="muted-label">(v1.7)</span></h2>' +
    '<span class="muted-label">Continuous A↔B DSP morphing + bounded genre calibration moves</span>' +
    "</div>" +
    '<div class="pm-row">' +
    '<span>Morph A ↔ B:</span>' +
    '<input type="range" id="pmMorphSlider" min="0" max="1" step="0.02" value="0">' +
    '<span class="pm-pill" id="pmMorphVal">0% (Slot A)</span>' +
    "</div>" +
    '<div class="pm-row">' +
    '<select id="pmGenreSelect">' + gOpts + "</select>" +
    '<button id="btnPmCompute" class="primary">Compute Calibration Plan</button>' +
    '<button id="btnPmApply" disabled>Apply to Master</button>' +
    '<span class="pm-pill" id="pmCalStatus">Ready</span>' +
    "</div>";

  mainCol.appendChild(sec);

  $("pmMorphSlider")?.addEventListener("input", () => {
    const t = Number($("pmMorphSlider").value);
    const lbl = $("pmMorphVal");
    if (lbl) lbl.textContent = Math.round(t * 100) + "% (" + (t < 0.5 ? "towards A" : "towards B") + ")";
    const ab = window.AetherMix?.studioUx?.ab;
    const rack = window.AetherMix?.masterDsp;
    if (ab && ab.slots.A && ab.slots.B && rack && typeof rack.applyState === "function") {
      const morphed = morphParameterObjects(ab.slots.A.dsp || {}, ab.slots.B.dsp || {}, t);
      rack.applyState(morphed);
    }
  });

  $("btnPmCompute")?.addEventListener("click", () => {
    const gId = $("pmGenreSelect")?.value || "streaming_pop";
    const curLufs = Number.parseFloat($("lufsIntegrated")?.textContent);
    const curCorr = Number.parseFloat($("corrVal")?.textContent);
    lastPlan = computeCalibrationPlan({
      integratedLufs: Number.isFinite(curLufs) ? curLufs : -16.5,
      spectralTiltDb: -1.0,
      lowCorrelation: Number.isFinite(curCorr) ? curCorr : 0.3,
    }, gId);
    if ($("pmCalStatus")) $("pmCalStatus").textContent = lastPlan.summary;
    if ($("btnPmApply")) $("btnPmApply").disabled = false;
  });

  $("btnPmApply")?.addEventListener("click", () => {
    if (!lastPlan) return;
    const lim = engine.masterLimiter;
    if (lim && typeof lim.setParams === "function") {
      const curDrive = Number(lim.driveDb ?? 0);
      lim.setParams({ driveDb: curDrive + lastPlan.moves.limiterDriveDeltaDb, ceilingDb: lastPlan.moves.ceilingDbtp });
    }
    const rack = window.AetherMix?.masterDsp;
    if (rack && rack.stages?.tilteq && Math.abs(lastPlan.moves.tiltDb) >= 0.1) {
      rack.stages.tilteq.setBypass(false);
      rack.stages.tilteq.setParams({ tiltDb: lastPlan.moves.tiltDb });
    }
    if ($("pmCalStatus")) $("pmCalStatus").textContent = "Applied: " + lastPlan.summary;
  });
}

function boot() {
  injectStyles();
  buildPanel();
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.presetMorph = { morphParameterObjects, computeCalibrationPlan };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
