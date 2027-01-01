/**
 * AetherMix Pro — Automation Timeline UI (v1.3)
 *
 * Renders an "Automation" panel under the mixer: one timeline row per track (mini waveform)
 * with automation lanes underneath, plus a Master row. All rows share one time axis and a
 * common playhead, so lanes line up with the waveforms.
 *
 * Editing
 *   click empty lane      add breakpoint
 *   drag point            move (optional snap to grid)
 *   double-click point    delete
 *   Delete / Backspace    delete selected points
 *   drag empty area       box select
 *   Shift+click           toggle point selection
 *   hover                 value tooltip
 *   segment curve         Linear / Exp / Hold buttons apply to the selected points' outgoing segments
 *
 * Recording: in Write / Touch / Latch modes, mixer faders, pans, sends, mute buttons, track EQ
 * sliders and the master volume / limiter ceiling controls are captured while playing.
 */

import {
  describeParam,
  parseKey,
  trackKey,
  masterKey,
  AUTOMATION_MODES,
  TRACK_PARAM_IDS,
  MASTER_PARAM_IDS
} from "./automation.js";

const escapeTrackText = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

import { AutomationEngine, readBaseValue } from "./automation-engine.js";
import { captureSessionState } from "./presets.js";

const HEADER_W = 190;
const RULER_H = 22;
const TRACK_H = 46;
const LANE_H = 64;
const POINT_R = 4.5;
const HIT_R = 8;

const MODE_HELP = {
  off: "Automation ignored",
  read: "Plays back existing automation",
  write: "Records control moves while playing; keeps writing the last value until stop",
  touch: "Records only while a control is held; returns to existing automation on release",
  latch: "Records from the first touch until playback stops"
};

export class AutomationPanel {
  /**
   * @param {import("./audio-engine.js").AudioEngine} engine
   * @param {{ setStatus?: (s: string) => void }} [opts]
   */
  constructor(engine, opts = {}) {
    this.engine = engine;
    this.setStatus = opts.setStatus || (() => {});
    this.auto = new AutomationEngine(engine);
    this.store = this.auto.store;
    this.selection = new Map(); // laneKey -> Set(pointId)
    this.collapsed = new Set(); // track ids whose lanes are hidden
    this.showMaster = true;
    this.hover = null;
    this.drag = null;
    this.layout = [];
    this.duration = 1;
    this.cssWidth = 800;
    this.cssHeight = 100;
    this.lastTracksSig = "";
    this.gestureBefore = null;
  }

  /* ---------------------------------------------------------------- *
   * DOM
   * ---------------------------------------------------------------- */

