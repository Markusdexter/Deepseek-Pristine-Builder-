/**
 * AetherMix Pro — Platform UI (v1.3)
 *
 * Adds the "Platform" bar and wires the v1.3 platform features into the existing app without
 * rewriting it:
 *   - Worker-based WAV export with progress + cancel, export sample-rate selection
 *   - Offline WebCodecs Opus export (falls back to real-time MediaRecorder)
 *   - Impulse response manager UI (upload / drag-drop / plate, room, hall) for Aux 1 and inserts
 *   - CPU/DSP load meter, latency/buffer preference
 *   - PWA service worker registration + update-available toast
 *   - Error boundary, gesture resume, quota messages, shortcut help
 */

import {
  showToast,
  installErrorBoundary,
  installQuotaWatcher,
  installAudioResumeOnGesture,
  installShortcutHelp
} from "./robustness.js";
import { PerfMonitor, installHiddenTabThrottle, getStoredLatencyHint, storeLatencyHint, LATENCY_HINTS } from "./perf-monitor.js";
import { exportMasterWav, exportStemsWav, getExportWorkerClient, ExportCancelledError } from "./export-client.js";
import { exportOpusOffline, isOpusEncodeSupported } from "./opus-export.js";
import { normalizeAndVerifyBuffer } from "./exporter.js";
import { EXPORT_SAMPLE_RATES } from "./resample.js";
import {
  installIrManager,
  assignIr,
  assignProceduralIr,
  decodeIrFile,
  describeIr,
  listReverbTargets,
  findReverbTarget,
  onIrChange
} from "./ir-manager.js";

installIrManager();
installHiddenTabThrottle();

const $ = (id) => document.getElementById(id);

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function setStatus(msg) {
  const el = $("statusText");
  if (el) el.textContent = msg;
}

function readExportOptions() {
  const fmtVal = $("exportBits") ? $("exportBits").value : "24";
  const bits = Number(fmtVal) === 16 ? 16 : Number(fmtVal) === 32 ? 32 : 24;
  const srSel = $("platformSampleRate");
  return {
    fmtVal,
    bitDepth: bits,
    dither: $("exportDither") ? $("exportDither").value : "tpdf",
    normalize: Boolean($("exportNorm") && $("exportNorm").checked),
    targetLUFS: Number($("exportTargetLufs") && $("exportTargetLufs").value) || -14,
    sampleRate: srSel && srSel.value !== "source" ? Number(srSel.value) : 0
  };
}

/* ========================================================================== *
 * Platform bar
 * ========================================================================== */

