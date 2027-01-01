const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/**
 * AetherMix Pro v1.8 Milestone 4 (V18-4) — Clip Fades & BPM Beat-Grid Snapping UI.
 */

import { engine } from "./ui.js";
import { ClipFadeController, snapTimeToBeatGrid, evalFadeCurve, computeFadeHandleGeometry, hitTestFadeHandle, dragFadeHandleToSec } from "./clip-editing.js";

const $ = (id) => document.getElementById(id);
let fadeCtrl = null;
let fadeOverlay = null;
let activeDrag = null;
let previewFade = null;

function syncTracks() {
  const sel = $("ceTrackSelect");
  if (!sel) return;
  const tracks = engine.tracks || [];
  const prev = sel.value;
  sel.innerHTML = tracks.length
    ? tracks.map((t) => '<option value="' + t.id + '">' + t.name + "</option>").join("")
    : '<option value="">(No tracks)</option>';
  if (prev && tracks.some((t) => t.id === prev)) sel.value = prev;
  if ($("btnCeRevert") && fadeCtrl) $("btnCeRevert").disabled = !fadeCtrl.hasOriginal(sel.value);
}

function buildPanel() {
  if ($("clipEditPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const curves = '<option value="equal_power">Equal Power</option><option value="linear">Linear</option><option value="scurve">S-Curve</option><option value="exponential">Exponential</option><option value="logarithmic">Logarithmic</option>';
  const sec = document.createElement("section");
  sec.id = "clipEditPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Clip Fades, Crossfades and Beat-Grid Snapping");
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Clip Fades, Crossfades &amp; Beat-Grid Snapping <span class="muted-label">(v1.8)</span></h2>' +
    '<span class="muted-label">Non-destructive fade-in/out curves + musical BPM grid quantization</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label>Track <select id="ceTrackSelect"></select></label>' +
    '<label>Fade In (s) <input type="number" id="ceFadeIn" value="0.05" min="0" max="5" step="0.01" style="width:58px"></label>' +
    '<label>Curve <select id="ceCurveIn">' + curves + "</select></label>" +
    '<label>Fade Out (s) <input type="number" id="ceFadeOut" value="0.10" min="0" max="5" step="0.01" style="width:58px"></label>' +
    '<label>Curve <select id="ceCurveOut">' + curves + "</select></label>" +
    '<button id="btnCeApply" class="primary">Apply Clip Fades</button>' +
    '<button id="btnCeRevert" disabled>Revert</button>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label class="inline-check"><input type="checkbox" id="ceSnapOn" checked> Beat-Grid Snap</label>' +
    '<label>BPM <input type="number" id="ceBpm" value="120" min="40" max="240" step="1" style="width:56px"></label>' +
    '<label>Grid <select id="ceSubdiv"><option value="0.25">Bar</option><option value="1" selected>1/4 Beat</option><option value="2">1/8</option><option value="4">1/16</option></select></label>' +
    '<button id="btnCeSnapPlayhead">Snap Playhead</button>' +
    '<span id="ceStatus" class="muted-label" role="status" aria-live="polite">Ready</span>' +
    "</div>";

  mainCol.appendChild(sec);
  syncTracks();

  $("ceTrackSelect")?.addEventListener("change", () => {
    if ($("btnCeRevert") && fadeCtrl) $("btnCeRevert").disabled = !fadeCtrl.hasOriginal($("ceTrackSelect").value);
  });

  const syncOverlayOnInput = () => drawFadeOverlay();
  $("ceFadeIn")?.addEventListener("input", syncOverlayOnInput);
  $("ceFadeOut")?.addEventListener("input", syncOverlayOnInput);
  $("ceCurveIn")?.addEventListener("change", syncOverlayOnInput);
  $("ceCurveOut")?.addEventListener("change", syncOverlayOnInput);

  $("btnCeApply")?.addEventListener("click", () => {
    const trId = $("ceTrackSelect")?.value;
    const res = fadeCtrl.apply(trId, {
      fadeInSec: Number($("ceFadeIn")?.value ?? 0.05),
      fadeOutSec: Number($("ceFadeOut")?.value ?? 0.1),
      fadeInCurve: $("ceCurveIn")?.value || "equal_power",
      fadeOutCurve: $("ceCurveOut")?.value || "equal_power",
    });
    if ($("ceStatus")) $("ceStatus").textContent = res.ok ? ("Applied fades (" + res.fadeInSec + "s / " + res.fadeOutSec + "s).") : res.error;
    if ($("btnCeRevert")) $("btnCeRevert").disabled = !fadeCtrl.hasOriginal(trId);
    drawFadeOverlay();
  });

  $("btnCeRevert")?.addEventListener("click", () => {
    const trId = $("ceTrackSelect")?.value;
    if (fadeCtrl.revert(trId)) {
      if ($("ceStatus")) $("ceStatus").textContent = "Reverted clip fades.";
      if ($("btnCeRevert")) $("btnCeRevert").disabled = true;
      drawFadeOverlay();
    }
  });

  $("btnCeSnapPlayhead")?.addEventListener("click", () => {
    const bpm = Number($("ceBpm")?.value ?? 120);
    const sub = Number($("ceSubdiv")?.value ?? 1);
    const cur = typeof engine.getCurrentTime === "function" ? engine.getCurrentTime() : 0;
    const snapped = snapTimeToBeatGrid(cur, bpm, sub);
    if (typeof engine.seek === "function") engine.seek(snapped);
    if ($("ceStatus")) $("ceStatus").textContent = "Snapped playhead to " + snapped.toFixed(3) + "s (" + bpm + " BPM).";
  });
}

function getActiveTrack() {
  const trId = $("ceTrackSelect")?.value;
  return (engine.tracks || []).find((t) => t.id === trId) || (engine.tracks || [])[0] || null;
}

function getOverlayFadeParams(tr) {
  if (previewFade) return previewFade;
  const st = tr && fadeCtrl ? fadeCtrl.getFadeState(tr.id) : null;
  if (st && (st.fadeInSec > 0 || st.fadeOutSec > 0)) return st;
  return {
    fadeInSec: Number($("ceFadeIn")?.value ?? 0),
    fadeOutSec: Number($("ceFadeOut")?.value ?? 0),
    fadeInCurve: $("ceCurveIn")?.value || "equal_power",
    fadeOutCurve: $("ceCurveOut")?.value || "equal_power",
  };
}

function drawFadeOverlay() {
  if (!fadeOverlay) return;
  const ctx = fadeOverlay.getContext("2d");
  if (!ctx) return;
  const w = fadeOverlay.width;
  const h = fadeOverlay.height;
  ctx.clearRect(0, 0, w, h);
  const tr = getActiveTrack();
  if (!tr || !tr.buffer) return;
  const dur = tr.buffer.duration || (tr.buffer.length / (tr.buffer.sampleRate || 48000));
  if (dur <= 0) return;

  const fp = getOverlayFadeParams(tr);
  const g = computeFadeHandleGeometry(w, h, dur, fp.fadeInSec, fp.fadeOutSec);

  // Shade fade-in ramp
  if (g.inX > 1) {
    ctx.save();
    ctx.fillStyle = "rgba(80, 210, 255, 0.16)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(g.inX, 0);
    for (let i = 20; i >= 0; i--) {
      const u = i / 20;
      const px = u * g.inX;
      const py = (1 - evalFadeCurve(u, fp.fadeInCurve)) * h;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#5eead4";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const px = u * g.inX;
      const py = (1 - evalFadeCurve(u, fp.fadeInCurve)) * h;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Shade fade-out ramp
  if (w - g.outX > 1) {
    const span = w - g.outX;
    ctx.save();
    ctx.fillStyle = "rgba(255, 180, 80, 0.16)";
    ctx.beginPath();
    ctx.moveTo(g.outX, 0);
    ctx.lineTo(w, 0);
    for (let i = 20; i >= 0; i--) {
      const u = i / 20;
      const px = g.outX + u * span;
      const py = (1 - evalFadeCurve(1 - u, fp.fadeOutCurve)) * h;
      ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const px = g.outX + u * span;
      const py = (1 - evalFadeCurve(1 - u, fp.fadeOutCurve)) * h;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Draw draggable corner handles
  const drawHandle = (hx, hy, color, active) => {
    ctx.save();
    ctx.fillStyle = active ? "#ffffff" : color;
    ctx.strokeStyle = "#0b111c";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(Math.max(7, Math.min(w - 7, hx)), hy, active ? 7 : 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };
  drawHandle(g.inX, g.inY, "#5eead4", activeDrag === "in");
  drawHandle(g.outX, g.outY, "#fbbf24", activeDrag === "out");
}

function mountTimelineFadeHandles() {
  const wf = $("waveformCanvas");
  if (!wf || $("waveformFadeOverlay")) return;
  const wrap = document.createElement("div");
  wrap.id = "waveformFadeWrap";
  wrap.style.cssText = "position:relative;width:100%;display:block";
  wf.parentNode.insertBefore(wrap, wf);
  wrap.appendChild(wf);

  const ov = document.createElement("canvas");
  ov.id = "waveformFadeOverlay";
  ov.width = wf.width || 600;
  ov.height = wf.height || 92;
  ov.tabIndex = 0;
  ov.setAttribute("role", "slider");
  ov.setAttribute("aria-label", "Timeline clip fade handles (drag corner handles or use Left/Right arrows for fade-in, Shift+Left/Right for fade-out)");
  ov.style.cssText = "position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:none";
  wrap.appendChild(ov);
  fadeOverlay = ov;

  const toCanvasCoords = (ev) => {
    const rect = ov.getBoundingClientRect();
    const scaleX = ov.width / Math.max(1, rect.width);
    const scaleY = ov.height / Math.max(1, rect.height);
    return {
      x: (ev.clientX - rect.left) * scaleX,
      y: (ev.clientY - rect.top) * scaleY,
    };
  };

  ov.addEventListener("pointerdown", (ev) => {
    const tr = getActiveTrack();
    if (!tr || !tr.buffer) return;
    const dur = tr.buffer.duration || (tr.buffer.length / (tr.buffer.sampleRate || 48000));
    const pt = toCanvasCoords(ev);
    const fp = getOverlayFadeParams(tr);
    const hit = hitTestFadeHandle(pt.x, pt.y, ov.width, ov.height, dur, fp.fadeInSec, fp.fadeOutSec, 18);
    if (hit) {
      ev.preventDefault();
      activeDrag = hit;
      previewFade = { ...fp };
      try { ov.setPointerCapture(ev.pointerId); } catch {}
      drawFadeOverlay();
    } else {
      // Forward click-to-seek to the timeline
      const frac = Math.max(0, Math.min(1, pt.x / ov.width));
      if (typeof engine.seek === "function") engine.seek(frac * engine.getDuration());
    }
  });

  ov.addEventListener("pointermove", (ev) => {
    const tr = getActiveTrack();
    if (!tr || !tr.buffer) return;
    const dur = tr.buffer.duration || (tr.buffer.length / (tr.buffer.sampleRate || 48000));
    const pt = toCanvasCoords(ev);
    if (!activeDrag) {
      const fp = getOverlayFadeParams(tr);
      const hit = hitTestFadeHandle(pt.x, pt.y, ov.width, ov.height, dur, fp.fadeInSec, fp.fadeOutSec, 18);
      ov.style.cursor = hit ? "ew-resize" : "crosshair";
      return;
    }
    const other = activeDrag === "in" ? previewFade.fadeOutSec : previewFade.fadeInSec;
    const sec = dragFadeHandleToSec(activeDrag, pt.x, ov.width, dur, other);
    if (activeDrag === "in") {
      previewFade.fadeInSec = sec;
      if ($("ceFadeIn")) $("ceFadeIn").value = String(sec);
    } else {
      previewFade.fadeOutSec = sec;
      if ($("ceFadeOut")) $("ceFadeOut").value = String(sec);
    }
    drawFadeOverlay();
  });

  const finishDrag = (ev) => {
    if (!activeDrag || !previewFade) return;
    const tr = getActiveTrack();
    const applied = { ...previewFade };
    activeDrag = null;
    previewFade = null;
    try { ov.releasePointerCapture(ev.pointerId); } catch {}
    if (tr && fadeCtrl) {
      const res = fadeCtrl.apply(tr.id, applied);
      if ($("ceStatus")) $("ceStatus").textContent = res.ok ? ("Dragged fades (" + res.fadeInSec + "s / " + res.fadeOutSec + "s).") : res.error;
      if ($("btnCeRevert")) $("btnCeRevert").disabled = !fadeCtrl.hasOriginal(tr.id);
    }
    drawFadeOverlay();
  };
  ov.addEventListener("pointerup", finishDrag);
  ov.addEventListener("pointercancel", finishDrag);

  ov.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    const tr = getActiveTrack();
    if (!tr || !tr.buffer) return;
    ev.preventDefault();
    const delta = ev.key === "ArrowRight" ? 0.05 : -0.05;
    const fp = getOverlayFadeParams(tr);
    const dur = tr.buffer.duration || 1;
    const next = { ...fp };
    if (ev.shiftKey) {
      next.fadeOutSec = Number(Math.max(0, Math.min(Math.min(5, dur - next.fadeInSec), next.fadeOutSec + delta)).toFixed(3));
      if ($("ceFadeOut")) $("ceFadeOut").value = String(next.fadeOutSec);
    } else {
      next.fadeInSec = Number(Math.max(0, Math.min(Math.min(5, dur - next.fadeOutSec), next.fadeInSec + delta)).toFixed(3));
      if ($("ceFadeIn")) $("ceFadeIn").value = String(next.fadeInSec);
    }
    const res = fadeCtrl.apply(tr.id, next);
    if ($("ceStatus")) $("ceStatus").textContent = res.ok ? ("Adjusted fades (" + res.fadeInSec + "s / " + res.fadeOutSec + "s).") : res.error;
    if ($("btnCeRevert")) $("btnCeRevert").disabled = !fadeCtrl.hasOriginal(tr.id);
    drawFadeOverlay();
  });

  drawFadeOverlay();
}

function boot() {
  fadeCtrl = new ClipFadeController(engine);
  buildPanel();
  mountTimelineFadeHandles();
  engine.onChange(() => { syncTracks(); drawFadeOverlay(); });
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.clipEditing = { controller: fadeCtrl, snapTimeToBeatGrid, drawFadeOverlay, computeFadeHandleGeometry, hitTestFadeHandle, dragFadeHandleToSec };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