  mount() {
    if (document.getElementById("automationPanel")) return;
    const section = document.createElement("section");
    section.className = "panel automation-panel";
    section.id = "automationPanel";
    section.innerHTML = `
      <div class="panel-header auto-header">
        <h2>Automation Lanes</h2>
        <div class="auto-toolbar">
          <span class="muted-label">Mode</span>
          <div class="auto-modes" id="autoModes">
            ${AUTOMATION_MODES.map((m) => `<button class="btn-mini auto-mode" data-auto-mode="${m}" title="${MODE_HELP[m]}">${m[0].toUpperCase() + m.slice(1)}</button>`).join("")}
          </div>
          <label class="muted-label" title="Snap new and moved points to the grid"><input type="checkbox" id="autoSnap" /> Snap</label>
          <select id="autoSnapDiv" title="Snap grid">
            <option value="0.5">1/2 s</option>
            <option value="0.25" selected>1/4 s</option>
            <option value="0.125">1/8 s</option>
            <option value="0.05">50 ms</option>
          </select>
          <span class="auto-sep"></span>
          <span class="muted-label">Segment</span>
          <button class="btn-mini" data-auto-curve="linear" title="Linear ramp for the segment after each selected point">Linear</button>
          <button class="btn-mini" data-auto-curve="exponential" title="Exponential (slow start) curve for the segment after each selected point">Exp</button>
          <button class="btn-mini" data-auto-curve="hold" title="Hold / step: keep the value until the next point">Hold</button>
          <button class="btn-mini" id="autoDeleteSel" title="Delete selected points (Delete)">Delete Sel</button>
          <button class="btn-mini" id="autoClearLane" title="Delete all points of lanes that have selected points">Clear Lane</button>
          <span id="autoReadout" class="auto-readout"></span>
        </div>
      </div>
      <div class="auto-body">
        <div class="auto-headers" id="autoHeaders"></div>
        <div class="auto-scroll" id="autoScroll">
          <canvas id="automationCanvas"></canvas>
          <div id="autoTooltip" class="auto-tooltip" hidden></div>
        </div>
      </div>
      <div class="auto-hint muted-label">Click: add point · Drag: move · Double-click / Delete: remove · Drag empty space: box select · Shift+click: toggle selection · Right-click point: cycle curve · Click ruler: seek</div>
    `;
    const mixer = document.getElementById("tracksContainer");
    const mixerPanel = mixer ? mixer.closest("section") : null;
    if (mixerPanel && mixerPanel.parentNode) mixerPanel.parentNode.insertBefore(section, mixerPanel.nextSibling);
    else document.body.appendChild(section);

    if (!document.querySelector('link[href$="automation.css"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "./src/automation.css";
      document.head.appendChild(link);
    }

    this.section = section;
    this.headers = section.querySelector("#autoHeaders");
    this.scroll = section.querySelector("#autoScroll");
    this.canvas = section.querySelector("#automationCanvas");
    this.tooltip = section.querySelector("#autoTooltip");
    this.readout = section.querySelector("#autoReadout");

    this.bindToolbar();
    this.bindCanvas();
    this.bindRecording();

    this.auto.install();
    this.store.onChange(() => this.refresh());
    this.engine.onChange(() => this.refresh());

    this.auto.onRecordCommit = () => { this.recordBefore = captureSessionState(this.engine); };
    this.auto.onRecordDone = () => {
      if (this.recordBefore) this.commitHistory("Record automation", this.recordBefore);
      this.recordBefore = null;
    };

    setInterval(() => this.auto.sampleHeldWrites(), 40);
    const loop = () => { this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    this.refresh();
  }

  bindToolbar() {
    this.section.querySelectorAll("[data-auto-mode]").forEach((b) =>
      b.addEventListener("click", () => {
        this.store.setMode(b.dataset.autoMode);
        this.setStatus("Automation mode: " + b.dataset.autoMode.toUpperCase() + " — " + MODE_HELP[b.dataset.autoMode]);
      })
    );
    const snap = this.section.querySelector("#autoSnap");
    snap.addEventListener("change", () => { this.store.snap = snap.checked; });
    const div = this.section.querySelector("#autoSnapDiv");
    div.addEventListener("change", () => { this.store.snapDivision = Number(div.value) || 0.25; });
    this.section.querySelectorAll("[data-auto-curve]").forEach((b) =>
      b.addEventListener("click", () => this.applyCurveToSelection(b.dataset.autoCurve))
    );
    this.section.querySelector("#autoDeleteSel").addEventListener("click", () => this.deleteSelection());
    this.section.querySelector("#autoClearLane").addEventListener("click", () => this.clearSelectedLanes());
  }

  /* ---------------------------------------------------------------- *
   * History
   * ---------------------------------------------------------------- */

  capture() {
    return JSON.stringify(this.store.toJSON());
  }

  history() {
    return window.AetherMix && window.AetherMix.history ? window.AetherMix.history : null;
  }

  /** Record an undo step. HistoryManager snapshots come from captureSessionState, which includes automation. */
  commitHistory(label, before) {
    const h = this.history();
    if (!h || !before) return;
    h.recordSnapshot(label, before, captureSessionState(this.engine));
  }

  beginEdit(label) {
    this.editLabel = label;
    this.sessionBefore = captureSessionState(this.engine);
  }

  endEdit() {
    if (this.sessionBefore) this.commitHistory(this.editLabel || "Edit automation", this.sessionBefore);
    this.sessionBefore = null;
  }

  /* ---------------------------------------------------------------- *
   * Layout
   * ---------------------------------------------------------------- */

  rows() {
    const rows = [];
    for (const tr of this.engine.tracks) {
      rows.push({ kind: "track", track: tr, id: tr.id, label: tr.name, color: tr.color });
      if (this.collapsed.has(tr.id)) continue;
      for (const l of this.store.visibleLanesForTrack(tr.id)) rows.push({ kind: "lane", lane: l, track: tr });
    }
    rows.push({ kind: "master", id: "master", label: "Master", color: "#e2e8f0" });
    if (this.showMaster) {
      for (const l of this.store.visibleMasterLanes()) rows.push({ kind: "lane", lane: l, track: null });
    }
    return rows;
  }

  refresh() {
    this.buildHeaders();
  }

  paramOptions(scope, ownerId) {
    const ids = scope === "master" ? MASTER_PARAM_IDS : TRACK_PARAM_IDS;
    return ids.map((p) => {
      const key = scope === "master" ? masterKey(p) : trackKey(ownerId, p);
      const lane = this.store.getLane(key);
      const d = describeParam(key);
      const mark = lane && lane.points.length ? " ●" : "";
      return `<option value="${key}" ${lane && lane.visible ? "disabled" : ""}>${d.label}${mark}</option>`;
    }).join("");
  }

  buildHeaders() {
    if (!this.headers) return;
    const rows = this.rows();
    const sig = JSON.stringify(rows.map((r) => [r.kind, r.id || r.lane.key, r.label, r.lane ? r.lane.points.length : 0,
      r.kind !== "lane" ? this.paramSignature(r) : ""])) + this.store.mode + this.store.snap + [...this.collapsed].join(",");
    if (sig === this.lastTracksSig) return;
    this.lastTracksSig = sig;

    let html = `<div class="auto-h-row auto-h-ruler" style="height:${RULER_H}px"><span>Timeline</span></div>`;
    for (const r of rows) {
      if (r.kind === "lane") {
        const d = describeParam(r.lane.key);
        const owner = r.track ? r.track.name : "Master";
        html += `<div class="auto-h-row auto-h-lane" style="height:${LANE_H}px">
          <span class="auto-lane-dot" style="background:${d.color}"></span>
          <span class="auto-lane-name" title="${escapeTrackText(owner)} — ${d.label}">${d.label}</span>
          <span class="auto-lane-pts">${r.lane.points.length} pt</span>
          <button class="insert-btn" data-auto-hide="${r.lane.key}" title="Hide lane (keeps its automation)">×</button>
        </div>`;
      } else {
        const isMaster = r.kind === "master";
        const collapsed = isMaster ? !this.showMaster : this.collapsed.has(r.id);
        const scope = isMaster ? "master" : "track";
        html += `<div class="auto-h-row auto-h-track" style="height:${TRACK_H}px; border-left: 3px solid ${r.color}">
          <div class="auto-track-line">
            <button class="insert-btn" data-auto-collapse="${r.id}" title="Show/hide lanes">${collapsed ? "▸" : "▾"}</button>
            <span class="auto-track-name" title="${escapeTrackText(r.label)}">${escapeTrackText(r.label)}</span>
          </div>
          <div class="auto-track-line">
            <select data-auto-add="${scope}:${r.id}" title="Show an automation lane">
              <option value="">+ Lane…</option>
              ${this.paramOptions(scope, r.id)}
            </select>
          </div>
        </div>`;
      }
    }
    this.headers.innerHTML = html;

    this.headers.querySelectorAll("[data-auto-hide]").forEach((b) =>
      b.addEventListener("click", () => {
        const lane = this.store.getLane(b.dataset.autoHide);
        if (lane) { lane.visible = false; this.store.emit("view"); }
      })
    );
    this.headers.querySelectorAll("[data-auto-collapse]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.autoCollapse;
        if (id === "master") this.showMaster = !this.showMaster;
        else if (this.collapsed.has(id)) this.collapsed.delete(id);
        else this.collapsed.add(id);
        this.refresh();
      })
    );
    this.headers.querySelectorAll("[data-auto-add]").forEach((sel) =>
      sel.addEventListener("change", () => {
        if (!sel.value) return;
        const lane = this.store.getLane(sel.value, true);
        lane.visible = true;
        const { scope, trackId } = parseKey(sel.value);
        if (scope === "master") this.showMaster = true; else this.collapsed.delete(trackId);
        this.store.emit("view");
      })
    );
    this.section.querySelectorAll("[data-auto-mode]").forEach((b) =>
      b.classList.toggle("active-on", b.dataset.autoMode === this.store.mode)
    );
    const snap = this.section.querySelector("#autoSnap");
    if (snap) snap.checked = this.store.snap;
  }