function buildPlatformBar() {
  if ($("platformBar")) return;
  const bar = document.createElement("div");
  bar.className = "toolbar toolbar-secondary platform-bar";
  bar.id = "platformBar";
  const rateOpts = ['<option value="source" selected>Source rate</option>']
    .concat(EXPORT_SAMPLE_RATES.map((r) => '<option value="' + r + '">' + (r / 1000).toFixed(1) + ' kHz</option>')).join("");
  const hint = getStoredLatencyHint();
  const hintOpts = LATENCY_HINTS.map((h) => '<option value="' + h + '"' + (h === hint ? " selected" : "") + ">" + h + "</option>").join("");
  bar.innerHTML = [
    '<div class="tool-group">',
    '<span class="platform-title">Platform</span>',
    '<label for="platformSampleRate" class="muted-label" title="Sample rate of exported files (windowed-sinc resampled when different)">Export Rate</label>',
    '<select id="platformSampleRate" title="Export sample rate">' + rateOpts + "</select>",
    '<label class="muted-label" title="Encode WAV in a background Web Worker (bit-identical to the main-thread encoder)"><input type="checkbox" id="platformWorkerExport" checked /> Worker export</label>',
    '<span id="platformExportProgress" class="platform-progress" hidden><span class="platform-progress-fill" id="platformProgressFill"></span><span class="platform-progress-label" id="platformProgressLabel"></span></span>',
    '<button id="platformExportCancel" hidden>Cancel</button>',
    '<span id="platformExportBackend" class="muted-label" title="Which encoder produced the last export"></span>',
    "</div>",
    '<div class="tool-group">',
    '<label for="platformIrTarget" class="muted-label">Reverb IR</label>',
    '<select id="platformIrTarget" title="Reverb to apply an impulse response to"></select>',
    '<select id="platformIrChoice" title="Impulse response">',
    '<option value="algorithmic">Algorithmic (size/decay)</option>',
    '<option value="plate">Plate</option>',
    '<option value="room">Room</option>',
    '<option value="hall">Hall</option>',
    '<option value="custom">Custom file...</option>',
    "</select>",
    '<button id="platformIrLoad" title="Upload an impulse response (WAV, AIFF, FLAC, MP3...)">Load IR</button>',
    '<span id="platformIrDrop" class="platform-ir-drop" title="Drop an IR audio file here">drop IR</span>',
    '<input type="file" id="platformIrFile" accept="audio/*,.wav,.aif,.aiff,.flac,.ogg,.mp3,.m4a" hidden />',
    '<span id="platformIrInfo" class="muted-label"></span>',
    "</div>",
    '<div class="tool-group right">',
    '<span class="platform-cpu" id="platformCpu" title="Audio-thread DSP load"><span class="platform-cpu-label">CPU</span><span class="platform-cpu-track"><span class="platform-cpu-fill" id="platformCpuFill"></span></span><span id="platformCpuVal" class="platform-cpu-val">--</span></span>',
    '<label for="platformLatency" class="muted-label" title="AudioContext latencyHint (applies after reload)">Buffer</label>',
    '<select id="platformLatency" title="latencyHint: interactive (lowest latency), balanced, playback (largest buffer)">' + hintOpts + "</select>",
    '<span id="platformLatencyInfo" class="muted-label"></span>',
    '<span id="platformPwaBadge" class="muted-label" title="Offline / installable app status">PWA: --</span>',
    '<button id="platformHelp" title="Keyboard shortcuts (?)">?</button>',
    "</div>"
  ].join("");
  const status = $("statusText");
  if (status && status.parentNode) status.parentNode.insertBefore(bar, status);
  else document.body.appendChild(bar);
}

/* ========================================================================== *
 * Export with progress
 * ========================================================================== */

let activeController = null;

function showProgress(on) {
  const p = $("platformExportProgress");
  const c = $("platformExportCancel");
  if (p) p.hidden = !on;
  if (c) c.hidden = !on;
}

function setProgress(value, stage) {
  const fill = $("platformProgressFill");
  const label = $("platformProgressLabel");
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  if (fill) fill.style.width = pct + "%";
  if (label) label.textContent = (stage || "") + " " + pct + "%";
}

