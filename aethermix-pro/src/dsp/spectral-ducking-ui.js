/**
 * AetherMix Pro v1.6 — Live UI for STFT Spectral Ducking (#91)
 *
 * Mounts a dark-studio panel in .main-col allowing track-to-track, mix-bus, or self
 * per-bin STFT spectral ducking with real-time reduction curve visualisation and
 * non-destructive revert.
 */

import { engine, hooks } from "../ui.js";
import { SpectralDuckingController } from "./spatial-spectral-v15.js";

const $ = (id) => document.getElementById(id);

const CSS = [
  ".sd-panel .sd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 8px 12px; margin-bottom: 10px; }",
  ".sd-panel .sd-ctl { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: #9aa8bd; }",
  ".sd-panel .sd-ctl span { display: flex; justify-content: space-between; }",
  ".sd-panel .sd-ctl b { color: #00d2ff; font-weight: 500; font-variant-numeric: tabular-nums; }",
  ".sd-panel .sd-ctl select { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; font-size: 11.5px; padding: 3px 6px; }",
  ".sd-panel .sd-ctl input[type=range] { width: 100%; height: 14px; accent-color: #00d2ff; margin: 0; }",
  ".sd-panel .sd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }",
  ".sd-panel .sd-status { font-size: 11.5px; color: #9fb0c7; margin-left: auto; }",
  ".sd-panel canvas#sdCurveCanvas { width: 100%; height: 96px; background: #0a0e16; border: 1px solid #222a38; border-radius: 6px; display: block; }"
].join("\n");

function injectStyles() {
  if ($("sdStyles")) return;
  const style = document.createElement("style");
  style.id = "sdStyles";
  style.textContent = CSS;
  document.head.appendChild(style);
}

let controller = null;