  paramSignature(r) {
    const scope = r.kind === "master" ? "master" : "track";
    const ids = scope === "master" ? MASTER_PARAM_IDS : TRACK_PARAM_IDS;
    return ids.map((p) => {
      const lane = this.store.getLane(scope === "master" ? masterKey(p) : trackKey(r.id, p));
      return lane ? (lane.visible ? "v" : "") + lane.points.length : "";
    }).join("|");
  }

  computeLayout() {
    const rows = this.rows();
    let y = RULER_H;
    this.layout = rows.map((r) => {
      const h = r.kind === "lane" ? LANE_H : TRACK_H;
      const item = { ...r, y, h };
      y += h;
      return item;
    });
    this.cssHeight = y + 2;
    this.duration = Math.max(0.001, this.engine.getDuration() || 1);
    this.cssWidth = Math.max(200, this.scroll.clientWidth);
  }

  timeToX(t) { return (t / this.duration) * this.cssWidth; }
  xToTime(x) { return Math.max(0, Math.min(this.duration, (x / this.cssWidth) * this.duration)); }

  laneTop(row) { return row.y + 6; }
  laneBottom(row) { return row.y + row.h - 6; }

  valueToY(row, v) {
    const d = describeParam(row.lane.key);
    return this.laneBottom(row) - d.toNorm(v) * (this.laneBottom(row) - this.laneTop(row));
  }