async function runMasterExport() {
  const engine = window.AetherMix && window.AetherMix.engine;
  if (!engine) return;
  if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
  if (activeController) return setStatus("An export is already running.");
  const o = readExportOptions();
  activeController = new AbortController();
  showProgress(true);
  setProgress(0, "start");
  const onProgress = (v, stage) => setProgress(v, stage);
  try {
    if (o.fmtVal.startsWith("mime:")) {
      const mimeType = o.fmtVal.slice(5);
      setStatus("Rendering & encoding compressed audio (" + mimeType + ")...");
      await engine.ensureRunning();
      let rendered = await engine.renderOffline();
      setProgress(0.25, "render");
      const verification = normalizeAndVerifyBuffer(rendered, {
        normalize: o.normalize,
        targetLUFS: o.targetLUFS,
        ceilingDb: engine.masterLimiter ? engine.masterLimiter.ceilingDb : -1.0
      });
      const res = await exportOpusOffline(engine.ctx, verification.buffer, {
        mimeType,
        bitrate: 192000,
        signal: activeController.signal,
        onProgress: (v) => setProgress(0.3 + 0.65 * v, "opus")
      });
      download(res.blob, "AetherMixPro_Master." + res.ext);
      const backend = $("platformExportBackend");
      if (backend) backend.textContent = res.method === "webcodecs" ? "Opus: WebCodecs offline" : "Opus: MediaRecorder real-time";
      setStatus("Exported " + res.ext.toUpperCase() + " (" + (res.blob.size / 1024).toFixed(0) + " KB, " +
        (res.method === "webcodecs" ? "offline WebCodecs, " : "real-time MediaRecorder, ") + (res.elapsedMs / 1000).toFixed(1) + " s) | Verified: " +
        verification.finalLUFS.toFixed(1) + " LUFS, " + verification.verifiedTruePeakDb.toFixed(2) + " dBTP");
      return;
    }
    setStatus("Rendering " + o.bitDepth + "-bit WAV" + (o.sampleRate ? " @ " + o.sampleRate + " Hz" : "") + "...");
    const client = getExportWorkerClient();
    const useWorker = !$("platformWorkerExport") || $("platformWorkerExport").checked;
    const prevForce = client.forceMainThread;
    client.forceMainThread = !useWorker;
    let res;
    try {
      res = await exportMasterWav(engine, { ...o, signal: activeController.signal, onProgress, client });
    } finally {
      client.forceMainThread = prevForce;
    }
    download(res.blob, "AetherMixPro_Master_" + o.bitDepth + "bit" + (o.bitDepth === 32 ? "float" : "") + (o.sampleRate ? "_" + o.sampleRate + "Hz" : "") + ".wav");
    const backend = $("platformExportBackend");
    if (backend) backend.textContent = "WAV: " + (res.backend === "worker" ? "worker" : "main thread");
    const v = res.verification;
    setStatus("Exported " + o.bitDepth + "-bit WAV (" + (res.blob.size / 1048576).toFixed(2) + " MB, " + res.sampleRate + " Hz, " +
      (res.backend === "worker" ? "worker" : "main thread") + ", dither: " + (o.bitDepth === 32 ? "n/a" : o.dither) + ") | Verified: " +
      v.finalLUFS.toFixed(1) + " LUFS, True Peak " + v.verifiedTruePeakDb.toFixed(2) + " dBTP (" + (v.ceilingPassed ? "PASS" : "OVER") + ")");
  } catch (err) {
    if (err instanceof ExportCancelledError || (err && err.cancelled)) setStatus("Export cancelled.");
    else {
      setStatus("Export failed: " + err.message);
      showToast("Export failed: " + err.message, { kind: "error" });
    }
  } finally {
    activeController = null;
    setProgress(1, "done");
    setTimeout(() => showProgress(false), 600);
  }
}

async function runStemsExport() {
  const engine = window.AetherMix && window.AetherMix.engine;
  if (!engine) return;
  if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
  if (activeController) return setStatus("An export is already running.");
  const o = readExportOptions();
  activeController = new AbortController();
  showProgress(true);
  try {
    setStatus("Rendering stems as " + o.bitDepth + "-bit WAV...");
    const stems = await exportStemsWav(engine, { ...o, signal: activeController.signal, onProgress: setProgress });
    stems.forEach((st, idx) => {
      const safeName = st.name.replace(/[^a-z0-9_-]+/gi, "_");
      setTimeout(() => download(st.blob, "AetherMixPro_Stem_" + safeName + "_" + o.bitDepth + "bit.wav"), idx * 250);
    });
    setStatus("Exported " + stems.length + " stem WAV file(s) (" + o.bitDepth + "-bit" + (o.sampleRate ? ", " + o.sampleRate + " Hz" : "") + ").");
  } catch (err) {
    if (err && err.cancelled) setStatus("Stem export cancelled.");
    else setStatus("Stems export failed: " + err.message);
  } finally {
    activeController = null;
    setTimeout(() => showProgress(false), 600);
  }
}

/** Replace a button with a clone (drops existing listeners) and attach ours. */
function takeOverButton(id, handler) {
  const btn = $(id);
  if (!btn) return null;
  const clone = btn.cloneNode(true);
  clone.dataset.platformTakeover = "1";
  btn.replaceWith(clone);
  clone.addEventListener("click", handler);
  return clone;
}

/* ========================================================================== *
 * Impulse responses
 * ========================================================================== */

function refreshIrTargets() {
  const engine = window.AetherMix && window.AetherMix.engine;
  const sel = $("platformIrTarget");
  if (!engine || !sel) return;
  engine.init();
  const targets = listReverbTargets(engine);
  const prev = sel.value;
  sel.innerHTML = targets.map((t) => '<option value="' + t.key + '">' + t.label.replace(/</g, "&lt;") + "</option>").join("");
  if (targets.some((t) => t.key === prev)) sel.value = prev;
  refreshIrInfo();
}

