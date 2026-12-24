/**
 * AetherMix Pro — UI Controller
 * Connects DOM controls, multi-track mixer strips, master chain panels,
 * interactive EQ curve plot, spectrum analyzer, waveform view, and BS.1770 meters.
 */

import { AudioEngine } from "./audio-engine.js";
import { SpectrumAnalyzer, drawWaveform } from "./metering.js";

export const engine = new AudioEngine();
/** @type {SpectrumAnalyzer | null} */
let spectrum = null;

const $ = (id) => document.getElementById(id);

function formatTime(sec) {
  const s = Math.max(0, sec || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
}

function dbToMeterPct(db) {
  const clamped = Math.max(-60, Math.min(0, db));
  return ((clamped + 60) / 60) * 100;
}

export function setStatus(msg) {
  const el = $("statusText");
  if (el) el.textContent = msg;
}

export function ensureAnalyzer() {
  engine.init();
  if (!spectrum && engine.masterAnalyser) {
    spectrum = new SpectrumAnalyzer(engine.masterAnalyser, $("spectrumCanvas"));
  }
}

/** Draw combined 6-band Parametric EQ magnitude response curve. */
export function drawEqCurve() {
  const canvas = $("eqCanvas");
  if (!canvas || !engine.masterEQ) return;
  const c = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  c.fillStyle = "#0b0f17";
  c.fillRect(0, 0, w, h);

  // Horizontal dB lines (-18 to +18 dB)
  c.strokeStyle = "rgba(255,255,255,0.07)";
  c.lineWidth = 1;
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = h / 2 - (db / 18) * (h / 2);
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }

  const freqs = new Float32Array(w);
  const logMin = Math.log10(20);
  const logMax = Math.log10(20000);
  for (let x = 0; x < w; x++) {
    freqs[x] = Math.pow(10, logMin + (x / (w - 1)) * (logMax - logMin));
  }

  const dbResp = engine.masterEQ.getFrequencyResponseDb(freqs);

  c.beginPath();
  for (let x = 0; x < w; x++) {
    const y = h / 2 - (Math.max(-18, Math.min(18, dbResp[x])) / 18) * (h / 2);
    if (x === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.strokeStyle = engine.masterEQ.bypass ? "#5c6b82" : "#00d2ff";
  c.lineWidth = 2;
  c.stroke();

  // Band anchor dots
  engine.masterEQ.bandConfigs.forEach((b) => {
    const bx = ((Math.log10(Math.max(20, b.frequency)) - logMin) / (logMax - logMin)) * w;
    const by = h / 2 - (Math.max(-18, Math.min(18, b.gain)) / 18) * (h / 2);
    c.beginPath();
    c.arc(bx, by, 4, 0, Math.PI * 2);
    c.fillStyle = b.enabled ? "#ff9f1c" : "#4b5563";
    c.fill();
  });
}

/** Build the 6-band Parametric EQ control strip. */
function renderEqControls() {
  const host = $("eqBandsContainer");
  if (!host || !engine.masterEQ) return;
  host.innerHTML = "";

  engine.masterEQ.bandConfigs.forEach((band, idx) => {
    const card = document.createElement("div");
    card.className = "band-card";
    card.innerHTML = `
      <div class="band-head">
        <span>${band.name}</span>
        <label class="toggle-mini"><input type="checkbox" ${band.enabled ? "checked" : ""} data-eq-en="${idx}"> On</label>
      </div>
      <div class="ctrl-row">
        <label>Freq <span class="val" id="eqFreqVal${idx}">${Math.round(band.frequency)} Hz</span></label>
        <input type="range" min="20" max="18000" step="1" value="${band.frequency}" data-eq-freq="${idx}">
      </div>
      <div class="ctrl-row">
        <label>Gain <span class="val" id="eqGainVal${idx}">${band.gain.toFixed(1)} dB</span></label>
        <input type="range" min="-15" max="15" step="0.1" value="${band.gain}" data-eq-gain="${idx}" ${band.type === "highpass" ? "disabled" : ""}>
      </div>
      <div class="ctrl-row">
        <label>Q <span class="val" id="eqQVal${idx}">${band.Q.toFixed(2)}</span></label>
        <input type="range" min="0.2" max="8" step="0.05" value="${band.Q}" data-eq-q="${idx}">
      </div>
    `;
    host.appendChild(card);
  });

  host.querySelectorAll("[data-eq-en]").forEach((el) => {
    el.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.eqEn);
      engine.masterEQ.setBand(idx, { enabled: e.target.checked });
      drawEqCurve();
    });
  });
  host.querySelectorAll("[data-eq-freq]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.eqFreq);
      const val = Number(e.target.value);
      engine.masterEQ.setBand(idx, { frequency: val });
      $(`eqFreqVal${idx}`).textContent = `${Math.round(val)} Hz`;
      drawEqCurve();
    });
  });
  host.querySelectorAll("[data-eq-gain]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.eqGain);
      const val = Number(e.target.value);
      engine.masterEQ.setBand(idx, { gain: val });
      $(`eqGainVal${idx}`).textContent = `${val.toFixed(1)} dB`;
      drawEqCurve();
    });
  });
  host.querySelectorAll("[data-eq-q]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.eqQ);
      const val = Number(e.target.value);
      engine.masterEQ.setBand(idx, { Q: val });
      $(`eqQVal${idx}`).textContent = val.toFixed(2);
      drawEqCurve();
    });
  });

  drawEqCurve();
}