  yToValue(row, y) {
    const d = describeParam(row.lane.key);
    const n = (this.laneBottom(row) - y) / (this.laneBottom(row) - this.laneTop(row));
    let v = d.fromNorm(n);
    if (d.stepped) v = v >= 0.5 ? 1 : 0;
    return v;
  }

  snapTime(t) {
    if (!this.store.snap) return t;
    const g = this.store.snapDivision || 0.25;
    return Math.max(0, Math.round(t / g) * g);
  }

  /* ---------------------------------------------------------------- *
   * Drawing
   * ---------------------------------------------------------------- */

  draw() {
    if (!this.canvas) return;
    this.buildHeaders();
    this.computeLayout();
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    if (c.width !== Math.round(this.cssWidth * dpr) || c.height !== Math.round(this.cssHeight * dpr)) {
      c.width = Math.round(this.cssWidth * dpr);
      c.height = Math.round(this.cssHeight * dpr);
      c.style.width = this.cssWidth + "px";
      c.style.height = this.cssHeight + "px";
    }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = this.cssWidth, H = this.cssHeight;
    g.fillStyle = "#0b0f17";
    g.fillRect(0, 0, W, H);

    this.drawRuler(g, W);

    for (const row of this.layout) {
      if (row.kind === "lane") this.drawLane(g, row, W);
      else this.drawTrackRow(g, row, W);
    }

    if (this.drag && this.drag.type === "box") {
      const b = this.drag;
      g.fillStyle = "rgba(0,210,255,0.12)";
      g.strokeStyle = "rgba(0,210,255,0.8)";
      g.fillRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      g.strokeRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
    }

    // Playhead across all rows
    const cur = this.engine.getCurrentTime();
    const px = this.timeToX(cur);
    g.strokeStyle = "#ff4d6d";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(px, 0);
    g.lineTo(px, H);
    g.stroke();
  }

  gridStep() {
    const target = this.duration / Math.max(1, this.cssWidth / 90);
    const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    return steps.find((s) => s >= target) || 600;
  }

  drawRuler(g, W) {
    g.fillStyle = "#111827";
    g.fillRect(0, 0, W, RULER_H);
    const step = this.gridStep();
    g.font = "10px ui-monospace, monospace";
    g.fillStyle = "#8a97ab";
    g.strokeStyle = "rgba(255,255,255,0.06)";
    for (let t = 0; t <= this.duration + 1e-9; t += step) {
      const x = this.timeToX(t);
      g.beginPath();
      g.moveTo(x, RULER_H - 6);
      g.lineTo(x, this.cssHeight);
      g.stroke();
      const label = t >= 60 ? Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0") : t.toFixed(step < 1 ? 2 : 0) + "s";
      g.fillText(label, x + 3, 13);
    }
    if (this.store.snap) {
      g.fillStyle = "rgba(250,204,21,0.25)";
      const sg = this.store.snapDivision;
      if (this.timeToX(sg) > 4) {
        for (let t = 0; t <= this.duration; t += sg) g.fillRect(this.timeToX(t), RULER_H - 3, 1, 3);
      }
    }
  }

