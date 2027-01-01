/**
 * AetherMix Pro — UI Controller (v1.2)
 * Connects DOM controls, multi-track mixer strips with reorderable insert chains & sends,
 * shared Send/Return Aux buses, master chain panels, interactive EQ curve plot,
 * spectrum analyzer, waveform view, BS.1770/LRA meters, loudness history graph,
 * stereo vectorscope/correlation, and advanced WAV / Stems / Compressed export.
 */

import { AudioEngine } from "./audio-engine.js";
import { SpectrumAnalyzer, LoudnessHistoryGraph, StereoVectorscope, drawWaveform } from "./metering.js";
import { detectCompressedFormats } from "./exporter.js";
import { initInteractiveEq } from "./eq-interactive.js"; // v1.3 EQ

export const engine = new AudioEngine();
/** @type {SpectrumAnalyzer | null} */
let spectrum = null;
/** @type {LoudnessHistoryGraph | null} */
export let loudnessGraph = null;
/** @type {StereoVectorscope | null} */
export let vectorscope = null;

/** Track which insert slots have their inline param drawers expanded. */
const expandedInserts = new Set();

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
  if (!loudnessGraph && $("loudnessGraphCanvas")) {
    const tgt = Number($("exportTargetLufs")?.value) || -14;
    loudnessGraph = new LoudnessHistoryGraph($("loudnessGraphCanvas"), { targetLUFS: tgt });
  }
  if (!vectorscope && $("vectorscopeCanvas")) {
    vectorscope = new StereoVectorscope($("vectorscopeCanvas"));
  }
}

/** Draw combined 6-band Parametric EQ magnitude response curve. */
export function drawEqCurve() {
  if (globalThis.__aetherEqV13 && globalThis.__aetherEqV13.drawMaster) return globalThis.__aetherEqV13.drawMaster(); // v1.3 EQ
  const canvas = $("eqCanvas");
  if (!canvas || !engine.masterEQ) return;
  const c = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  c.fillStyle = "#0b0f17";
  c.fillRect(0, 0, w, h);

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
  if (globalThis.__aetherEqV13 && globalThis.__aetherEqV13.renderControls) return globalThis.__aetherEqV13.renderControls(); // v1.3 EQ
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
  host.querySelectorAll("[data-mb-solo]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const idx = Number(e.target.dataset.mbSolo);
      const next = !engine.masterMultiband.bandConfigs[idx].solo;
      engine.masterMultiband.setBand(idx, { solo: next });
      e.target.classList.toggle("active-solo", next);
    });
  });
  host.querySelectorAll("[data-mb-byp]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const idx = Number(e.target.dataset.mbByp);
      const next = !engine.masterMultiband.bandConfigs[idx].bypass;
      engine.masterMultiband.setBand(idx, { bypass: next });
      e.target.classList.toggle("active-mute", next);
    });
  });
}

const INSERT_LABELS = {
  eq: "3-Band EQ",
  compressor: "Compressor",
  saturator: "Saturator",
  delay: "Stereo Delay",
  reverb: "Conv Reverb"
};

function renderInsertParamsHtml(trId, slot) {
  const s = typeof slot.processor.getState === "function" ? slot.processor.getState() : {};
  if (slot.type === "compressor") {
    return `
      <label>Thr <input type="range" min="-48" max="0" step="1" value="${s.threshold ?? -18}" data-insp="${trId}:${slot.id}:threshold"></label>
      <label>Rat <input type="range" min="1" max="12" step="0.5" value="${s.ratio ?? 3}" data-insp="${trId}:${slot.id}:ratio"></label>
    `;
  }
  if (slot.type === "saturator") {
    return `
      <label>Drv <input type="range" min="0" max="1" step="0.02" value="${s.drive ?? 0.25}" data-insp="${trId}:${slot.id}:drive"></label>
      <label>Mix <input type="range" min="0" max="1" step="0.02" value="${s.mix ?? 0.5}" data-insp="${trId}:${slot.id}:mix"></label>
    `;
  }
  if (slot.type === "delay") {
    return `
      <label>Time <input type="range" min="0.02" max="1.2" step="0.01" value="${s.timeSec ?? 0.3}" data-insp="${trId}:${slot.id}:timeSec"></label>
      <label>FB <input type="range" min="0" max="0.85" step="0.02" value="${s.feedback ?? 0.3}" data-insp="${trId}:${slot.id}:feedback"></label>
      <label>Mix <input type="range" min="0" max="1" step="0.02" value="${s.mix ?? 0.22}" data-insp="${trId}:${slot.id}:mix"></label>
    `;
  }
  if (slot.type === "reverb") {
    return `
      <label>Size <input type="range" min="0.2" max="1" step="0.05" value="${s.size ?? 0.55}" data-insp="${trId}:${slot.id}:size"></label>
      <label>Dec <input type="range" min="0.3" max="6" step="0.1" value="${s.decay ?? 1.8}" data-insp="${trId}:${slot.id}:decay"></label>
      <label>Mix <input type="range" min="0" max="1" step="0.02" value="${s.mix ?? 0.22}" data-insp="${trId}:${slot.id}:mix"></label>
    `;
  }
  return `<span class="muted-label">Use L/M/H EQ sliders below</span>`;
}