function currentIrTarget() {
  const engine = window.AetherMix && window.AetherMix.engine;
  const sel = $("platformIrTarget");
  if (!engine || !sel) return null;
  return findReverbTarget(engine, sel.value) || listReverbTargets(engine)[0] || null;
}

function refreshIrInfo() {
  const t = currentIrTarget();
  const info = $("platformIrInfo");
  const choice = $("platformIrChoice");
  if (!t || !info) return;
  const d = describeIr(t.reverb);
  info.textContent = d.name + (d.kind !== "algorithmic" ? " (" + d.durationSec.toFixed(2) + " s)" : "");
  info.dataset.irKind = d.kind;
  if (choice) choice.value = d.kind === "custom" ? "custom" : d.kind;
}

async function loadIrFileIntoTarget(file, target) {
  const engine = window.AetherMix.engine;
  engine.init();
  const t = target || currentIrTarget();
  if (!t) return showToast("Add a reverb insert or use Aux 1 to load an impulse response.", { kind: "warn" });
  try {
    setStatus("Decoding impulse response " + file.name + "...");
    const ir = await decodeIrFile(engine.ctx, file);
    assignIr(t.reverb, ir);
    refreshIrInfo();
    setStatus("Loaded IR \"" + ir.name + "\" (" + ir.durationSec.toFixed(2) + " s, " + ir.sampleRate + " Hz) into " + t.label + ".");
    showToast("IR \"" + ir.name + "\" applied to " + t.label, { kind: "success" });
    if (window.AetherMix.saveAutosaveNow) window.AetherMix.saveAutosaveNow();
  } catch (err) {
    setStatus(err.message);
    showToast(err.message, { kind: "error" });
  }
}

function wireIrControls() {
  const engine = window.AetherMix.engine;
  refreshIrTargets();
  engine.onChange(() => refreshIrTargets());
  $("platformIrTarget").addEventListener("change", refreshIrInfo);
  $("platformIrChoice").addEventListener("change", (e) => {
    const t = currentIrTarget();
    if (!t) return;
    const v = e.target.value;
    if (v === "custom") { $("platformIrFile").click(); return; }
    if (v === "algorithmic") assignIr(t.reverb, null);
    else assignProceduralIr(t.reverb, v);
    refreshIrInfo();
    setStatus("Reverb IR for " + t.label + ": " + describeIr(t.reverb).name);
  });
  $("platformIrLoad").addEventListener("click", () => $("platformIrFile").click());
  $("platformIrFile").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) await loadIrFileIntoTarget(f);
    e.target.value = "";
    refreshIrInfo();
  });

  // Drag & drop onto the IR drop zone or the Aux 1 card. Capture phase so the global
  // "drop files to add tracks" handler does not also import the IR as a track.
  const isIrDropTarget = (el) => el && el.closest && (el.closest("#platformIrDrop") || el.closest("#auxBusesPanel .band-card"));
  const auxTargetFor = (el) => {
    const card = el.closest && el.closest("#auxBusesPanel .band-card");
    if (card && /Aux 1/.test(card.textContent)) return findReverbTarget(engine, "aux1");
    return null;
  };
  window.addEventListener("dragover", (e) => {
    if (isIrDropTarget(e.target)) {
      e.preventDefault();
      const z = $("platformIrDrop");
      if (z) z.classList.add("drag-over");
    }
  }, true);
  window.addEventListener("drop", async (e) => {
    if (!isIrDropTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    document.body.classList.remove("drag-over");
    const z = $("platformIrDrop");
    if (z) z.classList.remove("drag-over");
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) await loadIrFileIntoTarget(f, auxTargetFor(e.target));
  }, true);
  onIrChange(() => refreshIrInfo());
}

/* ========================================================================== *
 * Performance UI
 * ========================================================================== */