  drawTrackRow(g, row, W) {
    g.fillStyle = row.kind === "master" ? "#121826" : "#0f1522";
    g.fillRect(0, row.y, W, row.h);
    g.strokeStyle = "rgba(255,255,255,0.06)";
    g.beginPath();
    g.moveTo(0, row.y + row.h);
    g.lineTo(W, row.y + row.h);
    g.stroke();

    const buf = row.kind === "track" ? row.track.buffer : null;
    const mid = row.y + row.h / 2;
    if (buf) {
      const data = buf.getChannelData(0);
      const cols = Math.floor(W);
      g.strokeStyle = row.color;
      g.globalAlpha = 0.8;
      g.beginPath();
      for (let x = 0; x < cols; x++) {
        const t0 = this.xToTime(x);
        const t1 = this.xToTime(x + 1);
        const i0 = Math.floor(t0 * buf.sampleRate);
        const i1 = Math.min(data.length, Math.max(i0 + 1, Math.floor(t1 * buf.sampleRate)));
        let peak = 0;
        const stride = Math.max(1, Math.floor((i1 - i0) / 64));
        for (let i = i0; i < i1; i += stride) { const a = Math.abs(data[i]); if (a > peak) peak = a; }
        const hgt = peak * (row.h / 2 - 4);
        g.moveTo(x + 0.5, mid - hgt);
        g.lineTo(x + 0.5, mid + hgt);
      }
      g.stroke();
      g.globalAlpha = 1;
    } else if (row.kind === "master") {
      g.fillStyle = "#64748b";
      g.font = "11px system-ui, sans-serif";
      g.fillText("Master chain automation (volume, EQ band gains, limiter ceiling)", 8, mid + 4);
    }
  }

  drawLane(g, row, W) {
    const lane = row.lane;
    const d = describeParam(lane.key);
    g.fillStyle = "#0c111b";
    g.fillRect(0, row.y, W, row.h);
    g.strokeStyle = "rgba(255,255,255,0.05)";
    g.beginPath();
    g.moveTo(0, row.y + row.h);
    g.lineTo(W, row.y + row.h);
    g.stroke();

    // Default (manual) value guide
    const base = readBaseValue(this.engine, lane.key);
    const by = this.valueToY(row, base);
    g.setLineDash([3, 4]);
    g.strokeStyle = "rgba(255,255,255,0.14)";
    g.beginPath();
    g.moveTo(0, by);
    g.lineTo(W, by);
    g.stroke();
    g.setLineDash([]);

    const active = this.store.mode !== "off";
    g.strokeStyle = active ? d.color : "#4b5563";
    g.lineWidth = 1.8;
    g.beginPath();
    const pts = lane.points;
    if (pts.length === 0) {
      g.moveTo(0, by);
      g.lineTo(W, by);
    } else {
      g.moveTo(0, this.valueToY(row, pts[0].v));
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const px = this.timeToX(p.t);
        const py = this.valueToY(row, p.v);
        if (i > 0) {
          const prev = pts[i - 1];
          if (prev.curve === "hold" || d.stepped) {
            g.lineTo(px, this.valueToY(row, prev.v));
            g.lineTo(px, py);
          } else if (prev.curve === "exponential") {
            const steps = Math.max(2, Math.ceil((px - this.timeToX(prev.t)) / 3));
            for (let s = 1; s <= steps; s++) {
              const t = prev.t + ((p.t - prev.t) * s) / steps;
              g.lineTo(this.timeToX(t), this.valueToY(row, lane.valueAt(t)));
            }
          } else {
            g.lineTo(px, py);
          }
        } else {
          g.lineTo(px, py);
        }
      }
      g.lineTo(W, this.valueToY(row, pts[pts.length - 1].v));
    }
    g.stroke();

    // Points
    const sel = this.selection.get(lane.key);
    for (const p of pts) {
      const px = this.timeToX(p.t);
      const py = this.valueToY(row, p.v);
      const selected = sel && sel.has(p.id);
      g.beginPath();
      if (p.curve === "hold") g.rect(px - POINT_R, py - POINT_R, POINT_R * 2, POINT_R * 2);
      else g.arc(px, py, POINT_R, 0, Math.PI * 2);
      g.fillStyle = selected ? "#ffffff" : d.color;
      g.fill();
      g.lineWidth = selected ? 2 : 1;
      g.strokeStyle = selected ? d.color : "#0b0f17";
      g.stroke();
    }

    // Current automated value marker at the playhead while playing
    if (this.engine.isPlaying && active && pts.length > 0) {
      const t = this.engine.getCurrentTime();
      const v = this.auto.displayValue(lane.key, t);
      g.fillStyle = "#ff4d6d";
      g.beginPath();
      g.arc(this.timeToX(t), this.valueToY(row, v), 3, 0, Math.PI * 2);
      g.fill();
    }

