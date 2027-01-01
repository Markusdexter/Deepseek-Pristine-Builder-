/**
 * AetherMix Pro v2.2 Milestone 2 (V22-2) — Dynamic Phase-Alignment & Sub-Bass Mono Crossover UI.
 */

import { engine } from "../ui.js";
import { analyzeStereoPhaseAndSub, drawPhaseSubCanvas } from "./phase-sub-visualizer.js";

const $ = (id) => document.getElementById(id);

function mountPhaseSubPanel() {
  if ($("v22PhaseSubPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v22PhaseSubPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Dynamic Phase Alignment and Sub-Bass Mono Crossover Visualizer");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Phase-Alignment &amp; Sub-Bass Mono Crossover (v2.2)</h2>',
    '  <span class="muted-label">LR4 Sub/High Correlation &bull; L/R Lag Estimator &bull; Sub-80 Mono Maker</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:8px; font-size:12px;">',
    '  <label>Crossover <input id="v22SubXover" type="range" min="45" max="200" step="5" value="100" /> <span id="v22SubXoverVal">100 Hz</span></label>',
    '  <button id="btnV22AnalyzePhaseSub" class="primary">Analyze Master Phase &amp; Sub</button>',
    '  <button id="btnV22EngageMonoSub">Engage Sub-80 Mono Maker</button>',
    '</div>',
    '<canvas id="v22PhaseSubCanvas" width="560" height="92" style="width:100%;height:92px;border:1px solid #1e293b;border-radius:6px;display:block;" role="img" aria-label="LR4 sub-bass crossover and stereo phase correlation visualizer"></canvas>',
    '<div id="v22PhaseSubStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Ready.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (msg) => { const el = $("v22PhaseSubStatus"); if (el) el.textContent = msg; };

  async function analyzePhaseSub() {
    const xover = Number($("v22SubXover")?.value ?? 100);
    const buf = await engine.renderOffline();
    const rep = analyzeStereoPhaseAndSub(buf, xover);
    drawPhaseSubCanvas($("v22PhaseSubCanvas"), rep);
    setStatus(
      `Sub (< ${rep.crossoverHz} Hz) r=${rep.subCorr} (Side/Mid ${rep.subSideRatioDb} dB, ${rep.subMonoSafe ? "MONO-SAFE" : "WIDE SUB"}) | L/R lag ${rep.lagSamples} smp (${rep.lagMs} ms).`
    );
    return rep;
  }

  function engageMonoSub() {
    const tr = engine.tracks?.[0];
    if (!tr) return { ok: false };
    const xover = Number($("v22SubXover")?.value ?? 100);
    let slot = (tr.inserts || []).find((i) => i.type === "sub80bus");
    if (!slot) slot = tr.addInsert("sub80bus");
    slot?.processor?.setParams?.({ crossoverHz: xover, monoSub: true, bypass: false });
    setStatus(`Engaged Sub-80 Mono Maker on "${tr.name}" at ${xover} Hz.`);
    return { ok: true, slotId: slot?.id || null };
  }

  $("v22SubXover")?.addEventListener("input", () => {
    if ($("v22SubXoverVal")) $("v22SubXoverVal").textContent = $("v22SubXover").value + " Hz";
  });
  $("btnV22AnalyzePhaseSub")?.addEventListener("click", () => { analyzePhaseSub().catch((e) => setStatus("Error: " + e.message)); });
  $("btnV22EngageMonoSub")?.addEventListener("click", engageMonoSub);

  const apiObj = { analyzePhaseSub, engageMonoSub };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.phaseSub = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountPhaseSubPanel, 0);
