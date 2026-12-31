/**
 * AetherMix Pro v1.3 (analysis stream) — Analysis Lab panel.
 *
 * Adds a full-width panel under the workspace with five views:
 *   Spectrogram   offline STFT colormap of master / reference / tracks, plus live scrolling mode
 *   Track Report  whole-file analysis table (loudness, dynamics, spectrum, stereo, faults, tempo)
 *   Masking       track-vs-track masking matrix, conflict ranges and suggested cuts
 *   Smart Assistant ranked, explained suggestions with Apply, plus Mastering Assistant mode
 *   References    loudness-matched multi-reference averaging and a difference report
 *
 * Heavy jobs run in the analysis Web Worker. The panel builds its own DOM and loads its own
 * stylesheet, so the shared index.html and styles.css stay untouched.
 */

import { AnalysisWorkerClient } from "./worker-client.js";
import { SpectrogramView, COLORMAP_NAMES } from "./spectrogram.js";
import { buildSmartSuggestions, proposeMasterChain, PLATFORM_TARGETS } from "./smart-assistant.js";
import { applySmartActions, describeActions } from "./apply-actions.js";
import { GENRE_TARGETS } from "../assistant.js";
import { normalizeCurve } from "../analysis.js";
import {
  MultiReferenceSet,
  differenceReport,
  ReferenceStore,
  encodeReferenceRecord,
  decodeReferenceRecord,
  AUTOSAVE_REF_KEY
} from "./reference-plus.js";
import { formatHz } from "./masking.js";
import { mountClosedLoopUI } from "./closed-loop-ui.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const f1 = (v, d = 1) => (Number.isFinite(v) && v > -99 ? v.toFixed(d) : "–");
const signed = (v, d = 1) => (Number.isFinite(v) ? (v >= 0 ? "+" : "") + v.toFixed(d) : "–");

function loadStylesheet() {
  if (document.querySelector("link[data-analysis-css]")) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./analysis.css", import.meta.url).href;
  link.dataset.analysisCss = "1";
  document.head.appendChild(link);
}

function buildPanelDom() {
  const section = document.createElement("section");
  section.className = "panel an-panel";
  section.id = "analysisLabPanel";
  section.innerHTML = [
    '<div class="panel-header"><h2>Analysis Lab <span class="an-badge" id="anWorkerBadge"></span></h2>',
    '<span class="an-badge" id="anRefPersistBadge"></span></div>',
    '<div class="an-tabs" id="anTabs">',
    '<button data-an-tab="spectro" class="active-on">Spectrogram</button>',
    '<button data-an-tab="report">Track Report</button>',
    '<button data-an-tab="masking">Masking</button>',
    '<button data-an-tab="smart">Smart Assistant</button>',
    '<button data-an-tab="refs">References</button>',
    '<button data-an-tab="closedloop">Closed-Loop Master</button>',
    "</div>",
    '<div class="an-progress"><i id="anProgressBar"></i></div>',

    '<div class="an-view active" data-an-view="spectro">',
    '<div class="an-toolbar">',
    '<label>Source <select id="anSpecSource"><option value="master">Master (offline render)</option><option value="reference">Reference</option><option value="live">Live (monitor bus)</option></select></label>',
    '<label>Colormap <select id="anSpecColormap"></select></label>',
    '<label>FFT <select id="anSpecFft"><option>2048</option><option selected>4096</option><option>8192</option></select></label>',
    '<button id="btnAnSpectrogram" class="primary">Render Spectrogram</button>',
    '<span class="an-sub" id="anSpecInfo"></span>',
    "</div>",
    '<canvas id="anSpectrogramCanvas" class="an-canvas" width="1100" height="300"></canvas>',
    "</div>",

    '<div class="an-view" data-an-view="report">',
    '<div class="an-toolbar"><button id="btnAnAnalyze" class="primary">Analyze Session</button>',
    '<span class="an-sub" id="anReportInfo">Whole-file analysis of each track stem and the master render.</span></div>',
    '<div class="an-scroll" id="anReportTable"><div class="an-sub">No analysis yet.</div></div>',
    '<div class="an-grid-2" style="margin-top:10px">',
    '<div><div class="an-sub">Loudness history (short-term LUFS) — <select id="anHistoryTarget"></select></div><canvas id="anLoudnessCanvas" class="an-canvas" width="540" height="170"></canvas></div>',
    '<div><div class="an-sub">Stereo width per critical band (side/mid dB) — <select id="anWidthTarget"></select></div><canvas id="anWidthCanvas" class="an-canvas" width="540" height="170"></canvas></div>',
    "</div></div>",

    '<div class="an-view" data-an-view="masking">',
    '<div class="an-toolbar"><button id="btnAnMasking" class="primary">Detect Masking</button>',
    '<label>Scale <select id="anMaskScale"><option value="bark">Bark (24 bands)</option><option value="erb">ERB (40 bands)</option></select></label>',
    '<span class="an-sub" id="anMaskInfo">Click a matrix cell to inspect a pair.</span></div>',
    '<div class="an-grid-2"><div class="an-scroll" id="anMaskMatrix"></div>',
    '<div><canvas id="anMaskCanvas" class="an-canvas" width="540" height="200"></canvas><div id="anMaskDetails" class="an-sub"></div></div></div>',
    '<div id="anMaskRest" class="an-sub"></div>',
    "</div>",

    '<div class="an-view" data-an-view="smart">',
    '<div class="an-toolbar">',
    '<label>Genre <select id="anSmartGenre"></select></label>',
    '<label>Platform <select id="anSmartPlatform"></select></label>',
    '<button id="btnAnSmart" class="primary">Smart Analyze</button>',
    '<button id="btnAnMastering">Mastering Assistant</button>',
    '<button id="btnAnApplyChain" disabled>Apply Proposed Chain</button>',
    '<span class="an-sub" id="anSmartInfo"></span>',
    "</div>",
    '<div id="anChainProposal" class="an-sub"></div>',
    '<div class="an-cards" id="anSmartCards"><div class="an-sub">Run Smart Analyze to get ranked suggestions.</div></div>',
    "</div>",

    '<div class="an-view" data-an-view="refs">',
    '<div class="an-toolbar">',
    '<button id="btnAnRefAdd">Add Reference(s)</button>',
    '<input type="file" id="anRefFiles" accept="audio/*" multiple hidden />',
    '<button id="btnAnRefUsePrimary">Add Loaded Reference</button>',
    '<button id="btnAnRefCompare" class="primary">Compare Mix to References</button>',
    '<button id="btnAnRefClear">Clear</button>',
    '<span class="an-sub" id="anRefInfo">References are loudness-matched before averaging.</span>',
    "</div>",
    '<div class="an-ref-list" id="anRefList"></div>',
    '<div class="an-grid-2"><canvas id="anRefDiffCanvas" class="an-canvas" width="540" height="200"></canvas>',
    '<div class="an-scroll" id="anRefReport"><div class="an-sub">No comparison yet.</div></div></div>',
    "</div>"
  ].join("");
  const clView = document.createElement("div");
  clView.className = "an-view";
  clView.dataset.anView = "closedloop";
  clView.id = "anClosedLoopHost";
  section.appendChild(clView);
  return section;
}