    // Range labels
    g.fillStyle = "rgba(148,163,184,0.7)";
    g.font = "9px ui-monospace, monospace";
    g.fillText(d.format(d.max), 4, row.y + 12);
    g.fillText(d.format(d.min), 4, row.y + row.h - 4);
  }

  /* ---------------------------------------------------------------- *
   * Pointer editing
   * ---------------------------------------------------------------- */

  eventPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  rowAt(y) {
    return this.layout.find((r) => y >= r.y && y < r.y + r.h) || null;
  }

  hitPoint(row, x, y) {
    if (!row || row.kind !== "lane") return null;
    let best = null, bestD = HIT_R;
    for (const p of row.lane.points) {
      const dx = this.timeToX(p.t) - x;
      const dy = this.valueToY(row, p.v) - y;
      const dist = Math.hypot(dx, dy);
      if (dist <= bestD) { bestD = dist; best = p; }
    }
    return best;
  }

  selSet(key) {
    if (!this.selection.has(key)) this.selection.set(key, new Set());
    return this.selection.get(key);
  }

  selectionCount() {
    let n = 0;
    for (const s of this.selection.values()) n += s.size;
    return n;
  }

  bindCanvas() {
    const c = this.canvas;
    c.tabIndex = 0;
    c.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    window.addEventListener("pointermove", (e) => this.onPointerMove(e));
    window.addEventListener("pointerup", (e) => this.onPointerUp(e));
    c.addEventListener("pointermove", (e) => this.onHover(e));
    c.addEventListener("pointerleave", () => { this.tooltip.hidden = true; });
    c.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    c.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    window.addEventListener("keydown", (e) => this.onKey(e));
  }

  onPointerDown(e) {
    if (e.button !== 0) return;
    this.computeLayout();
    const { x, y } = this.eventPos(e);
    this.canvas.focus({ preventScroll: true });
    if (y < RULER_H) {
      this.engine.seek(this.xToTime(x));
      return;
    }
    const row = this.rowAt(y);
    if (!row || row.kind !== "lane") return;
    const hit = this.hitPoint(row, x, y);
    const key = row.lane.key;
    if (hit) {
      const sel = this.selSet(key);
      if (e.shiftKey) {
        if (sel.has(hit.id)) sel.delete(hit.id); else sel.add(hit.id);
        return;
      }
      if (!sel.has(hit.id)) {
        this.selection.clear();
        this.selSet(key).add(hit.id);
      }
      // Begin moving all selected points; remember offsets relative to the grabbed point.
      const moving = [];
      for (const [k, ids] of this.selection) {
        const lane = this.store.getLane(k);
        if (!lane) continue;
        for (const id of ids) {
          const p = lane.findPoint(id);
          if (p) moving.push({ key: k, id, t: p.t, v: p.v });
        }
      }
      this.beginEdit("Move automation point" + (moving.length > 1 ? "s" : ""));
      this.drag = { type: "move", key, id: hit.id, startT: this.xToTime(x), startV: this.yToValue(row, y), moving, moved: false, row };
      return;
    }
    // Empty area: potential box select or click-to-add
    this.drag = { type: "box", key, row, x0: x, y0: y, x1: x, y1: y, shift: e.shiftKey, t: this.xToTime(x), v: this.yToValue(row, y) };
  }

  onPointerMove(e) {
    const d = this.drag;
    if (!d) return;
    const { x, y } = this.eventPos(e);
    if (d.type === "box") {
      d.x1 = x;
      d.y1 = y;
      return;
    }
    if (d.type === "move") {
      const row = this.layout.find((r) => r.kind === "lane" && r.lane.key === d.key) || d.row;
      const tNow = this.snapTime(this.xToTime(x));
      const dt = tNow - d.startT + (this.snapTime(d.startT) - d.startT) * 0;
      const vNow = this.yToValue(row, y);
      const dv = vNow - d.startV;
      if (Math.abs(x - this.timeToX(d.startT)) > 1 || Math.abs(dv) > 1e-9) d.moved = true;
      // Move grabbed point first, then others by the same delta.
      const grabbed = d.moving.find((m) => m.id === d.id);
      const targetT = this.snapTime(grabbed.t + (this.xToTime(x) - d.startT));
      const realDt = targetT - grabbed.t;
      for (const m of d.moving) {
        const lane = this.store.getLane(m.key);
        if (!lane) continue;
        const mRow = this.layout.find((r) => r.kind === "lane" && r.lane.key === m.key);
        let nv = m.v + dv;
        if (mRow && describeParam(m.key).stepped) nv = nv >= 0.5 ? 1 : 0;
        lane.movePoint(m.id, m.t + realDt, nv);
      }
      const gp = this.store.getLane(d.key)?.findPoint(d.id);
      if (gp) this.showTooltip(e, d.key, gp.t, gp.v);
      this.store.emit("data");
    }
  }

  onPointerUp() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.type === "move") {
      if (d.moved) {
        this.store.emit("data");
        this.endEdit();
      } else {
        this.sessionBefore = null;
      }
      return;
    }
    if (d.type === "box") {
      const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
      if (w < 4 && h < 4) {
        // Click: add a point
        const lane = d.row.lane;
        this.beginEdit("Add automation point");
        if (!d.shift) this.selection.clear();
        const p = lane.addPoint(this.snapTime(d.t), d.v);
        this.selSet(lane.key).add(p.id);
        this.store.emit("data");
        this.endEdit();
        this.setStatus("Added automation point on " + describeParam(lane.key).label + " at " + p.t.toFixed(2) + " s.");
      } else {
        if (!d.shift) this.selection.clear();
        const xa = Math.min(d.x0, d.x1), xb = Math.max(d.x0, d.x1);
        const ya = Math.min(d.y0, d.y1), yb = Math.max(d.y0, d.y1);
        for (const row of this.layout) {
          if (row.kind !== "lane") continue;
          for (const p of row.lane.points) {
            const px = this.timeToX(p.t), py = this.valueToY(row, p.v);
            if (px >= xa && px <= xb && py >= ya && py <= yb) this.selSet(row.lane.key).add(p.id);
          }
        }
        this.setStatus(this.selectionCount() + " automation point(s) selected.");
      }
    }
  }

  onHover(e) {
    if (this.drag) return;
    this.computeLayout();
    const { x, y } = this.eventPos(e);
    const row = this.rowAt(y);
    if (!row || row.kind !== "lane" || y < RULER_H) { this.tooltip.hidden = true; return; }
    const hit = this.hitPoint(row, x, y);
    const t = hit ? hit.t : this.xToTime(x);
    const v = hit ? hit.v : (row.lane.points.length ? row.lane.valueAt(t) : readBaseValue(this.engine, row.lane.key));
    this.showTooltip(e, row.lane.key, t, v, hit ? hit.curve : null);
    this.canvas.style.cursor = hit ? "grab" : "crosshair";
  }

  showTooltip(e, key, t, v, curve) {
    const d = describeParam(key);
    const rect = this.scroll.getBoundingClientRect();
    this.tooltip.hidden = false;
    this.tooltip.textContent = `${d.label}: ${d.format(v)} @ ${t.toFixed(3)} s${curve ? " · " + curve : ""}`;
    this.tooltip.style.left = Math.min(this.cssWidth - 180, e.clientX - rect.left + 12) + "px";
    this.tooltip.style.top = e.clientY - rect.top + this.scroll.scrollTop - 26 + "px";
    if (this.readout) this.readout.textContent = `${d.format(v)} @ ${t.toFixed(2)}s`;
  }

  onDoubleClick(e) {
    this.computeLayout();
    const { x, y } = this.eventPos(e);
    const row = this.rowAt(y);
    const hit = this.hitPoint(row, x, y);
    if (!hit) return;
    this.beginEdit("Delete automation point");
    row.lane.removePoint(hit.id);
    const sel = this.selection.get(row.lane.key);
    if (sel) sel.delete(hit.id);
    this.store.emit("data");
    this.endEdit();
  }

  onContextMenu(e) {
    this.computeLayout();
    const { x, y } = this.eventPos(e);
    const row = this.rowAt(y);
    const hit = this.hitPoint(row, x, y);
    if (!hit) return;
    e.preventDefault();
    const order = ["linear", "exponential", "hold"];
    const next = order[(order.indexOf(hit.curve) + 1) % order.length];
    this.beginEdit("Change automation curve");
    row.lane.setCurve(hit.id, next);
    this.store.emit("data");
    this.endEdit();
    this.setStatus("Segment curve: " + next);
  }

  onKey(e) {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (this.selectionCount() === 0) return;
    e.preventDefault();
    this.deleteSelection();
  }

  deleteSelection() {
    if (this.selectionCount() === 0) return;
    this.beginEdit("Delete automation points");
    for (const [key, ids] of this.selection) {
      const lane = this.store.getLane(key);
      if (lane) lane.removePoints([...ids]);
    }
    this.selection.clear();
    this.store.emit("data");
    this.endEdit();
  }

  clearSelectedLanes() {
    const keys = [...this.selection].filter(([, ids]) => ids.size > 0).map(([k]) => k);
    if (keys.length === 0) return;
    this.beginEdit("Clear automation lane");
    for (const k of keys) {
      const lane = this.store.getLane(k);
      if (lane) lane.points = [];
    }
    this.selection.clear();
    this.store.emit("data");
    this.endEdit();
  }

  applyCurveToSelection(curve) {
    if (this.selectionCount() === 0) {
      this.setStatus("Select automation points first to set their outgoing segment curve.");
      return;
    }
    this.beginEdit("Change automation curve");
    for (const [key, ids] of this.selection) {
      const lane = this.store.getLane(key);
      if (!lane) continue;
      for (const id of ids) lane.setCurve(id, curve);
    }
    this.store.emit("data");
    this.endEdit();
  }

  /* ---------------------------------------------------------------- *
   * Recording from mixer controls
   * ---------------------------------------------------------------- */

  keyForControl(el) {
    if (!el || !el.dataset) {
      if (el && el.id === "masterVol") return masterKey("volume");
      if (el && el.id === "limCeiling") return masterKey("limCeiling");
      const eq = el && el.dataset ? null : null;
      void eq;
      return null;
    }
    const ds = el.dataset;
    if (ds.vol) return trackKey(ds.vol, "volume");
    if (ds.pan) return trackKey(ds.pan, "pan");
    if (ds.sendRev) return trackKey(ds.sendRev, "sendReverb");
    if (ds.sendDly) return trackKey(ds.sendDly, "sendDelay");
    if (ds.mute) return trackKey(ds.mute, "mute");
    if (ds.teq) {
      const [id, band] = ds.teq.split(":");
      return trackKey(id, "eq" + band + "gain");
    }
    if (el.id === "masterVol") return masterKey("volume");
    if (el.id === "limCeiling") return masterKey("limCeiling");
    if (ds.eqGain !== undefined && Number(ds.eqGain) > 0) return masterKey("eq" + ds.eqGain + "gain");
    return null;
  }

  controlValue(el, key) {
    const { param } = parseKey(key);
    if (param === "mute") {
      const tr = this.engine.tracks.find((t) => t.id === parseKey(key).trackId);
      return tr && tr.mute ? 1 : 0;
    }
    return Number(el.value);
  }

  bindRecording() {
    const controlOf = (target) => (target && target.closest ? target.closest("input, button") : null);
    document.addEventListener("pointerdown", (e) => {
      const el = controlOf(e.target);
      const key = el ? this.keyForControl(el) : null;
      if (key) this.auto.touchStart(key);
    }, true);
    document.addEventListener("input", (e) => {
      const el = e.target;
      const key = this.keyForControl(el);
      if (!key) return;
      this.auto.touchMove(key, this.controlValue(el, key));
      this.followControlsSoon = true;
    }, true);
    document.addEventListener("click", (e) => {
      const el = controlOf(e.target);
      if (!el || !el.dataset || !el.dataset.mute) return;
      const key = trackKey(el.dataset.mute, "mute");
      // The mixer click handler toggles mute before this bubbles; read the new state.
      setTimeout(() => this.auto.touchMove(key, this.controlValue(el, key)), 0);
    }, false);
    window.addEventListener("pointerup", () => {
      for (const key of [...this.auto.touched]) this.auto.touchEnd(key);
    }, true);

    // Follow automation with the on-screen controls while playing in Read modes.
    const follow = () => {
      this.followControls();
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  }

  followControls() {
    const e = this.engine;
    if (!e.isPlaying || this.store.mode === "off") return;
    const t = e.getCurrentTime();
    const set = (sel, v) => {
      const el = document.querySelector(sel);
      if (el && document.activeElement !== el) el.value = String(v);
    };
    for (const [key, lane] of this.store.lanes) {
      if (lane.points.length === 0) continue;
      const { scope, trackId, param } = parseKey(key);
      const v = this.auto.displayValue(key, t);
      if (scope === "master") {
        if (param === "volume") set("#masterVol", v);
        else if (param === "limCeiling") set("#limCeiling", v);
        continue;
      }
      if (param === "volume") set(`[data-vol="${trackId}"]`, v);
      else if (param === "pan") set(`[data-pan="${trackId}"]`, v);
      else if (param === "sendReverb") set(`[data-send-rev="${trackId}"]`, v);
      else if (param === "sendDelay") set(`[data-send-dly="${trackId}"]`, v);
      else if (/^eq\dgain$/.test(param)) set(`[data-teq="${trackId}:${param[2]}"]`, v);
    }
  }
}

/** Create and mount the automation panel. */
export function initAutomationUI(engine, opts = {}) {
  const panel = new AutomationPanel(engine, opts);
  panel.mount();
  return panel;
}