function wirePerformance(perf) {
  const update = () => {
    const s = perf.snapshot();
    const fill = $("platformCpuFill");
    const val = $("platformCpuVal");
    const box = $("platformCpu");
    if (fill && val) {
      if (s.source === "unavailable" || s.source === "none") {
        val.textContent = "n/a";
      } else {
        const pct = s.load * 100;
        fill.style.width = Math.min(100, pct).toFixed(1) + "%";
        fill.classList.toggle("hot", pct > 70);
        val.textContent = pct.toFixed(1) + "%";
      }
      if (box) {
        box.dataset.cpuSource = s.source;
        box.dataset.cpuUpdated = String(Math.round(s.updatedAt));
        box.title = "Audio-thread DSP load (" + s.source + ") | UI " + s.fps.toFixed(0) + " fps" + (s.hidden ? " (tab hidden)" : "");
      }
    }
    const li = $("platformLatencyInfo");
    if (li && s.baseLatencyMs !== null) li.textContent = s.baseLatencyMs.toFixed(1) + " ms base";
  };
  const startWhenReady = () => {
    const engine = window.AetherMix && window.AetherMix.engine;
    if (engine && engine.ctx) perf.start().then(update);
  };
  startWhenReady();
  window.addEventListener("pointerdown", startWhenReady, { once: true });
  setInterval(update, 500);

  // Count UI frames through the (possibly throttled) rAF to report visualizer FPS.
  const loop = (t) => { perf.tickFrame(t); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);

  $("platformLatency").addEventListener("change", (e) => {
    storeLatencyHint(e.target.value);
    showToast("Buffer setting \"" + e.target.value + "\" saved. It applies after reloading the page.", { kind: "info", actionLabel: "Reload", onAction: () => location.reload() });
  });
}

/* ========================================================================== *
 * PWA
 * ========================================================================== */

async function registerServiceWorker() {
  const badge = $("platformPwaBadge");
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) {
    if (badge) badge.textContent = "PWA: n/a";
    return null;
  }
  try {
    // Relative URLs keep registration inside the app's subpath.
    const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
    if (badge) badge.textContent = "PWA: offline ready";
    const promptUpdate = (worker) => {
      showToast("An update for AetherMix Pro is available.", {
        kind: "info",
        timeout: 0,
        id: "sw-update",
        actionLabel: "Reload",
        onAction: () => worker.postMessage({ type: "SKIP_WAITING" })
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener("statechange", () => {
        if (nw.state === "installed" && navigator.serviceWorker.controller) promptUpdate(nw);
      });
    });
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });
    return reg;
  } catch (err) {
    if (badge) badge.textContent = "PWA: unavailable";
    console.warn("AetherMix: service worker registration failed.", err);
    return null;
  }
}

/* ========================================================================== *
 * Boot
 * ========================================================================== */

export async function initPlatform() {
  installErrorBoundary();
  installQuotaWatcher();
  const shortcutHelp = installShortcutHelp();
  buildPlatformBar();

  // Wait for ui.js + panels.js to expose window.AetherMix.
  for (let i = 0; i < 100 && !(window.AetherMix && window.AetherMix.engine); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const engine = window.AetherMix && window.AetherMix.engine;
  if (!engine) {
    showToast("Platform features could not attach to the audio engine.", { kind: "warn" });
    return;
  }
  installAudioResumeOnGesture(() => engine.ctx);

  takeOverButton("btnExportWav", runMasterExport);
  takeOverButton("btnExportStems", runStemsExport);
  $("platformExportCancel").addEventListener("click", () => { if (activeController) activeController.abort(); });
  $("platformHelp").addEventListener("click", () => shortcutHelp.open());

  wireIrControls();
  const perf = new PerfMonitor(engine);
  wirePerformance(perf);
  const swReg = await registerServiceWorker();
  isOpusEncodeSupported().then((ok) => {
    const b = $("platformExportBackend");
    if (b && !b.textContent) b.textContent = ok ? "Opus: WebCodecs ready" : "Opus: MediaRecorder";
  });

  window.AetherMix.platform = {
    perf,
    swReg,
    exportMasterWav: (opts) => exportMasterWav(engine, opts),
    exportStemsWav: (opts) => exportStemsWav(engine, opts),
    runMasterExport,
    loadIrFileIntoTarget,
    refreshIrTargets,
    describeIr,
    listReverbTargets: () => listReverbTargets(engine),
    shortcutHelp
  };
}