/** Render all active track channel strips in the Multi-Track Mixer. */
const escapeTrackText = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function renderTracks() {
  const container = $("tracksContainer");
  if (!container) return;

  if (engine.tracks.length === 0) {
    container.innerHTML = `<div class="empty-tracks">No tracks loaded. Drag &amp; drop WAV/MP3/FLAC files here, click <strong>Add Tracks</strong>, or load the <strong>Demo Session</strong>.</div>`;
    return;
  }

  container.innerHTML = "";
  engine.tracks.forEach((tr) => {
    const panLabel = Math.abs(tr.pan) < 0.04 ? "C" : tr.pan < 0 ? `L${Math.round(-tr.pan * 100)}` : `R${Math.round(tr.pan * 100)}`;
    const insertsHtml = (tr.inserts || []).map((slot, idx) => {
      const open = expandedInserts.has(slot.id);
      return `
        <div class="insert-slot ${slot.enabled ? "" : "disabled"}" draggable="true" data-ins-drag="${tr.id}:${idx}">
          <div class="insert-slot-head">
            <input type="checkbox" ${slot.enabled ? "checked" : ""} data-ins-en="${tr.id}:${slot.id}" title="Enable/Bypass insert">
            <span class="insert-title" data-ins-toggle="${slot.id}" title="Click to show/hide parameters">${INSERT_LABELS[slot.type] || slot.type}</span>
            <button class="insert-btn" data-ins-up="${tr.id}:${idx}" title="Move up">&uarr;</button>
            <button class="insert-btn" data-ins-down="${tr.id}:${idx}" title="Move down">&darr;</button>
            <button class="insert-btn" data-ins-rm="${tr.id}:${slot.id}" title="Remove insert">&times;</button>
          </div>
          ${open ? `<div class="insert-params">${renderInsertParamsHtml(tr.id, slot)}</div>` : ""}
        </div>
      `;
    }).join("");

    const strip = document.createElement("div");
    strip.className = "track-strip";
    strip.innerHTML = `
      <div class="track-header" style="border-top: 3px solid ${tr.color}">
        <span class="track-name" title="${escapeTrackText(tr.name)}">${escapeTrackText(tr.name)}</span>
        <button class="btn-remove" data-rm="${tr.id}" title="Remove Track">&times;</button>
      </div>
      <div class="track-buttons">
        <button class="btn-mini ${tr.mute ? "active-mute" : ""}" data-mute="${tr.id}">M</button>
        <button class="btn-mini ${tr.solo ? "active-solo" : ""}" data-solo="${tr.id}">S</button>
        <button class="btn-mini ${!tr.compBypass ? "active-on" : ""}" data-comp="${tr.id}">CMP</button>
      </div>
      <div class="track-inserts" data-ins-list="${tr.id}">
        ${insertsHtml}
        <div class="insert-add-row">
          <select data-ins-sel="${tr.id}" title="Choose insert effect to add">
            <option value="saturator">+ Saturator</option>
            <option value="delay">+ Delay</option>
            <option value="reverb">+ Reverb</option>
            <option value="compressor">+ Compressor</option>
            <option value="eq">+ 3-Band EQ</option>
          </select>
          <button class="insert-btn" data-ins-add="${tr.id}" title="Add insert to track">+</button>
        </div>
      </div>
      <div class="track-eq-mini">
        <label>L <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[0] ? tr.eq.bandConfigs[0].gain : 0}" data-teq="${tr.id}:0"></label>
        <label>M <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[1] ? tr.eq.bandConfigs[1].gain : 0}" data-teq="${tr.id}:1"></label>
        <label>H <input type="range" min="-12" max="12" step="0.5" value="${tr.eq.bandConfigs[2] ? tr.eq.bandConfigs[2].gain : 0}" data-teq="${tr.id}:2"></label>
      </div>
      <div class="track-sends">
        <label>Rev <input type="range" min="0" max="1" step="0.02" value="${tr.sendReverbLevel || 0}" data-send-rev="${tr.id}"></label>
        <label>Dly <input type="range" min="0" max="1" step="0.02" value="${tr.sendDelayLevel || 0}" data-send-dly="${tr.id}"></label>
      </div>
      <div class="ctrl-row">
        <label>Pan <span class="val" id="panVal_${tr.id}">${panLabel}</span></label>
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

  // Wire core track controls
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
      renderTracks();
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
  container.querySelectorAll("[data-send-rev]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const tr = engine.tracks.find((t) => t.id === e.target.dataset.sendRev);
      if (tr) tr.setSendReverb(Number(e.target.value));
    })
  );
  container.querySelectorAll("[data-send-dly]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const tr = engine.tracks.find((t) => t.id === e.target.dataset.sendDly);
      if (tr) tr.setSendDelay(Number(e.target.value));
    })
  );

  // Wire insert chain actions (add, remove, enable, reorder up/down, drag-and-drop, inline params)
  const mutateTrack = (label, fn) => {
    if (hooks.commitAction) hooks.commitAction(label, fn);
    else fn();
    renderTracks();
  };

  container.querySelectorAll("[data-ins-add]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const trId = btn.dataset.insAdd;
      const sel = container.querySelector(`[data-ins-sel="${trId}"]`);
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr || !sel) return;
      const type = sel.value;
      mutateTrack(`Add ${type} insert`, () => {
        const slot = tr.addInsert(type);
        expandedInserts.add(slot.id);
      });
    })
  );
  container.querySelectorAll("[data-ins-rm]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [trId, insId] = btn.dataset.insRm.split(":");
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr) return;
      mutateTrack("Remove track insert", () => {
        tr.removeInsert(insId);
        expandedInserts.delete(insId);
      });
    })
  );
  container.querySelectorAll("[data-ins-en]").forEach((chk) =>
    chk.addEventListener("change", () => {
      const [trId, insId] = chk.dataset.insEn.split(":");
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr) return;
      mutateTrack("Toggle track insert", () => tr.setInsertEnabled(insId, chk.checked));
    })
  );
  container.querySelectorAll("[data-ins-up]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [trId, idxStr] = btn.dataset.insUp.split(":");
      const idx = Number(idxStr);
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr || idx <= 0) return;
      mutateTrack("Reorder track insert", () => tr.moveInsert(idx, idx - 1));
    })
  );
  container.querySelectorAll("[data-ins-down]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [trId, idxStr] = btn.dataset.insDown.split(":");
      const idx = Number(idxStr);
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr || idx >= tr.inserts.length - 1) return;
      mutateTrack("Reorder track insert", () => tr.moveInsert(idx, idx + 1));
    })
  );
  container.querySelectorAll("[data-ins-toggle]").forEach((el) =>
    el.addEventListener("click", () => {
      const insId = el.dataset.insToggle;
      if (expandedInserts.has(insId)) expandedInserts.delete(insId);
      else expandedInserts.add(insId);
      renderTracks();
    })
  );
  container.querySelectorAll("[data-insp]").forEach((el) =>
    el.addEventListener("input", (e) => {
      const [trId, insId, param] = e.target.dataset.insp.split(":");
      const tr = engine.tracks.find((t) => t.id === trId);
      if (!tr) return;
      const val = Number(e.target.value);
      const patch = { [param]: val };
      if (param === "timeSec") patch.sync = false;
      tr.updateInsertParams(insId, patch);
    })
  );

  // v1.3 MIXER: let the mixer workflow UI decorate the freshly rendered strips
  window.dispatchEvent(new CustomEvent("aethermix:tracks-rendered"));

  // Drag-and-drop insert reordering within a track
  let dragInfo = null;
  container.querySelectorAll("[data-ins-drag]").forEach((slotEl) => {
    slotEl.addEventListener("dragstart", (e) => {
      const [trId, idxStr] = slotEl.dataset.insDrag.split(":");
      dragInfo = { trId, fromIdx: Number(idxStr) };
      slotEl.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    slotEl.addEventListener("dragend", () => {
      slotEl.classList.remove("dragging");
      dragInfo = null;
    });
    slotEl.addEventListener("dragover", (e) => {
      if (dragInfo) e.preventDefault();
    });
    slotEl.addEventListener("drop", (e) => {
      if (!dragInfo) return;
      e.preventDefault();
      e.stopPropagation();
      const [trId, idxStr] = slotEl.dataset.insDrag.split(":");
      const toIdx = Number(idxStr);
      if (dragInfo.trId === trId && dragInfo.fromIdx !== toIdx) {
        const tr = engine.tracks.find((t) => t.id === trId);
        if (tr) mutateTrack("Reorder track insert", () => tr.moveInsert(dragInfo.fromIdx, toIdx));
      }
      dragInfo = null;
    });
  });
}

/** Main animation frame loop for meters, LRA, loudness graph, vectorscope, spectrum, playhead & GR bars. */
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

  // Master / Monitor meters & BS.1770 LUFS + EBU Tech 3342 LRA readouts
  const m = engine.pollMeters();
  $("meterL").style.height = `${dbToMeterPct(m.leftDb)}%`;
  $("meterR").style.height = `${dbToMeterPct(m.rightDb)}%`;
  $("lufsMomentary").textContent = m.momentary <= -69.5 ? "-inf" : m.momentary.toFixed(1);
  $("lufsShortTerm").textContent = m.shortTerm <= -69.5 ? "-inf" : m.shortTerm.toFixed(1);
  $("lufsIntegrated").textContent = m.integrated <= -69.5 ? "-inf" : m.integrated.toFixed(1);
  const lraEl = $("lraReadout");
  if (lraEl) lraEl.textContent = `${(m.lra || 0).toFixed(1)} LU`;

  const tpEl = $("truePeakReadout");
  tpEl.textContent = m.peakHold <= -99 ? "-inf" : m.peakHold.toFixed(1);
  tpEl.classList.toggle("clip-warn", m.peakHold > -0.3);

  // Monitor source badge (Mix A vs Reference B)
  const monBadge = $("monitorSourceBadge");
  if (monBadge) {
    const isRef = m.monitorSource === "B";
    monBadge.textContent = isRef ? "Metering: Reference (B)" : "Metering: Mix (A)";
    monBadge.classList.toggle("ref-b", isRef);
  }

  // Loudness-over-time graph
  if (loudnessGraph) {
    if (engine.isPlaying || m.monitorSource === "B") {
      loudnessGraph.push(m.momentary, m.shortTerm);
    }
    loudnessGraph.draw();
  }

  // Stereo Vectorscope & Correlation meter
  if (vectorscope) {
    const { left, right } = engine.getStereoBuffers();
    const { smoothedCorrelation } = vectorscope.computeCorrelation(left, right);
    vectorscope.draw(left, right);
    const corrEl = $("corrReadout");
    if (corrEl) {
      corrEl.textContent = (smoothedCorrelation >= 0 ? "+" : "") + smoothedCorrelation.toFixed(2);
      corrEl.style.color = smoothedCorrelation < 0 ? "#ff4d6d" : smoothedCorrelation < 0.3 ? "#ff9f1c" : "#2ee59d";
    }
    const marker = $("corrMarker");
    if (marker) marker.style.left = `${((smoothedCorrelation + 1) / 2) * 100}%`;
  }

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

/** Populate compressed audio formats supported by MediaRecorder into #exportBits. */
function populateExportFormats() {
  const sel = $("exportBits");
  if (!sel) return;
  const { supported, formats } = detectCompressedFormats();
  if (!supported) return;
  const og = document.createElement("optgroup");
  og.label = "Compressed (MediaRecorder)";
  for (const fmt of formats) {
    const opt = document.createElement("option");
    opt.value = "mime:" + fmt.mimeType;
    opt.textContent = fmt.label;
    og.appendChild(opt);
  }
  sel.appendChild(og);
}

/** Wire Send / Return Aux Bus controls. */
function wireAuxBusControls() {
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

  on("auxRevBypass", "change", (e) => engine.reverbBus?.setBypass(e.target.checked));
  on("auxRevRet", "input", (e) => {
    const v = Number(e.target.value);
    engine.reverbBus?.setReturnDb(v);
    $("auxRevRetVal").textContent = `${v.toFixed(1)} dB`;
  });
  on("auxRevSize", "input", (e) => {
    const v = Number(e.target.value);
    engine.reverbBus?.effect.setParams({ size: v });
    $("auxRevSizeVal").textContent = `${Math.round(v * 100)}%`;
  });
  on("auxRevDecay", "input", (e) => {
    const v = Number(e.target.value);
    engine.reverbBus?.effect.setParams({ decay: v });
    $("auxRevDecayVal").textContent = `${v.toFixed(1)} s`;
  });
  on("auxRevPre", "input", (e) => {
    const ms = Number(e.target.value);
    engine.reverbBus?.effect.setParams({ predelay: ms / 1000 });
    $("auxRevPreVal").textContent = `${Math.round(ms)} ms`;
  });
  on("auxRevDamp", "input", (e) => {
    const v = Number(e.target.value);
    engine.reverbBus?.effect.setParams({ damping: v });
    $("auxRevDampVal").textContent = `${Math.round(v)} Hz`;
  });

  on("auxDlyBypass", "change", (e) => engine.delayBus?.setBypass(e.target.checked));
  on("auxDlyRet", "input", (e) => {
    const v = Number(e.target.value);
    engine.delayBus?.setReturnDb(v);
    $("auxDlyRetVal").textContent = `${v.toFixed(1)} dB`;
  });
  on("auxDlySync", "change", (e) => engine.delayBus?.effect.setParams({ sync: e.target.checked }));
  on("auxDlyBpm", "input", (e) => engine.delayBus?.effect.setParams({ bpm: Number(e.target.value) }));
  on("auxDlyDiv", "change", (e) => engine.delayBus?.effect.setParams({ division: e.target.value }));
  on("auxDlyPingPong", "change", (e) => engine.delayBus?.effect.setParams({ pingPong: e.target.checked }));
  on("auxDlyTime", "input", (e) => {
    const ms = Number(e.target.value);
    engine.delayBus?.effect.setParams({ timeSec: ms / 1000, sync: false });
    if ($("auxDlySync")) $("auxDlySync").checked = false;
    $("auxDlyTimeVal").textContent = `${Math.round(ms)} ms`;
  });
  on("auxDlyFb", "input", (e) => {
    const v = Number(e.target.value);
    engine.delayBus?.effect.setParams({ feedback: v });
    $("auxDlyFbVal").textContent = `${Math.round(v * 100)}%`;
  });
  on("auxDlyFilt", "input", (e) => {
    const v = Number(e.target.value);
    engine.delayBus?.effect.setParams({ filterFreq: v });
    $("auxDlyFiltVal").textContent = `${Math.round(v)} Hz`;
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Wire up all event listeners once DOM is ready. */
function bootstrap() {
  ensureAnalyzer();
  renderEqControls();
  renderMultibandControls();
  renderTracks();
  populateExportFormats();
  wireAuxBusControls();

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
    if (loudnessGraph) loudnessGraph.reset();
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
    setStatus("Demo session ready (Drums, Analog Bass, Stereo Pad). Press Play to listen.");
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
    if (!e.dataTransfer || !e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
    ensureAnalyzer();
    for (const f of e.dataTransfer.files) {
      if (f.type.startsWith("audio/") || /\.(wav|mp3|ogg|flac|m4a)$/i.test(f.name)) {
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

  // Target LUFS input also drives the Loudness History Graph target line
  const tgtInput = $("exportTargetLufs");
  if (tgtInput) {
    tgtInput.addEventListener("input", () => {
      if (loudnessGraph) loudnessGraph.setTarget(Number(tgtInput.value));
    });
  }

  // Offline BS.1770 Analysis (now including LRA)
  $("btnAnalyzeOffline").addEventListener("click", async () => {
    if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
    setStatus("Rendering offline mix for BS.1770-4 loudness & LRA analysis...");
    try {
      const buf = await engine.renderOffline();
      const res = engine.lufsMeter.analyzeBuffer(buf);
      setStatus(
        `Offline BS.1770-4: Integrated ${res.integratedLUFS.toFixed(2)} LUFS | Short-Term Max ${res.shortTermMaxLUFS.toFixed(1)} LUFS | LRA ${res.lraLU.toFixed(1)} LU | True Peak ${res.truePeakDb.toFixed(2)} dBTP`
      );
    } catch (err) {
      setStatus(`Analysis error: ${err.message}`);
    }
  });

  // Export Master (16/24/32-bit WAV with dither & loudness normalization, or compressed WebM/OGG)
  $("btnExportWav").addEventListener("click", async () => {
    if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
    const fmtVal = $("exportBits").value;
    const dither = $("exportDither")?.value || "tpdf";
    const normalize = Boolean($("exportNorm")?.checked);
    const targetLUFS = Number($("exportTargetLufs")?.value) || -14;

    if (fmtVal.startsWith("mime:")) {
      const mimeType = fmtVal.slice(5);
      setStatus(`Rendering & encoding compressed audio (${mimeType})...`);
      try {
        const { blob, ext, verification } = await engine.exportCompressed({ mimeType, normalize, targetLUFS });
        triggerDownload(blob, `AetherMixPro_Master.${ext}`);
        setStatus(
          `Exported ${ext.toUpperCase()} (${(blob.size / 1024).toFixed(0)} KB) | Verified: ${verification.finalLUFS.toFixed(1)} LUFS, ${verification.verifiedTruePeakDb.toFixed(2)} dBTP`
        );
      } catch (err) {
        setStatus(`Compressed export failed: ${err.message}`);
      }
      return;
    }

    const bits = Number(fmtVal) === 16 ? 16 : Number(fmtVal) === 32 ? 32 : 24;
    setStatus(`Rendering ${bits}-bit${bits === 32 ? " float" : ""} WAV${normalize ? ` (norm ${targetLUFS} LUFS)` : ""}...`);
    try {
      const includeBwf = Boolean($("exportBwf")?.checked);
      const { blob, verification } = await engine.exportWav({ bitDepth: bits, dither, normalize, targetLUFS, includeBwf });
      triggerDownload(blob, `AetherMixPro_Master_${bits}bit${bits === 32 ? "float" : ""}.wav`);
      setStatus(
        `Exported ${bits}-bit WAV (${(blob.size / 1048576).toFixed(2)} MB, dither: ${bits === 32 ? "n/a" : dither}) | Verified: ${verification.finalLUFS.toFixed(1)} LUFS, True Peak ${verification.verifiedTruePeakDb.toFixed(2)} dBTP (${verification.ceilingPassed ? "PASS" : "OVER"})`
      );
    } catch (err) {
      setStatus(`Export failed: ${err.message}`);
    }
  });

  // Export Stems (one WAV per track)
  const stemsBtn = $("btnExportStems");
  if (stemsBtn) {
    stemsBtn.addEventListener("click", async () => {
      if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
      const fmtVal = $("exportBits").value;
      const bits = Number(fmtVal) === 16 ? 16 : Number(fmtVal) === 32 ? 32 : 24;
      const dither = $("exportDither")?.value || "tpdf";
      setStatus(`Rendering ${engine.tracks.length} stem(s) as ${bits}-bit WAV...`);
      try {
        const stems = await engine.exportStems({ bitDepth: bits, dither });
        stems.forEach((st, idx) => {
          const safeName = st.name.replace(/[^a-z0-9_-]+/gi, "_");
          setTimeout(() => triggerDownload(st.blob, `AetherMixPro_Stem_${safeName}_${bits}bit.wav`), idx * 250);
        });
        setStatus(`Exported ${stems.length} stem WAV file(s) (${bits}-bit).`);
      } catch (err) {
        setStatus(`Stems export failed: ${err.message}`);
      }
    });
  }

  requestAnimationFrame(animationLoop);
}

/**
 * Lightweight hooks so feature panels (history, reference A/B, storage) can observe transport and
 * track-list mutations without coupling UI modules.
 */
export const hooks = { beforeDemo: null, commitAction: null };
const transportListeners = new Set();
export function onTransport(fn) { transportListeners.add(fn); }
function emitTransport(ev) { for (const fn of transportListeners) { try { fn(ev); } catch (e) { console.error(e); } } }

/** Refresh every control in the DOM from the current AudioEngine state (used after undo, redo, presets, sessions). */
export function syncUIFromEngine() {
  if (!engine.masterEQ) return;
  const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };
  const setChk = (id, v) => { const el = $(id); if (el) el.checked = Boolean(v); };
  const setTxt = (id, t) => { const el = $(id); if (el) el.textContent = t; };

  renderEqControls();
  renderMultibandControls();
  renderTracks();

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

  // Sync Aux Send/Return Buses
  if (engine.reverbBus) {
    const rs = engine.reverbBus.getState();
    setChk("auxRevBypass", rs.bypass);
    setVal("auxRevRet", rs.returnDb); setTxt("auxRevRetVal", rs.returnDb.toFixed(1) + " dB");
    setVal("auxRevSize", rs.effect.size); setTxt("auxRevSizeVal", Math.round(rs.effect.size * 100) + "%");
    setVal("auxRevDecay", rs.effect.decay); setTxt("auxRevDecayVal", rs.effect.decay.toFixed(1) + " s");
    setVal("auxRevPre", Math.round(rs.effect.predelay * 1000)); setTxt("auxRevPreVal", Math.round(rs.effect.predelay * 1000) + " ms");
    setVal("auxRevDamp", rs.effect.damping); setTxt("auxRevDampVal", Math.round(rs.effect.damping) + " Hz");
  }
  if (engine.delayBus) {
    const ds = engine.delayBus.getState();
    setChk("auxDlyBypass", ds.bypass);
    setVal("auxDlyRet", ds.returnDb); setTxt("auxDlyRetVal", ds.returnDb.toFixed(1) + " dB");
    setChk("auxDlySync", ds.effect.sync);
    setVal("auxDlyBpm", ds.effect.bpm);
    setVal("auxDlyDiv", ds.effect.division);
    setChk("auxDlyPingPong", ds.effect.pingPong);
    setVal("auxDlyTime", Math.round(ds.effect.timeSec * 1000)); setTxt("auxDlyTimeVal", Math.round(ds.effect.timeSec * 1000) + " ms");
    setVal("auxDlyFb", ds.effect.feedback); setTxt("auxDlyFbVal", Math.round(ds.effect.feedback * 100) + "%");
    setVal("auxDlyFilt", ds.effect.filterFreq); setTxt("auxDlyFiltVal", Math.round(ds.effect.filterFreq) + " Hz");
  }

  setVal("masterVol", engine.masterVolumeDb); setTxt("masterVolVal", engine.masterVolumeDb.toFixed(1) + " dB");
  const loopBtn = $("btnLoop");
  if (loopBtn) loopBtn.classList.toggle("active-on", engine.loop);
  drawEqCurve();
}

window.addEventListener("DOMContentLoaded", async () => {
  bootstrap();
  // v1.3 AUTOMATION: mount the automation lanes panel and hook transport/offline playback
  try {
    const autoUi = await import("./automation-ui.js");
    window.AetherMixAutomation = autoUi.initAutomationUI(engine, { setStatus });
  } catch (err) {
    console.error("AetherMix: automation panel failed to initialise", err);
  }
  try {
    const panels = await import("./panels.js");
    panels.initPanels({ engine, syncUIFromEngine, setStatus, ensureAnalyzer, hooks, onTransport, loudnessGraph, vectorscope });
  } catch (err) {
    console.error("AetherMix: feature panels failed to initialise", err);
    setStatus("Some panels failed to load: " + err.message);
  }
  try {
    initInteractiveEq({ engine, syncUIFromEngine, setStatus }); // v1.3 EQ
  } catch (err) {
    console.error("AetherMix: interactive EQ failed to initialise", err);
  }
});

import "./dsp/dsp-ui.js"; // v1.3 DSP: mastering DSP panel + insert editors
import "./dsp/spectral-ducking-ui.js"; // v1.6 M2: STFT spectral ducking (#91) live controls
import "./pdc-ui.js"; // v1.6 M3: Automatic PDC (#89) & BP-2 phase alignment UI
import "./dsp/track-tools-ui.js"; // v1.6 M4/M5: Track Repair (BP-1) & Time/Pitch (#63) UI
import "./v16-studio-ux.js"; // v1.6 M6: Master A/B, Markers & Zoom, Shortcuts Overlay, Delivery & BP-4 Audit
import "./stem-ref-ui.js"; // v1.7 M4: Multi-track stem batch ZIP export & loudness-matched A/B reference
import "./midi-ui.js"; // v1.7 M5: WebMIDI hardware controller CC mapping & MIDI learn
import "./preset-morph-ui.js"; // v1.7 M6: Master snapshot morphing & genre calibration assistant
import "./sidechain-ui.js"; // v1.8 M1: Live external sidechain router for specproc & mbsidechain
import "./album-sequencer-ui.js"; // v1.8 M2: Album mastering sequencer & CUE sheet
import "./clip-editing-ui.js"; // v1.8 M4: Non-destructive clip fades & BPM beat-grid snapping
import "./project-archive-ui.js"; // v1.8 M5: Single-file .aethermix project archive
import "./qc-report-ui.js"; // v1.8 M8: Mastering QC & Mix Diagnostics report
import "./analysis/bark-cmaes-ui.js"; // v2.1 M1: 24-Band Bark Masking, CMA-ES Mastering & .fmx Snapshot UI
import "./dsp/resonance-notch-ui.js"; // v2.1 M2: Auto-Notch Spur Scanner & Live Resonance Suppressor UI
import "./analysis/bark-ref-match-ui.js"; // v2.1 M4: Reference Bark Spectral Matching & Blind A/B Test UI
import "./dsp/headroom-budget-ui.js"; // v2.2 M1: Stem-to-Master Headroom Budget & True-Peak Bus Limiter UI
import "./analysis/phase-sub-ui.js"; // v2.2 M2: Dynamic Phase-Alignment & Sub-Bass Mono Crossover Visualizer
import "./session-templates-ui.js"; // v2.2 M3: Session Template Library & Genre Mastering Chains
import "./delivery-verifier-ui.js"; // v2.2 M4: Streaming FLAC Download & Delivery Metadata Verifier
import "./analysis/mix-readiness-ui.js"; // v2.2 M5: Pre-Master Mix-Readiness Checklist & 1-Click Fixes
import "./dsp/ms-imager-ui.js"; // v2.3 M1: M/S Dynamic EQ & Band-Split Imager + Goniometer
import "./low-latency-ui.js"; // v2.3 M2: Zero-Latency / Low-Latency Live Monitoring Mode
import "./multi-platform-batch-ui.js"; // v2.3 M3: Multi-Platform Batch Master Renderer
import "./analysis/abc-comparator-ui.js"; // v2.3 M4: 3-Way A/B/C Master Comparator & Bark Diff
import "./workspace-presets-ui.js"; // v2.3 M5: Keyboard Studio Navigation & Collapsible Workspace Presets
import "./analysis/spectral-match-blender-ui.js"; // v2.4 M1: Multi-Reference Spectral Match EQ Blender
import "./dsp/stem-ducking-matrix-ui.js"; // v2.4 M2: Stem-Aware Bus Glue & Sidechain Ducking Matrix
import "./analysis/downmix-qc-ui.js"; // v2.4 M3: Broadcast & Dolby/Spatial Downmix QC Suite
import "./macro-morph-pad-ui.js"; // v2.4 M4: Mastering Macro Designer & X/Y Morph Pad
import "./session-diff-ui.js"; // v2.4 M5: Session Diff & Project Snapshot History Browser
import "./dsp/multiband-limiter-ui.js"; // v2.5 M1: True-Peak Lookahead 4-Band Multiband Limiter
import "./rf64-export-ui.js"; // v2.5 M2: RF64/W64 (>4GB) & 5.1 Surround Export
import "./analysis/translation-sim-ui.js"; // v2.5 M3: Automated Mix-Bus Translation Simulator
import "./dsp/modulation-matrix-ui.js"; // v2.5 M4: Tempo-Synced LFO & Envelope Modulation Matrix
import "./stem-organizer-ui.js"; // v2.5 M5: Stem Auto-Coloring, Grouping Presets & Cue-Marker Export
import "./dsp/binaural-hrtf-ui.js"; // v2.6 M1: Binaural 5.1/7.1.4 Virtual Room & Head-Tracked HRTF Monitor
import "./adm-bwf-ui.js"; // v2.6 M2: Broadcast ADM BWF (axml/chna) Spatial Metadata Writer & Verifier
import "./dsp/demasking-autoeq-ui.js"; // v2.6 M3: Real-Time Dynamic De-Masking Auto-EQ
import "./comping-lanes-ui.js"; // v2.6 M4: Multi-Take Comping Lanes & Swipe-Comp Editor
import "./analysis/chord-key-detector-ui.js"; // v2.7 M1: Polyphonic Chord & Key Detector + Harmonic Clashes
import "./dsp/spectral-dereverb-ui.js"; // v2.7 M2: Spectral De-Reverb & Room-Tail Suppressor
import "./dsp/spatial-object-panner-ui.js"; // v2.7 M3: Loudness-Normalized 3D Spatial Object Panner -> ADM
import "./broadcast-compliance-ui.js"; // v2.7 M4: Broadcast Loudness Compliance Auto-Fixer
import "./mix-notes-ui.js"; // v2.7 M5: Interactive Mix Notes & JSON Review Pack
import "./dsp/pitch-autotuner-ui.js"; // v2.8 M1: Scale-Locked Vocal Pitch & Formant Auto-Tuner
import "./dsp/stem-separator-ui.js"; // v2.8 M2: HPSS + Mid-Side Vocal-Center Stem Separator
import "./dsp/analog-media-master-ui.js"; // v2.8 M3: Vinyl & Cassette RIAA/Lathe Simulation
import "./collab-session-merge-ui.js"; // v2.8 M4: Collaborative Session Merge & CRDT Mix-Note Diffing
import "./dsp/convolution-reverb-ui.js"; // v2.9 M1: Partitioned Convolution Reverb & IR Loader
import "./dsp/multiband-transient-shaper-ui.js"; // v2.9 M2: Multi-Band Transient Shaper
import "./stem-loudness-optimizer-ui.js"; // v2.9 M3: Stem-Level Loudness & DR Optimizer
import "./mackie-hui-bridge-ui.js"; // v2.9 M4: Mackie/HUI Bi-Directional MIDI Bridge
import "./mastering-certificate-ui.js"; // v2.9 M5: Audio Mastering Certificate & HTML/SVG Spec Sheet
import "./dsp/conv-worklet-ui.js"; // v3.0 M1: Zero-Latency Non-Uniform Convolution Worklet Kernel
import "./dsp/spectral-deesser-ui.js"; // v3.0 M2: Dynamic Spectral De-Esser
import "./interchange-export-ui.js"; // v3.0 M3: OpenTimelineIO & DAWproject XML Export
import "./reference-playlist-ui.js"; // v3.0 M4: Reference Playlist Manager & Genre Target Auto-Classifier
import "./release-bundle-ui.js"; // v3.0 M5: One-Click Release Bundle Generator
import "./ui-coherence.js"; // v2.7 M6: Dark Pro Tabbed Studio Drawer & UI/UX Coherence Pass

// v1.3 MIXER: mixer workflow (reorder, rename, colours, console view, groups, VCAs)
window.addEventListener("DOMContentLoaded", async () => {
  try {
    const mixerUi = await import("./mixer-ui.js");
    mixerUi.initMixerUI();
  } catch (err) {
    console.error("AetherMix: mixer workflow failed to initialise", err);
  }
});