function drawReductionCurve(avgReductionDb, binHz, maxCutDb) {
  const canvas = $("sdCurveCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width = canvas.clientWidth || 720;
  const H = canvas.height = 96;
  ctx.fillStyle = "#0a0e16";
  ctx.fillRect(0, 0, W, H);

  // Subtle log-frequency grid (50, 100, 250, 500, 1k, 2k, 4k, 8k, 16k)
  const minF = 30, maxF = 18000;
  const logMin = Math.log10(minF), logMax = Math.log10(maxF);
  const fToX = (f) => ((Math.log10(Math.max(minF, Math.min(maxF, f))) - logMin) / (logMax - logMin)) * W;

  ctx.strokeStyle = "#1b2434";
  ctx.lineWidth = 1;
  ctx.font = "10px monospace";
  ctx.fillStyle = "#5f6e86";
  for (const f of [50, 100, 250, 500, 1000, 2000, 4000, 8000, 16000]) {
    const x = Math.round(fToX(f)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.fillText(f >= 1000 ? (f / 1000) + "k" : String(f), x + 2, H - 4);
  }

  // Zero-dB top line
  ctx.strokeStyle = "#2b374d";
  ctx.beginPath(); ctx.moveTo(0, 12.5); ctx.lineTo(W, 12.5); ctx.stroke();

  if (!avgReductionDb || !binHz) {
    ctx.fillStyle = "#708099";
    ctx.fillText("Select Target & Sidechain tracks and click Apply Spectral Ducking to view per-bin attenuation.", 10, 48);
    return;
  }

  const scaleDb = Math.max(6, maxCutDb || 18);
  ctx.beginPath();
  ctx.moveTo(0, 12);
  for (let k = 1; k < avgReductionDb.length; k++) {
    const f = k * binHz;
    if (f < minF || f > maxF) continue;
    const x = fToX(f);
    const y = 12 + Math.min(1, avgReductionDb[k] / scaleDb) * (H - 26);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, 12);
  ctx.closePath();
  ctx.fillStyle = "rgba(0, 210, 255, 0.22)";
  ctx.fill();

  ctx.beginPath();
  let started = false;
  for (let k = 1; k < avgReductionDb.length; k++) {
    const f = k * binHz;
    if (f < minF || f > maxF) continue;
    const x = fToX(f);
    const y = 12 + Math.min(1, avgReductionDb[k] / scaleDb) * (H - 26);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "#00d2ff";
  ctx.lineWidth = 1.75;
  ctx.stroke();
}

function readParams() {
  return {
    thresholdDb: Number($("sdThreshold")?.value ?? -30),
    ratio: Number($("sdRatio")?.value ?? 4),
    maxCutDb: Number($("sdMaxCut")?.value ?? 18),
    minFreq: Number($("sdMinFreq")?.value ?? 80),
    maxFreq: Number($("sdMaxFreq")?.value ?? 14000),
    fftSize: Number($("sdFftSize")?.value ?? 2048),
    smoothing: Number($("sdSmooth")?.value ?? 0.5),
    mix: Number($("sdMix")?.value ?? 1),
  };
}

function syncTrackSelectors() {
  const tSel = $("sdTargetTrack");
  const sSel = $("sdSidechainTrack");
  if (!tSel || !sSel) return;
  const prevT = tSel.value;
  const prevS = sSel.value;

  const tracks = engine.tracks || [];
  tSel.innerHTML = tracks.length
    ? tracks.map((t) => '<option value="' + t.id + '">' + t.name + "</option>").join("")
    : '<option value="">(No tracks)</option>';

  const scOptions = [
    ...tracks.map((t) => '<option value="' + t.id + '">Track: ' + t.name + "</option>"),
    '<option value="__mix__">All Other Tracks (Mix Bus)</option>',
    '<option value="__self__">Self (Spectral Auto-Level)</option>',
  ];
  sSel.innerHTML = scOptions.join("");

  if (prevT && tracks.some((t) => t.id === prevT)) tSel.value = prevT;
  else if (tracks.length > 1) tSel.value = tracks[tracks.length - 1].id;

  if (prevS && (prevS === "__mix__" || prevS === "__self__" || tracks.some((t) => t.id === prevS))) {
    sSel.value = prevS;
  } else if (tracks.length > 0) {
    sSel.value = tracks[0].id;
  }

  const revBtn = $("btnSdRevert");
  if (revBtn && controller) {
    revBtn.disabled = !controller.hasOriginal(tSel.value);
  }
}

function buildPanel() {
  if ($("spectralDuckingPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const section = document.createElement("section");
  section.className = "panel sd-panel";
  section.id = "spectralDuckingPanel";
  section.innerHTML =
    '<div class="panel-header">' +
    '<h2>STFT Spectral Ducking <span class="muted-label">(#91 Per-Bin Sidechain Dynamic EQ)</span></h2>' +
    '<span class="muted-label">75% Hann COLA zero-phase spectral carving</span>' +
    "</div>" +
    '<div class="sd-grid">' +
    '<label class="sd-ctl"><span>Target Track</span><select id="sdTargetTrack"></select></label>' +
    '<label class="sd-ctl"><span>Sidechain Source</span><select id="sdSidechainTrack"></select></label>' +
    '<label class="sd-ctl"><span>Threshold <b id="sdThresholdVal">-30.0 dB</b></span><input type="range" id="sdThreshold" min="-54" max="-6" step="0.5" value="-30"></label>' +
    '<label class="sd-ctl"><span>Ratio <b id="sdRatioVal">4.0:1</b></span><input type="range" id="sdRatio" min="1.2" max="16" step="0.2" value="4"></label>' +
    '<label class="sd-ctl"><span>Max Cut <b id="sdMaxCutVal">18.0 dB</b></span><input type="range" id="sdMaxCut" min="1" max="30" step="0.5" value="18"></label>' +
    '<label class="sd-ctl"><span>Min Freq <b id="sdMinFreqVal">80 Hz</b></span><input type="range" id="sdMinFreq" min="30" max="2000" step="10" value="80"></label>' +
    '<label class="sd-ctl"><span>Max Freq <b id="sdMaxFreqVal">14.0 kHz</b></span><input type="range" id="sdMaxFreq" min="1000" max="18000" step="100" value="14000"></label>' +
    '<label class="sd-ctl"><span>FFT Window</span><select id="sdFftSize"><option value="1024">1024 (Fast)</option><option value="2048" selected>2048 (Balanced)</option><option value="4096">4096 (Surgical)</option></select></label>' +
    '<label class="sd-ctl"><span>Smoothing <b id="sdSmoothVal">50%</b></span><input type="range" id="sdSmooth" min="0" max="0.9" step="0.05" value="0.5"></label>' +
    '<label class="sd-ctl"><span>Mix <b id="sdMixVal">100%</b></span><input type="range" id="sdMix" min="0" max="1" step="0.02" value="1"></label>' +
    "</div>" +
    '<div class="sd-actions">' +
    '<button id="btnSdApply" class="primary">Apply Spectral Ducking</button>' +
    '<button id="btnSdRevert" disabled>Revert Target Track</button>' +
    '<span class="sd-status" id="sdStatus">Ready — select target and sidechain source.</span>' +
    "</div>" +
    '<canvas id="sdCurveCanvas" width="720" height="96"></canvas>';

  mainCol.appendChild(section);
  syncTrackSelectors();
  drawReductionCurve(null, 0, 18);

  const bindVal = (id, fmt) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", () => {
      const lab = $(id + "Val");
      if (lab) lab.textContent = fmt(Number(el.value));
    });
  };
  bindVal("sdThreshold", (v) => v.toFixed(1) + " dB");
  bindVal("sdRatio", (v) => v.toFixed(1) + ":1");
  bindVal("sdMaxCut", (v) => v.toFixed(1) + " dB");
  bindVal("sdMinFreq", (v) => v >= 1000 ? (v / 1000).toFixed(1) + " kHz" : Math.round(v) + " Hz");
  bindVal("sdMaxFreq", (v) => v >= 1000 ? (v / 1000).toFixed(1) + " kHz" : Math.round(v) + " Hz");
  bindVal("sdSmooth", (v) => Math.round(v * 100) + "%");
  bindVal("sdMix", (v) => Math.round(v * 100) + "%");

  $("sdTargetTrack")?.addEventListener("change", () => {
    const revBtn = $("btnSdRevert");
    if (revBtn && controller) revBtn.disabled = !controller.hasOriginal($("sdTargetTrack").value);
  });

  $("btnSdApply")?.addEventListener("click", () => {
    const targetId = $("sdTargetTrack")?.value;
    const scId = $("sdSidechainTrack")?.value;
    const params = readParams();
    const run = () => controller.apply(targetId, scId, params);
    const res = hooks.commitAction ? (hooks.commitAction("Apply STFT spectral ducking", run), controller.lastResult) : run();
    if (res && res.ok) {
      drawReductionCurve(res.avgReductionDb, res.binHz, params.maxCutDb);
      if ($("sdStatus")) $("sdStatus").textContent = "Ducked peak " + res.peakReductionDb.toFixed(1) + " dB (" + params.fftSize + "-pt STFT).";
      if ($("btnSdRevert")) $("btnSdRevert").disabled = !controller.hasOriginal(targetId);
    } else if ($("sdStatus")) {
      $("sdStatus").textContent = (res && res.error) || "Ducking failed.";
    }
  });

  $("btnSdRevert")?.addEventListener("click", () => {
    const targetId = $("sdTargetTrack")?.value;
    const ok = controller.revert(targetId);
    if (ok) {
      drawReductionCurve(null, 0, 18);
      if ($("sdStatus")) $("sdStatus").textContent = "Reverted target track to original audio.";
      if ($("btnSdRevert")) $("btnSdRevert").disabled = true;
    }
  });
}

function boot() {
  injectStyles();
  controller = new SpectralDuckingController(engine);
  buildPanel();
  engine.onChange(() => syncTrackSelectors());

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.spectralDucking = controller;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