/** Build the 3-Band Multiband Compressor controls. */
function renderMultibandControls() {
  const host = $("mbBandsContainer");
  if (!host || !engine.masterMultiband) return;
  host.innerHTML = "";

  engine.masterMultiband.bandConfigs.forEach((band, idx) => {
    const card = document.createElement("div");
    card.className = "band-card";
    card.innerHTML = `
      <div class="band-head">
        <span>${band.name} Band</span>
        <div>
          <button class="btn-mini" data-mb-solo="${idx}">S</button>
          <button class="btn-mini" data-mb-byp="${idx}">Byp</button>
        </div>
      </div>
      <div class="gr-track"><div class="gr-bar" id="mbGr${idx}"></div></div>
      <div class="ctrl-row">
        <label>Thresh <span class="val" id="mbThVal${idx}">${band.threshold} dB</span></label>
        <input type="range" min="-48" max="0" step="0.5" value="${band.threshold}" data-mb-th="${idx}">
      </div>
      <div class="ctrl-row">
        <label>Ratio <span class="val" id="mbRatVal${idx}">${band.ratio.toFixed(1)}:1</span></label>
        <input type="range" min="1" max="12" step="0.1" value="${band.ratio}" data-mb-rat="${idx}">
      </div>
      <div class="ctrl-row">
        <label>Makeup <span class="val" id="mbMkVal${idx}">${band.makeupDb.toFixed(1)} dB</span></label>
        <input type="range" min="-6" max="12" step="0.1" value="${band.makeupDb}" data-mb-mk="${idx}">
      </div>
    `;
    host.appendChild(card);
  });

  host.querySelectorAll("[data-mb-th]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.mbTh);
      const val = Number(e.target.value);
      engine.masterMultiband.setBand(idx, { threshold: val });
      $(`mbThVal${idx}`).textContent = `${val} dB`;
    });
  });
  host.querySelectorAll("[data-mb-rat]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.mbRat);
      const val = Number(e.target.value);
      engine.masterMultiband.setBand(idx, { ratio: val });
      $(`mbRatVal${idx}`).textContent = `${val.toFixed(1)}:1`;
    });
  });
  host.querySelectorAll("[data-mb-mk]").forEach((el) => {
    el.addEventListener("input", (e) => {
      const idx = Number(e.target.dataset.mbMk);
      const val = Number(e.target.value);
      engine.masterMultiband.setBand(idx, { makeupDb: val });
      $(`mbMkVal${idx}`).textContent = `${val.toFixed(1)} dB`;
    });
  });
  host.querySelectorAll("[data-mb-solo]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.target.dataset.mbSolo);
      const next = !engine.masterMultiband.bandConfigs[idx].solo;
      engine.masterMultiband.setBand(idx, { solo: next });
      e.target.classList.toggle("active-solo", next);
    });
  });
  host.querySelectorAll("[data-mb-byp]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.target.dataset.mbByp);
      const next = !engine.masterMultiband.bandConfigs[idx].bypass;
      engine.masterMultiband.setBand(idx, { bypass: next });
      e.target.classList.toggle("active-mute", next);
    });
  });
}