/**
 * Initialise the Analysis Lab.
 * @param {object} ui exports from ui.js
 * @param {object} panels objects created by panels.js: { history, reference, storage }
 */
export function initAnalysisLab(ui, panels) {
  const { engine, syncUIFromEngine, setStatus, ensureAnalyzer } = ui;
  const history = panels.history;
  const reference = panels.reference;
  loadStylesheet();

  const panel = buildPanelDom();
  const workspace = document.querySelector(".workspace") || document.body;
  workspace.appendChild(panel);
  const clHost = panel.querySelector("#anClosedLoopHost");
  if (clHost) mountClosedLoopUI(clHost, { engine, setStatus, syncUIFromEngine, reference });
  const $ = (id) => document.getElementById(id);

  const client = new AnalysisWorkerClient();
  const specView = new SpectrogramView($("anSpectrogramCanvas"));
  const multiRefs = new MultiReferenceSet();
  const refStore = new ReferenceStore();

  const state = {
    analysis: null,
    masking: null,
    suggestions: [],
    proposal: null,
    selectedPair: 0,
    stems: [],
    masterBuffer: null,
    refReport: null,
    liveRaf: 0,
    spectrograms: {}
  };

  const progress = (p) => { $("anProgressBar").style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + "%"; };
  const updateWorkerBadge = () => {
    client._ensureWorker();
    $("anWorkerBadge").textContent = client.mode === "worker" ? "· Web Worker" : "· main thread";
  };
  updateWorkerBadge();

  /* ---------------- Tabs ---------------- */
  $("anTabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-an-tab]");
    if (!btn) return;
    panel.querySelectorAll("[data-an-tab]").forEach((b) => b.classList.toggle("active-on", b === btn));
    panel.querySelectorAll("[data-an-view]").forEach((v) => v.classList.toggle("active", v.dataset.anView === btn.dataset.anTab));
    if (btn.dataset.anTab === "spectro" && specView.spec && !specView.live) specView.draw();
  });

  for (const name of COLORMAP_NAMES) {
    const o = document.createElement("option");
    o.value = name; o.textContent = name[0].toUpperCase() + name.slice(1);
    $("anSpecColormap").appendChild(o);
  }
  for (const [key, g] of Object.entries(GENRE_TARGETS)) {
    const o = document.createElement("option");
    o.value = key; o.textContent = g.name;
    $("anSmartGenre").appendChild(o);
  }
  $("anSmartGenre").value = "streaming";
  for (const [key, p] of Object.entries(PLATFORM_TARGETS)) {
    const o = document.createElement("option");
    o.value = key; o.textContent = p.name + " (" + p.lufs + " LUFS)";
    $("anSmartPlatform").appendChild(o);
  }

  /* ---------------- Rendering helpers ---------------- */

  /** Render each track post-fader (stem) and the master. Muted tracks are skipped. */
  async function renderStemsAndMaster() {
    if (!engine.tracks.length) throw new Error("Load tracks or the Demo Session first.");
    ensureAnalyzer();
    const anySolo = engine.tracks.some((t) => t.solo);
    const stems = [];
    for (const t of engine.tracks) {
      const audible = anySolo ? t.solo : !t.mute;
      if (!t.buffer) continue;
      let buf = t.buffer;
      try { buf = await engine.renderStemOffline(t, { includeSends: false }); } catch { buf = t.buffer; }
      stems.push({ id: t.id, name: t.name, buffer: buf, active: audible, gainDb: 0 });
    }
    const master = await engine.renderOffline();
    state.stems = stems;
    state.masterBuffer = master;
    return { stems, master };
  }

  async function runSessionAnalysis() {
    const { stems, master } = await renderStemsAndMaster();
    progress(0.1);
    const res = await client.analyzeSession(stems, master, (p) => progress(0.1 + 0.85 * p));
    state.analysis = res;
    progress(1);
    renderReport();
    return res;
  }

  /* ---------------- Spectrogram ---------------- */

  let liveAnalyser = null;
  let liveData = null;
  function ensureLiveAnalyser() {
    if (liveAnalyser || !engine.monitorBus) return liveAnalyser;
    liveAnalyser = engine.ctx.createAnalyser();
    liveAnalyser.fftSize = 4096;
    liveAnalyser.smoothingTimeConstant = 0.3;
    engine.monitorBus.connect(liveAnalyser);
    liveData = new Float32Array(liveAnalyser.frequencyBinCount);
    return liveAnalyser;
  }

  function stopLive() {
    if (state.liveRaf) cancelAnimationFrame(state.liveRaf);
    state.liveRaf = 0;
    if (specView.live) specView.live = false;
  }

  function startLive() {
    ensureAnalyzer();
    const an = ensureLiveAnalyser();
    if (!an) return;
    specView.startLive(engine.monitorSource === "B" ? "Reference (B)" : "Master");
    const tick = () => {
      if ($("anSpecSource").value !== "live") { stopLive(); return; }
      an.getFloatFrequencyData(liveData);
      specView.label = engine.monitorSource === "B" ? "Reference (B)" : "Master";
      specView.pushLiveFrame(liveData, engine.ctx.sampleRate);
      state.liveRaf = requestAnimationFrame(tick);
    };
    state.liveRaf = requestAnimationFrame(tick);
  }

  async function renderSpectrogram() {
    const source = $("anSpecSource").value;
    stopLive();
    if (source === "live") {
      startLive();
      $("anSpecInfo").textContent = "Live scrolling spectrogram of the monitor bus (follows A/B).";
      return;
    }
    let buf;
    let label;
    if (source === "reference") {
      if (!reference.buffer) { setStatus("Load a reference track first."); return; }
      buf = reference.buffer;
      label = "Reference: " + reference.name;
    } else {
      if (!engine.tracks.length) { setStatus("Load tracks or the Demo Session first."); return; }
      ensureAnalyzer();
      buf = state.masterBuffer && state.masterFresh ? state.masterBuffer : await engine.renderOffline();
      label = "Master";
    }
    $("anSpecInfo").textContent = "Computing STFT…";
    progress(0.2);
    const spec = await client.spectrogram(buf, { fftSize: Number($("anSpecFft").value) || 4096, columns: 1000, rows: 256 });
    progress(1);
    state.spectrograms[source] = spec;
    specView.setColormap($("anSpecColormap").value);
    specView.setSpectrogram(spec, label);
    $("anSpecInfo").textContent = label + ": " + spec.columns + " frames × " + spec.rows + " log-frequency rows, FFT " +
      spec.fftSize + ", hop " + spec.hop + " samples, " + (client.mode === "worker" ? "worker " : "") + client.lastElapsedMs + " ms.";
  }

  $("btnAnSpectrogram").addEventListener("click", () => renderSpectrogram().catch((err) => setStatus("Spectrogram failed: " + err.message)));
  $("anSpecSource").addEventListener("change", () => renderSpectrogram().catch((err) => setStatus("Spectrogram failed: " + err.message)));
  $("anSpecColormap").addEventListener("change", (e) => specView.setColormap(e.target.value));
  specView.draw();

  /* ---------------- Track report ---------------- */

  function reportRows() {
    if (!state.analysis) return [];
    return [...state.analysis.tracks, ...(state.analysis.master ? [state.analysis.master] : [])];
  }

  function renderReport() {
    const rows = reportRows();
    if (!rows.length) return;
    const head = ["Signal", "LUFS-I", "LRA", "TP dBTP", "RMS", "Crest", "PLR", "PSR min", "Centroid", "Tilt", "Flatness",
      "Corr", "Low end", "Clip", "ISP", "DC", "BPM", "Onsets"];
    const html = ['<table class="an-table"><thead><tr>' + head.map((h) => "<th>" + h + "</th>").join("") + "</tr></thead><tbody>"];
    for (const r of rows) {
      const low = r.stereo.lowEnd;
      const clip = r.faults.clipping.clippedSamples;
      html.push('<tr class="' + (r.role === "master" ? "an-master" : "") + '">' +
        "<td>" + esc(r.name) + "</td>" +
        "<td>" + f1(r.loudness.integratedLUFS) + "</td>" +
        "<td>" + f1(r.loudness.lraLU) + "</td>" +
        '<td class="' + (r.levels.truePeakDb > -1 ? "an-warn" : "") + '">' + f1(r.levels.truePeakDb) + "</td>" +
        "<td>" + f1(r.levels.rmsDb) + "</td>" +
        "<td>" + f1(r.levels.crestDb) + "</td>" +
        "<td>" + f1(r.levels.plrDb) + "</td>" +
        "<td>" + f1(r.levels.minPsrDb) + "</td>" +
        "<td>" + Math.round(r.spectrum.centroidHz) + " Hz</td>" +
        "<td>" + f1(r.spectrum.tiltDbPerOct) + "</td>" +
        "<td>" + r.spectrum.flatness.toFixed(3) + "</td>" +
        "<td>" + f1(r.stereo.correlation, 2) + "</td>" +
        '<td class="' + (low && !low.mono && low.verdict !== "mono-compatible" ? "an-warn" : "") + '">' + (low && !low.mono ? f1(low.lowSideMidDb) + " dB" : "mono") + "</td>" +
        '<td class="' + (clip ? "an-bad" : "") + '">' + clip + "</td>" +
        "<td>" + r.faults.interSampleOvers + "</td>" +
        '<td class="' + (r.faults.dcOffset.maxAbs > 0.005 ? "an-warn" : "") + '">' + r.faults.dcOffset.maxAbs.toFixed(4) + "</td>" +
        "<td>" + (r.rhythm && r.rhythm.bpm ? r.rhythm.bpm.toFixed(1) : "–") + "</td>" +
        "<td>" + (r.rhythm ? r.rhythm.onsetCount : "–") + "</td>" +
        "</tr>");
    }
    html.push("</tbody></table>");
    $("anReportTable").innerHTML = html.join("");
    for (const selId of ["anHistoryTarget", "anWidthTarget"]) {
      const sel = $(selId);
      const keep = sel.value;
      sel.innerHTML = rows.map((r, i) => '<option value="' + i + '">' + esc(r.name) + "</option>").join("");
      sel.value = keep && Number(keep) < rows.length ? keep : String(rows.length - 1);
    }
    drawLoudnessHistory();
    drawWidthBands();
    const m = state.analysis.master;
    $("anReportInfo").textContent = rows.length + " signals analysed" + (m && m.rhythm ? " · master tempo ≈ " + m.rhythm.bpm.toFixed(1) + " BPM" : "") +
      " · " + (client.mode === "worker" ? "Web Worker" : "main thread") + " " + client.lastElapsedMs + " ms";
  }

  function prepCanvas(id) {
    const canvas = $(id);
    const c = canvas.getContext("2d");
    c.fillStyle = "#070a10";
    c.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, c, w: canvas.width, h: canvas.height };
  }

  function drawLoudnessHistory() {
    const rows = reportRows();
    const r = rows[Number($("anHistoryTarget").value) || 0];
    const { c, w, h } = prepCanvas("anLoudnessCanvas");
    if (!r) return;
    const hist = r.loudness.history;
    const top = 0, bottom = -48;
    const y = (v) => 8 + ((top - Math.max(bottom, v)) / (top - bottom)) * (h - 24);
    c.strokeStyle = "rgba(255,255,255,0.06)";
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    for (let db = 0; db >= bottom; db -= 12) {
      c.beginPath(); c.moveTo(30, y(db)); c.lineTo(w, y(db)); c.stroke();
      c.fillText(String(db), 4, y(db) + 3);
    }
    const dur = Math.max(0.001, hist.times[hist.times.length - 1] || 1);
    const plot = (arr, color, width) => {
      c.beginPath();
      arr.forEach((v, i) => {
        const x = 30 + (hist.times[i] / dur) * (w - 36);
        if (i === 0) c.moveTo(x, y(v)); else c.lineTo(x, y(v));
      });
      c.strokeStyle = color; c.lineWidth = width; c.stroke();
    };
    plot(hist.momentary, "rgba(0,210,255,0.45)", 1);
    plot(hist.shortTerm, "#00d2ff", 1.8);
    if (r.loudness.integratedLUFS > -69) {
      c.setLineDash([4, 3]);
      c.strokeStyle = "#ff9f1c";
      c.beginPath(); c.moveTo(30, y(r.loudness.integratedLUFS)); c.lineTo(w, y(r.loudness.integratedLUFS)); c.stroke();
      c.setLineDash([]);
      c.fillStyle = "#ff9f1c";
      c.fillText("I " + r.loudness.integratedLUFS.toFixed(1), w - 52, y(r.loudness.integratedLUFS) - 3);
    }
  }

  function drawWidthBands() {
    const rows = reportRows();
    const r = rows[Number($("anWidthTarget").value) || 0];
    const { c, w, h } = prepCanvas("anWidthCanvas");
    if (!r) return;
    const bands = r.stereo.widthPerBand;
    const bw = (w - 36) / bands.length;
    const y = (db) => 8 + ((12 - Math.max(-36, Math.min(12, db))) / 48) * (h - 26);
    c.strokeStyle = "rgba(255,255,255,0.15)";
    c.beginPath(); c.moveTo(30, y(0)); c.lineTo(w, y(0)); c.stroke();
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    for (const db of [12, 0, -12, -24, -36]) c.fillText(String(db), 4, y(db) + 3);
    bands.forEach((b, i) => {
      const x = 32 + i * bw;
      const yy = y(b.sideMidDb);
      const y0 = y(Math.min(0, -36));
      const low = b.hi <= 150;
      c.fillStyle = low ? (b.sideMidDb > -9 ? "#ff4d6d" : "#2ee59d") : "#7b61ff";
      c.fillRect(x, Math.min(yy, y(0)), Math.max(1, bw - 2), Math.abs(y(0) - yy));
      void y0;
      if (i % 4 === 0) { c.fillStyle = "#6c7a96"; c.fillText(b.center >= 1000 ? (b.center / 1000).toFixed(1) + "k" : String(b.center), x, h - 4); }
    });
  }

  $("anHistoryTarget").addEventListener("change", drawLoudnessHistory);
  $("anWidthTarget").addEventListener("change", drawWidthBands);
  $("btnAnAnalyze").addEventListener("click", async () => {
    setStatus("Analysis Lab: rendering stems and analysing…");
    try {
      await runSessionAnalysis();
      setStatus("Analysis Lab: whole-file analysis complete.");
    } catch (err) {
      setStatus("Analysis failed: " + err.message);
    }
  });

  /* ---------------- Masking ---------------- */

  async function runMasking() {
    const { stems } = await renderStemsAndMaster();
    progress(0.1);
    const res = await client.masking(stems.filter((s) => s.active), { scale: $("anMaskScale").value }, (p) => progress(0.1 + 0.8 * p));
    state.masking = res;
    state.selectedPair = 0;
    progress(1);
    renderMasking();
    return res;
  }

  function heatColor(v) {
    const t = Math.max(0, Math.min(1, v));
    const r = Math.round(20 + 220 * t);
    const g = Math.round(60 + 80 * (1 - t));
    const b = Math.round(120 * (1 - t) + 30);
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  function renderMasking() {
    const m = state.masking;
    if (!m) return;
    const names = m.tracks.map((t) => t.name);
    if (names.length < 2) {
      $("anMaskMatrix").innerHTML = '<div class="an-sub">Need at least two audible tracks to compare.</div>';
      return;
    }
    const html = ['<table class="an-matrix"><tr><th></th>' + names.map((n) => "<th>" + esc(n) + "</th>").join("") + "</tr>"];
    for (let i = 0; i < names.length; i++) {
      html.push("<tr><th>" + esc(names[i]) + "</th>");
      for (let j = 0; j < names.length; j++) {
        if (i === j) { html.push('<td class="an-sub">—</td>'); continue; }
        const pIdx = m.pairs.findIndex((p) => (p.a === m.tracks[i].id && p.b === m.tracks[j].id) || (p.b === m.tracks[i].id && p.a === m.tracks[j].id));
        html.push('<td class="cell' + (pIdx === state.selectedPair ? " sel" : "") + '" data-pair="' + pIdx + '" style="background:' +
          heatColor(m.matrix[i][j]) + '">' + Math.round(m.matrix[i][j] * 100) + "</td>");
      }
      html.push("</tr>");
    }
    html.push("</table>");
    $("anMaskMatrix").innerHTML = html.join("");
    $("anMaskMatrix").querySelectorAll("[data-pair]").forEach((td) => td.addEventListener("click", () => {
      state.selectedPair = Number(td.dataset.pair);
      renderMasking();
    }));
    drawMaskPair();
    const conflicts = m.pairs.reduce((s, p) => s + p.ranges.length, 0);
    $("anMaskInfo").textContent = m.pairs.length + " pair(s), " + conflicts + " conflict range(s) on the " + m.scale.toUpperCase() + " scale. Click a cell to inspect.";
    $("anMaskRest").innerHTML = (m.againstRest || []).map((x) =>
      "<div>" + esc(x.name) + ": " + Math.round(x.score * 100) + "% masked by the rest of the mix" +
      (x.hiddenBandsHz.length ? " — hidden around " + x.hiddenBandsHz.map(formatHz).join(", ") : "") + "</div>").join("");
  }

  function drawMaskPair() {
    const m = state.masking;
    const pair = m && m.pairs[state.selectedPair];
    const { c, w, h } = prepCanvas("anMaskCanvas");
    if (!pair) { $("anMaskDetails").textContent = ""; return; }
    const n = pair.overlap.length;
    const bw = (w - 34) / n;
    const ta = m.tracks.find((t) => t.id === pair.a);
    const tb = m.tracks.find((t) => t.id === pair.b);
    // Conflict ranges as background bands.
    for (const r of pair.ranges) {
      const x0 = 30 + r.startBand * bw;
      const x1 = 30 + (r.endBand + 1) * bw;
      c.fillStyle = "rgba(255,77,109,0.16)";
      c.fillRect(x0, 6, x1 - x0, h - 26);
    }
    const exMax = Math.max(...ta.excitation, ...tb.excitation);
    const yE = (db) => 8 + ((exMax + 3 - db) / 60) * (h - 30);
    const plot = (arr, color) => {
      c.beginPath();
      arr.forEach((v, i) => { const x = 30 + (i + 0.5) * bw; if (i === 0) c.moveTo(x, yE(v)); else c.lineTo(x, yE(v)); });
      c.strokeStyle = color; c.lineWidth = 1.6; c.stroke();
    };
    plot(ta.excitation, "#00d2ff");
    plot(tb.excitation, "#ff9f1c");
    pair.overlap.forEach((v, i) => {
      c.fillStyle = "rgba(255,255,255,0.55)";
      const bh = v * 40;
      c.fillRect(30 + i * bw + 1, h - 20 - bh, Math.max(1, bw - 2), bh);
    });
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    m.bandCenters.forEach((f, i) => {
      if (i % 3 === 0) c.fillText(f >= 1000 ? (f / 1000).toFixed(1) + "k" : String(f), 30 + i * bw, h - 6);
    });
    c.fillStyle = "#00d2ff"; c.fillText(pair.aName, w - 170, 16);
    c.fillStyle = "#ff9f1c"; c.fillText(pair.bName, w - 100, 16);
    c.fillStyle = "#ccc"; c.fillText("overlap", w - 45, 16);
    const lines = ['<b>' + esc(pair.aName) + " vs " + esc(pair.bName) + "</b> — masking score " + Math.round(pair.score * 100) + "%"];
    if (!pair.ranges.length) lines.push("<div>No significant conflicts.</div>");
    for (const s of pair.suggestions) {
      lines.push("<div>" + formatHz(s.loHz) + " – " + formatHz(s.hiHz) + ": " + esc(s.reason) + "</div>");
    }
    $("anMaskDetails").innerHTML = lines.join("");
  }

  $("btnAnMasking").addEventListener("click", async () => {
    setStatus("Analysis Lab: detecting masking between tracks…");
    try {
      const res = await runMasking();
      setStatus("Masking analysis: " + res.pairs.length + " track pair(s) compared.");
    } catch (err) {
      setStatus("Masking analysis failed: " + err.message);
    }
  });
  $("anMaskScale").addEventListener("change", () => { if (state.masking) $("btnAnMasking").click(); });

  /* ---------------- Smart assistant ---------------- */

  function currentMasterState() {
    return {
      limiter: engine.masterLimiter.getState(),
      eq: engine.masterEQ.getState()
    };
  }

  async function runSmart() {
    const analysis = await runSessionAnalysis();
    let masking = null;
    if (state.stems.filter((s) => s.active).length > 1) {
      masking = await client.masking(state.stems.filter((s) => s.active), { scale: "bark" });
      state.masking = masking;
      state.selectedPair = 0;
      renderMasking();
    }
    state.suggestions = buildSmartSuggestions(analysis, masking, {
      genre: $("anSmartGenre").value,
      platform: $("anSmartPlatform").value,
      masterState: currentMasterState()
    });
    renderSmartCards();
    return state.suggestions;
  }

  function renderSmartCards() {
    const host = $("anSmartCards");
    const list = state.suggestions;
    if (!list.length) {
      host.innerHTML = '<div class="an-sub">No issues detected.</div>';
      return;
    }
    host.innerHTML = list.map((s, i) =>
      '<div class="an-card sev-' + s.severity + '" data-smart-card="' + i + '">' +
      '<h4><span class="an-rank">#' + s.rank + "</span><span class=\"an-cat\">" + esc(s.category) + "</span>" + esc(s.title) + "</h4>" +
      "<p>" + esc(s.detail) + "</p>" +
      (s.evidence && s.evidence.length ? '<div class="an-evidence">' + s.evidence.map((e) => "<span>" + esc(e) + "</span>").join("") + "</div>" : "") +
      (s.actions.length ? '<div class="an-actions">' + esc(describeActions(s.actions, engine).join(" · ")) + "</div>" +
        '<button class="btn-mini btn-apply" data-smart-apply="' + i + '">Apply</button>' : "") +
      "</div>").join("");
    host.querySelectorAll("[data-smart-apply]").forEach((btn) => btn.addEventListener("click", () => {
      const s = list[Number(btn.dataset.smartApply)];
      if (!s) return;
      let log = [];
      history.commit("Smart assistant: " + s.title, () => { log = applySmartActions(engine, s.actions); });
      syncUIFromEngine();
      state.masterFresh = false;
      btn.disabled = true;
      btn.textContent = "Applied";
      setStatus("Applied: " + s.title + " (" + log.join(", ") + "). Ctrl+Z to undo.");
    }));
    const actionable = list.filter((s) => s.actions.length).length;
    $("anSmartInfo").textContent = list.length + " suggestion(s), " + actionable + " applicable · " +
      PLATFORM_TARGETS[$("anSmartPlatform").value].name;
  }

  $("btnAnSmart").addEventListener("click", async () => {
    setStatus("Smart assistant: analysing session…");
    $("btnAnSmart").disabled = true;
    try {
      const list = await runSmart();
      setStatus("Smart assistant: " + list.length + " ranked suggestion(s).");
    } catch (err) {
      setStatus("Smart assistant failed: " + err.message);
    } finally {
      $("btnAnSmart").disabled = false;
    }
  });

  $("btnAnMastering").addEventListener("click", async () => {
    setStatus("Mastering assistant: analysing master…");
    try {
      if (!state.analysis || !state.analysis.master) await runSessionAnalysis();
      let ref = null;
      const avg = multiRefs.averaged();
      if (avg) {
        const met = multiRefs.averagedMetrics();
        ref = { centers: avg.centers, normalized: avg.normalized, integratedLUFS: met.integratedLUFS, crestDb: met.crestDb, correlation: met.correlation };
      } else if (reference.buffer && reference.refAnalysis) {
        ref = { centers: reference.refAnalysis.centers, normalized: reference.refAnalysis.normalized };
      }
      state.proposal = proposeMasterChain(state.analysis.master, {
        genre: $("anSmartGenre").value,
        platform: $("anSmartPlatform").value,
        reference: ref
      });
      const p = state.proposal;
      $("anChainProposal").innerHTML = "<b>" + esc(p.summary) + "</b>" + (ref ? " (reference-informed)" : "") +
        '<ul class="an-list">' + p.explanation.map((e) => "<li>" + esc(e) + "</li>").join("") + "</ul>";
      $("btnAnApplyChain").disabled = false;
      setStatus(p.summary);
    } catch (err) {
      setStatus("Mastering assistant failed: " + err.message);
    }
  });

  $("btnAnApplyChain").addEventListener("click", () => {
    if (!state.proposal) return;
    history.commit("Mastering assistant chain", () => applySmartActions(engine, state.proposal.actions));
    syncUIFromEngine();
    setStatus("Proposed master chain applied (Ctrl+Z to undo).");
  });

  /* ---------------- References ---------------- */

  function renderRefList() {
    const host = $("anRefList");
    const chips = [];
    if (reference.buffer) chips.push('<span class="an-ref-chip">Primary: ' + esc(reference.name) + "</span>");
    for (const r of multiRefs.refs) {
      chips.push('<span class="an-ref-chip">' + esc(r.name) + ' · w <input type="number" min="0" max="4" step="0.25" value="' + r.weight +
        '" data-ref-weight="' + r.id + '" style="width:48px" /> <button data-ref-remove="' + r.id + '">×</button></span>');
    }
    host.innerHTML = chips.join("") || '<span class="an-sub">No references.</span>';
    host.querySelectorAll("[data-ref-remove]").forEach((b) => b.addEventListener("click", () => {
      multiRefs.remove(b.dataset.refRemove);
      renderRefList();
      scheduleRefSave();
    }));
    host.querySelectorAll("[data-ref-weight]").forEach((inp) => inp.addEventListener("change", () => {
      multiRefs.setWeight(inp.dataset.refWeight, Number(inp.value));
      scheduleRefSave();
    }));
  }

  async function decodeFile(file) {
    engine.init();
    const ab = await file.arrayBuffer();
    return engine.ctx.decodeAudioData(ab);
  }

  $("btnAnRefAdd").addEventListener("click", () => $("anRefFiles").click());
  $("anRefFiles").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    for (const f of files) {
      try {
        const buf = await decodeFile(f);
        if (!reference.buffer && multiRefs.length === 0) reference.setBuffer(buf, f.name.replace(/\.[^/.]+$/, ""));
        else multiRefs.add(buf, f.name.replace(/\.[^/.]+$/, ""));
      } catch (err) {
        setStatus("Could not decode " + f.name + ": " + err.message);
      }
    }
    renderRefList();
    scheduleRefSave();
  });

  $("btnAnRefUsePrimary").addEventListener("click", () => {
    if (!reference.buffer) { setStatus("Load a reference in the Reference Match panel first."); return; }
    multiRefs.add(reference.buffer, reference.name);
    renderRefList();
    scheduleRefSave();
  });

  $("btnAnRefClear").addEventListener("click", () => {
    multiRefs.clear();
    renderRefList();
    scheduleRefSave();
  });

  /** Collect references: primary (if loaded) plus extras, without duplicating the same buffer. */
  function referenceEntries() {
    const list = [];
    if (reference.buffer) list.push({ buffer: reference.buffer, name: reference.name, weight: 1 });
    for (const r of multiRefs.refs) if (!list.some((x) => x.buffer === r.buffer)) list.push(r);
    return list;
  }

  async function compareReferences() {
    const entries = referenceEntries();
    if (!entries.length) throw new Error("Add at least one reference.");
    if (!engine.tracks.length) throw new Error("Load tracks or the Demo Session first.");
    ensureAnalyzer();
    const set = new MultiReferenceSet();
    for (const e of entries) set.add(e.buffer, e.name, e.weight);
    const master = await engine.renderOffline();
    const mixReport = await client.run("analyzeOne", { sampleRate: master.sampleRate, channels: [master.getChannelData(0), master.getChannelData(Math.min(1, master.numberOfChannels - 1))], name: "Master", role: "master" });
    const avg = set.averaged();
    const metrics = set.averagedMetrics();
    const rep = differenceReport(mixReport, avg, metrics);
    state.refReport = { rep, count: set.length, names: set.refs.map((r) => r.name) };
    renderRefReport();
    return state.refReport;
  }

  function renderRefReport() {
    const rr = state.refReport;
    if (!rr) return;
    const { rep } = rr;
    const { c, w, h } = prepCanvas("anRefDiffCanvas");
    const n = rep.spectral.length;
    const bw = (w - 40) / n;
    const y = (db) => h / 2 - (Math.max(-9, Math.min(9, db)) / 9) * (h / 2 - 14);
    c.strokeStyle = "rgba(255,255,255,0.15)";
    c.beginPath(); c.moveTo(34, y(0)); c.lineTo(w, y(0)); c.stroke();
    c.fillStyle = "#6c7a96";
    c.font = "10px ui-monospace, monospace";
    for (const db of [6, 0, -6]) c.fillText(signed(db, 0), 6, y(db) + 3);
    rep.spectral.forEach((s, i) => {
      const x = 36 + i * bw;
      c.fillStyle = s.deltaDb >= 0 ? "#00d2ff" : "#ff9f1c";
      c.fillRect(x + 4, Math.min(y(0), y(s.deltaDb)), bw - 8, Math.abs(y(0) - y(s.deltaDb)));
      c.fillStyle = "#8a97b1";
      c.fillText(s.region, x + 2, h - 4);
    });
    const row = (d) => "<tr><td>" + esc(d.label) + "</td><td>" + f1(d.mix, d.label === "Spectral centroid" ? 0 : 2) + "</td><td>" +
      f1(d.ref, d.label === "Spectral centroid" ? 0 : 2) + "</td><td>" + signed(d.delta, 2) + "</td><td>" + esc(d.verdict) + "</td></tr>";
    const html = ['<div class="an-sub">Averaged ' + rr.count + " reference(s): " + esc(rr.names.join(", ")) +
      " · spectral RMS difference " + rep.spectralRmsDb.toFixed(2) + " dB</div>",
    '<table class="an-table"><thead><tr><th>Measure</th><th>Mix</th><th>Ref</th><th>Δ</th><th>Verdict</th></tr></thead><tbody>',
    ...rep.spectral.map((s) => "<tr><td>" + s.region + " (" + formatHz(s.lo) + "–" + formatHz(s.hi) + ")</td><td>" + f1(s.mixDb) + "</td><td>" + f1(s.refDb) +
      "</td><td>" + signed(s.deltaDb) + "</td><td>" + esc(s.verdict) + "</td></tr>"),
    ...rep.dynamics.map(row),
    ...rep.stereo.map(row),
    ...rep.tone.map(row),
    "</tbody></table>",
    '<ul class="an-list">' + rep.notes.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>"];
    $("anRefReport").innerHTML = html.join("");
  }

  $("btnAnRefCompare").addEventListener("click", async () => {
    setStatus("Comparing mix with loudness-matched references…");
    try {
      const rr = await compareReferences();
      setStatus("Reference report ready (" + rr.count + " reference(s)).");
    } catch (err) {
      setStatus("Reference comparison failed: " + err.message);
    }
  });

  /* ---------------- Reference persistence ---------------- */

  let refSaveTimer = null;
  let currentSessionKey = AUTOSAVE_REF_KEY;
  function scheduleRefSave() {
    if (!refStore.isSupported()) return;
    clearTimeout(refSaveTimer);
    refSaveTimer = setTimeout(() => { saveReferencesFor(AUTOSAVE_REF_KEY).catch(() => {}); }, 800);
  }

  async function saveReferencesFor(key) {
    if (!refStore.isSupported()) return false;
    const extras = multiRefs.refs;
    if (!reference.buffer && !extras.length) {
      await refStore.delete(key);
      return false;
    }
    await refStore.put(encodeReferenceRecord(key, reference.buffer ? { buffer: reference.buffer, name: reference.name } : null, extras));
    $("anRefPersistBadge").textContent = "Reference saved with session";
    return true;
  }

  async function restoreReferencesFor(key) {
    if (!refStore.isSupported()) return false;
    let rec = await refStore.get(key);
    if (!rec && key !== AUTOSAVE_REF_KEY) rec = await refStore.get(AUTOSAVE_REF_KEY);
    if (!rec) return false;
    engine.init();
    const dec = decodeReferenceRecord(engine.ctx, rec);
    if (dec.primary) reference.setBuffer(dec.primary.buffer, dec.primary.name);
    multiRefs.clear();
    for (const x of dec.extras) {
      const id = multiRefs.add(x.buffer, x.name, x.weight);
      void id;
    }
    renderRefList();
    if (dec.primary || dec.extras.length) {
      $("anRefPersistBadge").textContent = "Reference restored";
      return true;
    }
    return false;
  }

  // Wrap the session storage so named sessions and autosave carry their references.
  const storage = panels.storage;
  if (storage && refStore.isSupported()) {
    const origSave = storage.saveSession.bind(storage);
    storage.saveSession = async (record) => {
      const id = await origSave(record);
      try { await saveReferencesFor(record.id); } catch (err) { console.warn("AetherMix: reference save failed", err); }
      return id;
    };
    const origLoad = storage.loadSession.bind(storage);
    storage.loadSession = async (id) => {
      const rec = await origLoad(id);
      if (rec) {
        currentSessionKey = id;
        try { await restoreReferencesFor(id); } catch (err) { console.warn("AetherMix: reference restore failed", err); }
      }
      return rec;
    };
    const origDelete = storage.deleteSession.bind(storage);
    storage.deleteSession = async (id) => {
      await origDelete(id);
      try { await refStore.delete(id); } catch {}
    };
    // The v1.2 autosave restore may already have completed; restore the autosaved reference too.
    setTimeout(() => { restoreReferencesFor(AUTOSAVE_REF_KEY).catch(() => {}); }, 600);
  }
  reference.onChange(() => { renderRefList(); scheduleRefSave(); });
  renderRefList();

  // Keep the cached master render honest after any change.
  engine.onChange(() => { state.masterFresh = false; });

  const api = {
    client,
    specView,
    state,
    multiRefs,
    refStore,
    runSessionAnalysis,
    runMasking,
    runSmart,
    renderSpectrogram,
    compareReferences,
    saveReferencesFor,
    restoreReferencesFor,
    get currentSessionKey() { return currentSessionKey; },
    panel
  };
  if (window.AetherMix) window.AetherMix.analysisLab = api;
  return api;
}
