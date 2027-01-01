/**
 * AetherMix Pro v1.6 — UI for Automatic Plugin Delay Compensation (#89)
 * & BP-2 Sub-Sample Phase Alignment.
 */

import { engine, hooks } from "./ui.js";
import { computeSessionPdcPlan, alignTrackBufferSubsample } from "./pdc.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".pdc-panel .pdc-top { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 10px; font-size: 12px; color: #b8c7dc; }",
  ".pdc-panel .pdc-pill { background: #0e1420; border: 1px solid #263248; border-radius: 5px; padding: 3px 8px; font-variant-numeric: tabular-nums; color: #00d2ff; }",
  ".pdc-panel .pdc-table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-bottom: 10px; }",
  ".pdc-panel .pdc-table th, .pdc-panel .pdc-table td { text-align: left; padding: 4px 8px; border-bottom: 1px solid #1e2636; }",
  ".pdc-panel .pdc-table th { color: #7e90aa; font-weight: 500; }",
  ".pdc-panel .pdc-align-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 8px; border-top: 1px solid #1f2838; font-size: 11.5px; color: #9aa8bd; }",
  ".pdc-panel .pdc-align-row select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; font-size: 11.5px; padding: 3px 6px; }"
].join("\n");

const alignOriginals = new Map();
const resHolder = { v: null };

function injectStyles() {
  if ($("pdcStyles")) return;
  const s = document.createElement("style");
  s.id = "pdcStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function renderPdc() {
  const plan = computeSessionPdcPlan(engine);
  const badge = $("pdcReadout");
  if (badge) {
    badge.textContent = "Bus: " + plan.maxBusLatencySamples + " smp | Master: " + plan.masterLatencySamples +
      " smp | Total: " + plan.totalSessionLatencySamples + " smp (" + plan.totalSessionLatencyMs.toFixed(2) + " ms)";
  }
  const toggle = $("pdcToggle");
  if (toggle) toggle.checked = plan.enabled;

  const tbody = $("pdcTableBody");
  if (tbody) {
    if (!engine.tracks || engine.tracks.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted-label">No tracks loaded.</td></tr>';
    } else {
      tbody.innerHTML = engine.tracks.map((tr) => {
        const e = plan.tracks.get(tr.id) || { insertLatencySamples: 0, groupLatencySamples: 0, compensationSamples: 0 };
        return "<tr><td>" + tr.name + "</td><td>" + e.insertLatencySamples + " smp</td><td>" +
          e.groupLatencySamples + " smp</td><td>" + e.compensationSamples + " smp</td></tr>";
      }).join("");
    }
  }

  const refSel = $("pdcRefTrack");
  const tgtSel = $("pdcTgtTrack");
  if (refSel && tgtSel) {
    const prevR = refSel.value, prevT = tgtSel.value;
    const opts = (engine.tracks || []).map((t) => '<option value="' + t.id + '">' + t.name + "</option>").join("");
    refSel.innerHTML = opts || '<option value="">(No tracks)</option>';
    tgtSel.innerHTML = opts || '<option value="">(No tracks)</option>';
    if (prevR && engine.tracks.some((t) => t.id === prevR)) refSel.value = prevR;
    else if (engine.tracks.length > 0) refSel.value = engine.tracks[0].id;
    if (prevT && engine.tracks.some((t) => t.id === prevT)) tgtSel.value = prevT;
    else if (engine.tracks.length > 1) tgtSel.value = engine.tracks[1].id;
    const revBtn = $("btnPdcAlignRevert");
    if (revBtn) revBtn.disabled = !alignOriginals.has(tgtSel.value);
  }
}