/** Render all multi-track mixer strips. */
function renderTracks() {
  const container = $("tracksContainer");
  if (!container) return;

  if (engine.tracks.length === 0) {
    container.innerHTML = `<div class="empty-tracks">No tracks loaded. Drag & drop WAV/MP3/FLAC files here, click <strong>Add Tracks</strong>, or load the <strong>Demo Session</strong>.</div>`;
    return;
  }

  container.innerHTML = "";
  engine.tracks.forEach((tr) => {
    const strip = document.createElement("div");
    strip.className = "track-strip";
    strip.innerHTML = `
      <div class="track-header" style="border-top: 3px solid ${tr.color}">
        <span class="track-name" title="${tr.name}">${tr.name}</span>
        <button class="btn-remove" data-rm="${tr.id}" title="Remove Track">&times;</button>
      </div>
      <div class="track-buttons">
        <button class="btn-mini ${tr.mute ? "active-mute" : ""}" data-mute="${tr.id}">M</button>
        <button class="btn-mini ${tr.solo ? "active-solo" : ""}" data-solo="${tr.id}">S</button>
        <button class="btn-mini ${!tr.compBypass ? "active-on" : ""}" data-comp="${tr.id}">CMP</button>
      </div>
      <div class="track-eq-mini">
        <label>L <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[0].gain}" data-teq="${tr.id}:0"></label>
        <label>M <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[1].gain}" data-teq="${tr.id}:1"></label>
        <label>H <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[2].gain}" data-teq="${tr.id}:2"></label>
      </div>
      <div class="ctrl-row">
        <label>Pan <span class="val" id="panVal_${tr.id}">C</span></label>
        <input type="range" min="-1" max="1" step="0.02" value="${tr.pan}" data-pan="${tr.id}">
      </div>
      <div class="fader-meter-row">
        <input type="range" class="vol-fader" min="-48" max="6" step="0.5" value="${tr.volumeDb}" data-vol="${tr.id}">
        <div class="v-meter"><div class="v-meter-fill" id="trkMeter_${tr.id}"></div></div>
      </div>
      <div class="track-db" id="volVal_${tr.id}">${tr.volumeDb.toFixed(1)} dB</div>
    `;
    container.appendChild(strip);
  });

  container.querySelectorAll("[data-rm]").forEach((b) =>
    b.addEventListener("click", () => engine.removeTrack(b.dataset.rm))
  );
  container.querySelectorAll("[data-mute]").forEach((b) =>
    b.addEventListener("click", () => {
      const tr = engine.tracks.find((t) => t.id === b.dataset.mute);
      if (!tr) return;
      engine.setTrackMute(tr.id, !tr.mute);
      b.classList.toggle("active-mute", tr.mute);
    })
  );
  container.querySelectorAll("[data-solo]").forEach((b) =>
    b.addEventListener("click", () => {
      const tr = engine.tracks.find((t) => t.id === b.dataset.solo);
      if (!tr) return;
      engine.setTrackSolo(tr.id, !tr.solo);
      b.classList.toggle("active-solo", tr.solo);
    })
  );
  container.querySelectorAll("[data-comp]").forEach((b) =>
    b.addEventListener("click", () => {
      const tr = engine.tracks.find((t) => t.id === b.dataset.comp);
      if (!tr) return;
      tr.setCompressor({ bypass: !tr.compBypass });
      b.classList.toggle("active-on", !tr.compBypass);
    })
  );
  container.querySelectorAll("[data-vol]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const tr = engine.tracks.find((t) => t.id === e.target.dataset.vol);
      if (!tr) return;
      const v = Number(e.target.value);
      tr.setVolume(v);
      $(`volVal_${tr.id}`).textContent = `${v.toFixed(1)} dB`;
    })
  );
  container.querySelectorAll("[data-pan]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const tr = engine.tracks.find((t) => t.id === e.target.dataset.pan);
      if (!tr) return;
      const p = Number(e.target.value);
      tr.setPan(p);
      const label = Math.abs(p) < 0.04 ? "C" : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`;
      $(`panVal_${tr.id}`).textContent = label;
    })
  );
  container.querySelectorAll("[data-teq]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const [id, bandStr] = e.target.dataset.teq.split(":");
      const tr = engine.tracks.find((t) => t.id === id);
      if (tr) tr.eq.setBand(Number(bandStr), { gain: Number(e.target.value) });
    })
  );
}

/** Main animation frame loop for meters, spectrum, playhead, and GR bars. */
function animationLoop() {
  const cur = engine.getCurrentTime();
  const dur = engine.getDuration();
  const timeEl = $("timeDisplay");
  if (timeEl) timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;

  const progress = dur > 0 ? cur / dur : 0;
  const primaryBuf = engine.tracks.length > 0 ? engine.tracks[0].buffer : null;
  drawWaveform($("waveformCanvas"), primaryBuf, progress);

  if (spectrum && engine.ctx) {
    spectrum.draw(engine.ctx.sampleRate);
  }

  // Master meters & BS.1770 LUFS readouts
  const m = engine.pollMeters();
  $("meterL").style.height = `${dbToMeterPct(m.leftDb)}%`;
  $("meterR").style.height = `${dbToMeterPct(m.rightDb)}%`;
  $("lufsMomentary").textContent = m.momentary <= -69.5 ? "-inf" : m.momentary.toFixed(1);
  $("lufsShortTerm").textContent = m.shortTerm <= -69.5 ? "-inf" : m.shortTerm.toFixed(1);
  $("lufsIntegrated").textContent = m.integrated <= -69.5 ? "-inf" : m.integrated.toFixed(1);
  const tpEl = $("truePeakReadout");
  tpEl.textContent = m.peakHold <= -99 ? "-inf" : m.peakHold.toFixed(1);
  tpEl.classList.toggle("clip-warn", m.peakHold > -0.3);

  // Multiband & Limiter GR bars
  if (engine.masterMultiband) {
    const grs = engine.masterMultiband.getGainReductions();
    grs.forEach((gr, i) => {
      const bar = $(`mbGr${i}`);
      if (bar) bar.style.width = `${Math.min(100, Math.abs(gr) * 5)}%`;
    });
  }
  if (engine.masterLimiter) {
    const lgr = engine.masterLimiter.getGainReduction();
    $("limiterGrBar").style.width = `${Math.min(100, Math.abs(lgr) * 6)}%`;
    $("limiterGrVal").textContent = `${lgr.toFixed(1)} dB`;
  }

  // Per-track meters
  for (const tr of engine.tracks) {
    const fill = $(`trkMeter_${tr.id}`);
    if (fill) fill.style.height = `${dbToMeterPct(tr.getPeakDb())}%`;
  }

  requestAnimationFrame(animationLoop);
}

/** Wire up all event listeners once DOM is ready. */
function bootstrap() {
  ensureAnalyzer();
  renderEqControls();
  renderMultibandControls();
  renderTracks();

  engine.onChange(() => renderTracks());

  // Transport controls
  $("btnPlay").addEventListener("click", async () => {
    ensureAnalyzer();
    if (engine.tracks.length === 0) {
      hooks.beforeDemo && hooks.beforeDemo();
    }
    if (engine.tracks.length === 0) {
      engine.generateDemoSession();
      setStatus("Loaded 3-track demo session & playing.");
    }
    await engine.play();
    emitTransport("play");
  });
  $("btnPause").addEventListener("click", () => { engine.pause(); emitTransport("pause"); });
  $("btnStop").addEventListener("click", () => {
    engine.stop();
    emitTransport("stop");
    if (spectrum) spectrum.resetPeaks();
  });
  $("btnLoop").addEventListener("click", (e) => {
    engine.loop = !engine.loop;
    e.target.classList.toggle("active-on", engine.loop);
  });

  // Waveform click-to-seek
  $("waveformCanvas").addEventListener("click", (e) => {
    const rect = e.target.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    engine.seek(frac * engine.getDuration());
    emitTransport("seek");
  });

  // Demo session & file loading
  $("btnDemo").addEventListener("click", () => {
    ensureAnalyzer();
    engine.generateDemoSession();
    setStatus("Demo session loaded (Drums Bus, Analog Bass, Stereo Pad). Press Play!");
  });

  const fileInput = $("fileInput");
  $("btnAddTrack").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async (e) => {
    ensureAnalyzer();
    for (const f of e.target.files) {
      setStatus(`Decoding ${f.name}...`);
      await engine.loadAudioFile(f);
    }
    setStatus(`Loaded ${engine.tracks.length} track(s).`);
    fileInput.value = "";
  });

  // Drag & drop audio files anywhere on the window
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
    document.body.classList.add("drag-over");
  });
  window.addEventListener("dragleave", () => document.body.classList.remove("drag-over"));
  window.addEventListener("drop", async (e) => {
    e.preventDefault();
    document.body.classList.remove("drag-over");
    ensureAnalyzer();
    for (const f of e.dataTransfer.files) {
      if (f.type.startsWith("audio/") || /.(wav|mp3|ogg|flac|m4a)$/i.test(f.name)) {
        setStatus(`Decoding ${f.name}...`);
        await engine.loadAudioFile(f);
      }
    }
    setStatus(`Loaded ${engine.tracks.length} track(s).`);
  });

  // Master chain bypasses & parameters
  $("eqBypass").addEventListener("change", (e) => {
    engine.masterEQ.setBypass(e.target.checked);
    drawEqCurve();
  });
  $("mbBypass").addEventListener("change", (e) => engine.masterMultiband.setBypass(e.target.checked));
  $("mbLowX").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterMultiband.setCrossovers(v, engine.masterMultiband.highCrossover);
    $("mbLowXVal").textContent = `${v} Hz`;
  });
  $("mbHighX").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterMultiband.setCrossovers(engine.masterMultiband.lowCrossover, v);
    $("mbHighXVal").textContent = `${v} Hz`;
  });

  $("satBypass").addEventListener("change", (e) => engine.masterSaturator.setParams({ bypass: e.target.checked }));
  $("satDrive").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterSaturator.setParams({ drive: v });
    $("satDriveVal").textContent = `${Math.round(v * 100)}%`;
  });
  $("satMix").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterSaturator.setParams({ mix: v });
    $("satMixVal").textContent = `${Math.round(v * 100)}%`;
  });

  $("imgBypass").addEventListener("change", (e) => engine.masterImager.setBypass(e.target.checked));
  $("imgWidth").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterImager.setWidth(v);
    $("imgWidthVal").textContent = `${Math.round(v * 100)}%`;
  });

  $("limBypass").addEventListener("change", (e) => engine.masterLimiter.setParams({ bypass: e.target.checked }));
  $("limDrive").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterLimiter.setParams({ driveDb: v });
    $("limDriveVal").textContent = `+${v.toFixed(1)} dB`;
  });
  $("limCeiling").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.masterLimiter.setParams({ ceilingDb: v });
    $("limCeilingVal").textContent = `${v.toFixed(1)} dBTP`;
  });
  $("masterVol").addEventListener("input", (e) => {
    const v = Number(e.target.value);
    engine.setMasterVolume(v);
    $("masterVolVal").textContent = `${v.toFixed(1)} dB`;
  });

  // Offline BS.1770 Analysis & WAV Export
  $("btnAnalyzeOffline").addEventListener("click", async () => {
    if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
    setStatus("Rendering offline mix for BS.1770-4 loudness analysis...");
    try {
      const buf = await engine.renderOffline();
      const res = engine.lufsMeter.analyzeBuffer(buf);
      setStatus(
        `Offline BS.1770-4: Integrated ${res.integratedLUFS.toFixed(2)} LUFS | Short-Term Max ${res.shortTermMaxLUFS.toFixed(1)} LUFS | True Peak ${res.truePeakDb.toFixed(2)} dBTP`
      );
    } catch (err) {
      setStatus(`Analysis error: ${err.message}`);
    }
  });

  $("btnExportWav").addEventListener("click", async () => {
    if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
    const bits = Number($("exportBits").value) === 16 ? 16 : 24;
    setStatus(`Rendering ${bits}-bit WAV via OfflineAudioContext...`);
    try {
      const { blob } = await engine.exportWav(bits);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AetherMixPro_Master_${bits}bit.wav`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setStatus(`Exported ${bits}-bit WAV (${(blob.size / 1048576).toFixed(2)} MB).`);
    } catch (err) {
      setStatus(`Export failed: ${err.message}`);
    }
  });

  requestAnimationFrame(animationLoop);
}

