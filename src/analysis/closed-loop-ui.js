/**
 * AetherMix Pro v1.4 — Closed-Loop Mastering Assistant UI (CL-1 / CL-2 / CL-3)
 *
 * Dark FabFilter/iZotope-style physics-driven mastering panel mounted inside Analysis Lab:
 *   - Target selector: Spotify (-14), Apple Music (-16), Club (-8.5),
 *     Modern Electronic (Golden Curve), Audiophile Acoustic (Golden Curve), or Loaded Reference.
 *   - Runs offline render -> runClosedLoopMaster -> displays Before/After physics telemetry
 *     (LUFS, 4x True Peak, Crest Factor, Stereo Correlation, Bass-Mono Correlation) and the
 *     deterministic specialist cassette (EQ / Dynamics / Stereo / Loudness moves).
 *   - Apply Chain button writes the converged parameters directly into the live master chain.
 */

import {
  MASTERING_TARGETS,
  MASTER_EQ_BANDS,
  buildTargetFromReference,
  runClosedLoopMaster,
} from "./closed-loop-master.js";

import { getClosedLoopLive } from "../closed-loop-live.js";
import { isNeutralClosedLoopChain } from "../dsp/closed-loop-stream.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function fmtDb(v, signed = false) {
  if (!Number.isFinite(v)) return "--";
  const sign = signed && v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)} dB`;
}

/**
 * Mount the Closed-Loop Mastering Assistant UI into a container element.
 * @param {HTMLElement} host
 * @param {{ engine: any, setStatus: Function, syncUIFromEngine: Function, reference?: any }} deps
 */
export function mountClosedLoopUI(host, deps) {
  const { engine, setStatus, syncUIFromEngine, reference } = deps;
  let lastResult = null;
  let runSnapshot = null;

  // The assistant analyses the output of the existing master chain, so its
  // corrections are applied on top of the settings present during the render.
  function masterSnapshot() {
    const state = {};
    for (const key of ["masterEQ", "masterSaturator", "masterMultiband", "masterImager", "masterLimiter"]) {
      const fx = engine && engine[key];
      state[key] = fx && typeof fx.getState === "function" ? fx.getState() : null;
    }
    state.masterVolumeDb = engine ? engine.masterVolumeDb : null;
    state.tracks = engine && engine.tracks ? engine.tracks.length : 0;
    if (engine && engine.masterDsp) state.masterDsp = engine.masterDsp.getState();
    state.closedLoop = engine && engine.closedLoopMaster ? engine.closedLoopMaster.getState() : [];
    return JSON.stringify(state);
  }

  host.innerHTML = [
    '<div class="an-toolbar">',
    '<label class="an-sub" for="clTargetSelect">Target:</label>',
    '<select id="clTargetSelect">',
    '<option value="spotify">Spotify Streaming (-14 LUFS)</option>',
    '<option value="apple_music">Apple Music (-16 LUFS)</option>',
    '<option value="club">Club / DJ Master (-8.5 LUFS)</option>',
    '<option value="modern_electronic">Modern Electronic (Golden Curve -9 LUFS)</option>',
    '<option value="audiophile_acoustic">Audiophile Acoustic (Golden Curve -14 LUFS)</option>',
    '<option value="reference">Loaded Reference (Level-Invariant)</option>',
    "</select>",
    '<label class="an-sub" for="clMaxIter">Max Passes:</label>',
    '<select id="clMaxIter">',
    '<option value="4">4</option>',
    '<option value="6" selected>6</option>',
    '<option value="8">8</option>',
    "</select>",
    '<button id="btnClRun" class="primary">Run Closed-Loop Master</button>',
    '<button id="btnClApply" disabled>Apply Converged Chain</button>',
    '<span class="an-sub" id="clStatusText">Physics-scored iterative mastering (EQ / Dynamics / Stereo / Loudness).</span>',
    "</div>",
    '<div id="clMetricsGrid" class="cl-metrics-grid"></div>',
    '<div id="clCassetteList" class="cl-cassette-list"><div class="an-sub">Load or generate a mix, choose a target, and click Run Closed-Loop Master.</div></div>',
  ].join("");

  const elTarget = host.querySelector("#clTargetSelect");
  const elMaxIter = host.querySelector("#clMaxIter");
  const btnRun = host.querySelector("#btnClRun");
  const btnApply = host.querySelector("#btnClApply");
  const elStatus = host.querySelector("#clStatusText");
  const elMetrics = host.querySelector("#clMetricsGrid");
  const elCassette = host.querySelector("#clCassetteList");

  function renderResult(res) {
    const init = res.initialMetrics;
    const fin = res.finalMetrics;
    const badge = res.converged
      ? '<span class="cl-badge cl-badge-ok">CONVERGED</span>'
      : '<span class="cl-badge cl-badge-warn">BOUNDED STOP</span>';

    const metricCard = (label, before, after, unit = "") =>
      `<div class="cl-metric-card"><div class="cl-metric-label">${esc(label)}</div>`
      + `<div class="cl-metric-vals"><span class="cl-before">${esc(before)}${unit}</span>`
      + `<span class="cl-arrow">→</span><span class="cl-after">${esc(after)}${unit}</span></div></div>`;

    elMetrics.innerHTML = [
      `<div class="cl-metric-card"><div class="cl-metric-label">Status (${res.iterations.length} pass${res.iterations.length === 1 ? "" : "es"})</div><div class="cl-metric-vals">${badge}</div></div>`,
      metricCard("Integrated LUFS", init.lufs.toFixed(1), fin.lufs.toFixed(1), " LUFS"),
      metricCard("4× True Peak", init.truePeakDb.toFixed(2), fin.truePeakDb.toFixed(2), " dBTP"),
      metricCard("Crest Factor", init.crestDb.toFixed(1), fin.crestDb.toFixed(1), " dB"),
      metricCard("Stereo Corr", init.correlation.toFixed(2), fin.correlation.toFixed(2)),
      metricCard("Bass Corr (<120Hz)", init.bassCorrelation.toFixed(2), fin.bassCorrelation.toFixed(2)),
    ].join("");

    if (res.iterations.length === 0) {
      elCassette.innerHTML = '<div class="an-sub">Mix already lands inside target tolerance — zero edits needed.</div>';
      return;
    }

    elCassette.innerHTML = res.iterations.map((it) =>
      `<div class="cl-step-row">`
      + `<span class="cl-step-num">#${it.iteration}</span>`
      + `<span class="cl-spec-pill cl-spec-${it.specialist.toLowerCase()}">${esc(it.specialist)}</span>`
      + `<span class="cl-step-reason">${esc(it.reason)}</span>`
      + `<span class="cl-step-err">Err ${it.beforeError.toFixed(2)} → ${it.afterError.toFixed(2)}</span>`
      + `</div>`
    ).join("");
  }

  btnRun.addEventListener("click", async () => {
    if (!engine || !engine.tracks || engine.tracks.length === 0) {
      elStatus.textContent = "Add a track or load the demo first.";
      return;
    }
    btnRun.disabled = true;
    btnApply.disabled = true;
    lastResult = null;
    elStatus.textContent = "Rendering source mix offline & running closed-loop passes...";
    try {
      const beforeRender = masterSnapshot();
      const rendered = await engine.renderOffline(48000);
      let target = MASTERING_TARGETS[elTarget.value] || MASTERING_TARGETS.spotify;
      if (elTarget.value === "reference") {
        const refBuf = reference && typeof reference.getBuffer === "function" ? reference.getBuffer() : null;
        if (refBuf) {
          target = buildTargetFromReference(refBuf, { useReferenceLufs: true });
        } else {
          elStatus.textContent = "No reference track loaded; falling back to Spotify (-14 LUFS).";
          target = MASTERING_TARGETS.spotify;
        }
      }
      const maxIterations = Math.max(1, Math.min(10, parseInt(elMaxIter.value, 10) || 6));
      const res = runClosedLoopMaster(rendered, { target, maxIterations });
      if (engine.ctx && engine.masterGain && engine.mixMonitorGain) {
        await getClosedLoopLive(engine).ready;
      }
      lastResult = res;
      runSnapshot = beforeRender;
      renderResult(res);
      btnApply.disabled = false;
      elStatus.textContent = `Done in ${res.iterations.length} pass${res.iterations.length === 1 ? "" : "es"}: ${res.finalMetrics.lufs.toFixed(1)} LUFS, ${res.finalMetrics.truePeakDb.toFixed(2)} dBTP.`;
      if (typeof setStatus === "function") setStatus(`Closed-Loop Master: ${res.finalMetrics.lufs.toFixed(1)} LUFS (${res.iterations.length} passes)`);
    } catch (err) {
      elStatus.textContent = `Error: ${err && err.message ? err.message : String(err)}`;
    } finally {
      btnRun.disabled = false;
    }
  });

  btnApply.addEventListener("click", () => {
    if (!lastResult || !engine) return;
    try {
      if (runSnapshot !== masterSnapshot()) {
        throw new Error("Master settings changed after analysis. Run the assistant again before applying.");
      }
      const p = lastResult.chainParams;
      if (!isNeutralClosedLoopChain(p)) {
        const stage = engine.closedLoopMaster;
        if (!stage || !stage.node) {
          throw new Error("The final mastering processor is not available. Run the assistant again.");
        }
        if (stage.stages.length >= 32) {
          throw new Error("The maximum number of closed-loop corrections has been reached. Undo a previous correction or restore an earlier session.");
        }
        const stages = stage.getState();
        stages.push(JSON.parse(JSON.stringify(p)));
        stage.setState(stages);
      }
      lastResult = null;
      btnApply.disabled = true;
      if (typeof syncUIFromEngine === "function") syncUIFromEngine();
      elStatus.textContent = "Applied calculated closed-loop parameters to the final master output. Run the assistant again to calculate further changes.";
      if (typeof setStatus === "function") setStatus("Applied Closed-Loop Master chain settings.");
    } catch (err) {
      elStatus.textContent = "Could not apply closed-loop parameters: " + (err && err.message ? err.message : String(err));
    }
  });
}