function buildPanel() {
  if ($("pdcPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const section = document.createElement("section");
  section.className = "panel pdc-panel";
  section.id = "pdcPanel";
  section.innerHTML =
    '<div class="panel-header">' +
    '<h2>Plugin Delay Compensation &amp; Phase Alignment <span class="muted-label">(#89 PDC + BP-2)</span></h2>' +
    '<span class="muted-label">Automatic sample-accurate bus alignment &amp; 0.1-sample Lagrange phase lock</span>' +
    "</div>" +
    '<div class="pdc-top">' +
    '<label class="inline-check"><input type="checkbox" id="pdcToggle" checked> Auto PDC Enabled</label>' +
    '<span class="pdc-pill" id="pdcReadout">Bus: 0 smp | Master: 0 smp | Total: 0 smp (0.00 ms)</span>' +
    '<button id="btnPdcRefresh">Recalculate PDC</button>' +
    "</div>" +
    '<table class="pdc-table"><thead><tr><th>Track</th><th>Insert Latency</th><th>Bus Latency</th><th>PDC Delay Added</th></tr></thead>' +
    '<tbody id="pdcTableBody"></tbody></table>' +
    '<div class="pdc-align-row">' +
    '<strong>BP-2 Sub-Sample Align:</strong>' +
    '<label>Ref <select id="pdcRefTrack"></select></label>' +
    '<label>Target <select id="pdcTgtTrack"></select></label>' +
    '<button id="btnPdcAlign" class="primary">Align Phase (BP-2)</button>' +
    '<button id="btnPdcAlignRevert" disabled>Revert</button>' +
    '<span id="pdcAlignStatus" class="muted-label">Ready</span>' +
    "</div>";

  mainCol.appendChild(section);
  renderPdc();

  $("pdcToggle")?.addEventListener("change", (e) => {
    engine.setPdcEnabled(e.target.checked);
    renderPdc();
  });
  $("btnPdcRefresh")?.addEventListener("click", () => {
    engine.setPdcEnabled(engine.pdcEnabled);
    renderPdc();
  });
  $("pdcTgtTrack")?.addEventListener("change", () => {
    const revBtn = $("btnPdcAlignRevert");
    if (revBtn) revBtn.disabled = !alignOriginals.has($("pdcTgtTrack").value);
  });
  $("btnPdcAlign")?.addEventListener("click", () => {
    const refId = $("pdcRefTrack")?.value;
    const tgtId = $("pdcTgtTrack")?.value;
    const tgt = engine.tracks.find((t) => t.id === tgtId);
    if (tgt && tgt.buffer && !alignOriginals.has(tgtId)) {
      alignOriginals.set(tgtId, tgt.buffer);
    }
    const run = () => alignTrackBufferSubsample(engine, tgtId, refId, 512);
    const res = hooks.commitAction ? (hooks.commitAction("BP-2 sub-sample phase align", () => { resHolder.v = run(); }), resHolder.v) : run();
    if (res && res.ok) {
      if ($("pdcAlignStatus")) {
        $("pdcAlignStatus").textContent = "Shifted " + res.appliedShiftSamples.toFixed(2) + " smp (" +
          (-res.detectedDelayMs).toFixed(3) + " ms, r=" + res.correlation.toFixed(3) + ")";
      }
      if ($("btnPdcAlignRevert")) $("btnPdcAlignRevert").disabled = !alignOriginals.has(tgtId);
    } else if ($("pdcAlignStatus")) {
      $("pdcAlignStatus").textContent = (res && res.error) || "Alignment failed.";
    }
  });
  $("btnPdcAlignRevert")?.addEventListener("click", () => {
    const tgtId = $("pdcTgtTrack")?.value;
    const tgt = engine.tracks.find((t) => t.id === tgtId);
    if (tgt && alignOriginals.has(tgtId)) {
      tgt.buffer = alignOriginals.get(tgtId);
      alignOriginals.delete(tgtId);
      engine._notify();
      if ($("pdcAlignStatus")) $("pdcAlignStatus").textContent = "Reverted phase alignment.";
      if ($("btnPdcAlignRevert")) $("btnPdcAlignRevert").disabled = true;
    }
  });
}

function boot() {
  injectStyles();
  buildPanel();
  engine.onChange(() => renderPdc());

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.pdc = {
      getPlan: () => computeSessionPdcPlan(engine),
      setEnabled: (v) => { engine.setPdcEnabled(v); renderPdc(); },
      alignTrack: (tgtId, refId) => alignTrackBufferSubsample(engine, tgtId, refId, 512),
      refresh: renderPdc,
    };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