/**
 * Lightweight hooks so feature panels (history, reference A/B) can observe transport and
 * track-list changes without modifying the core UI logic.
 */
export const hooks = { beforeDemo: null };
const transportListeners = new Set();
export function onTransport(fn) { transportListeners.add(fn); }
function emitTransport(ev) { for (const fn of transportListeners) { try { fn(ev); } catch (e) { console.error(e); } } }

/**
 * Refresh every control from the engine state. Called after undo/redo, preset loads,
 * assistant/reference "Apply" and session imports.
 */
export function syncUIFromEngine() {
  if (!engine.masterEQ) return;
  renderEqControls();
  renderMultibandControls();
  renderTracks();

  const setVal = (id, v) => { const el = $(id); if (el && document.activeElement !== el) el.value = String(v); };
  const setChk = (id, v) => { const el = $(id); if (el) el.checked = Boolean(v); };
  const setTxt = (id, t) => { const el = $(id); if (el) el.textContent = t; };

  setChk("eqBypass", engine.masterEQ.bypass);
  const mb = engine.masterMultiband;
  setChk("mbBypass", mb.bypass);
  setVal("mbLowX", mb.lowCrossover); setTxt("mbLowXVal", Math.round(mb.lowCrossover) + " Hz");
  setVal("mbHighX", mb.highCrossover); setTxt("mbHighXVal", Math.round(mb.highCrossover) + " Hz");
  mb.bandConfigs.forEach((b, i) => {
    const solo = document.querySelector('[data-mb-solo="' + i + '"]');
    const byp = document.querySelector('[data-mb-byp="' + i + '"]');
    if (solo) solo.classList.toggle("active-solo", b.solo);
    if (byp) byp.classList.toggle("active-mute", b.bypass);
  });

  const sat = engine.masterSaturator;
  setChk("satBypass", sat.bypass);
  setVal("satDrive", sat.drive); setTxt("satDriveVal", Math.round(sat.drive * 100) + "%");
  setVal("satMix", sat.mix); setTxt("satMixVal", Math.round(sat.mix * 100) + "%");

  const img = engine.masterImager;
  setChk("imgBypass", img.bypass);
  setVal("imgWidth", img.width); setTxt("imgWidthVal", Math.round(img.width * 100) + "%");

  const lim = engine.masterLimiter;
  setChk("limBypass", lim.bypass);
  setVal("limDrive", lim.driveDb); setTxt("limDriveVal", (lim.driveDb >= 0 ? "+" : "") + lim.driveDb.toFixed(1) + " dB");
  setVal("limCeiling", lim.ceilingDb); setTxt("limCeilingVal", lim.ceilingDb.toFixed(1) + " dBTP");

  setVal("masterVol", engine.masterVolumeDb); setTxt("masterVolVal", engine.masterVolumeDb.toFixed(1) + " dB");
  const loopBtn = $("btnLoop");
  if (loopBtn) loopBtn.classList.toggle("active-on", engine.loop);
  drawEqCurve();
}

window.addEventListener("DOMContentLoaded", async () => {
  bootstrap();
  try {
    const panels = await import("./panels.js");
    panels.initPanels({ engine, syncUIFromEngine, setStatus, ensureAnalyzer, hooks, onTransport });
  } catch (err) {
    console.error("AetherMix: feature panels failed to initialise", err);
    setStatus("Some panels failed to load: " + err.message);
  }
});
