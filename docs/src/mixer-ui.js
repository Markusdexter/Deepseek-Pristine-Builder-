/**
 * AetherMix Pro — Mixer Workflow UI (v1.3 MIXER)
 *
 * Adds professional mixer workflow on top of the existing multi-track strips:
 *  - drag-to-reorder tracks, inline rename (double-click), colour palette, duplicate
 *  - per-track polarity invert, input trim, stereo width, group & VCA assignment
 *  - a toggleable vertical mixer console (channel strips, group buses, VCA faders, master)
 *  - subgroup buses and VCA groups management
 *  - keyboard shortcuts: M / S for the selected track, arrow keys to change selection
 *
 * Every change goes through window.AetherMix.history.commit() so it is undoable and is
 * captured by session save/autosave through the session state.
 */

import { MIXER_PALETTE, reorderIds } from "./mixer.js";

const $ = (id) => document.getElementById(id);

let engine = null;
let history = null;
let selectedId = null;
let paletteFor = null;
let editingId = null;
let dragTrackId = null;

/* ========================================================================== *
 * Helpers
 * ========================================================================== */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function panLabel(p) {
  return Math.abs(p) < 0.04 ? "C" : p < 0 ? "L" + Math.round(-p * 100) : "R" + Math.round(p * 100);
}

function fmtDb(db) {
  return (db > 0 ? "+" : "") + db.toFixed(1);
}

function setStatus(msg) {
  const el = $("statusText");
  if (el) el.textContent = msg;
}

/** Run a mutation as one undo step, then refresh the mixer UI. */
function commit(label, fn) {
  if (history && typeof history.commit === "function") history.commit(label, fn);
  else fn();
  refreshAll();
}

function trackById(id) {
  return engine.tracks.find((t) => t.id === id) || null;
}

/** Track strips in the existing rack, in DOM order, paired with their track. */
function rackStrips() {
  const host = $("tracksContainer");
  if (!host) return [];
  const strips = [...host.querySelectorAll(":scope > .track-strip")];
  return strips.map((el, i) => ({ el, track: engine.tracks[i] })).filter((x) => x.track);
}

function ensureSelection() {
  if (selectedId && trackById(selectedId)) return;
  selectedId = engine.tracks.length ? engine.tracks[0].id : null;
}

/* ========================================================================== *
 * Waveform thumbnail
 * ========================================================================== */

function drawThumb(canvas, buffer, color) {
  if (!canvas || !buffer) return;
  const c = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  c.clearRect(0, 0, w, h);
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.fillRect(0, 0, w, h);
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / w));
  c.fillStyle = color || "#00d2ff";
  for (let x = 0; x < w; x++) {
    let min = 1;
    let max = -1;
    const start = x * step;
    for (let i = 0; i < step; i += Math.max(1, Math.floor(step / 32))) {
      const v = data[start + i] || 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const y1 = ((1 - max) / 2) * h;
    const y2 = ((1 - min) / 2) * h;
    c.fillRect(x, y1, 1, Math.max(1, y2 - y1));
  }
}

/* ========================================================================== *
 * Toolbar (injected into the mixer panel header area)
 * ========================================================================== */

function buildToolbar() {
  const host = $("mixerWorkflowHost");
  if (!host || $("mixerToolbar")) return;
  const bar = document.createElement("div");
  bar.className = "mixer-toolbar";
  bar.id = "mixerToolbar";
  bar.innerHTML = `
    <div class="tool-group">
      <button id="btnConsoleView" title="Toggle the vertical mixer console view">Console View</button>
      <button id="btnAddGroup" title="Create a subgroup bus">+ Group Bus</button>
      <button id="btnAddVca" title="Create a VCA group (control-only fader)">+ VCA</button>
      <button id="btnDupTrack" title="Duplicate the selected track">Duplicate</button>
    </div>
    <div class="tool-group">
      <label class="muted-label" for="selGroupAssign">Route to</label>
      <select id="selGroupAssign" title="Route the selected track to a group bus or the master"></select>
      <label class="muted-label" for="selVcaAssign">VCA</label>
      <select id="selVcaAssign" title="Assign the selected track to a VCA"></select>
    </div>
    <div class="tool-group right">
      <label class="muted-label" title="Aux returns stay audible while other channels are soloed">
        <input type="checkbox" id="auxRevSafe" checked /> Rev solo-safe
      </label>
      <label class="muted-label" title="Aux returns stay audible while other channels are soloed">
        <input type="checkbox" id="auxDlySafe" checked /> Dly solo-safe
      </label>
      <span class="muted-label mixer-hint">Drag strips to reorder · double-click a name to rename · M/S &amp; arrows</span>
    </div>
  `;
  host.appendChild(bar);

  const consoleWrap = document.createElement("div");
  consoleWrap.id = "mixerConsole";
  consoleWrap.className = "mixer-console";
  consoleWrap.hidden = true;
  host.appendChild(consoleWrap);

  const groupsWrap = document.createElement("div");
  groupsWrap.id = "mixerGroupsPanel";
  groupsWrap.className = "mixer-groups-panel";
  host.appendChild(groupsWrap);

  $("btnConsoleView").addEventListener("click", () => {
    engine.mixerConsoleView = !engine.mixerConsoleView;
    refreshAll();
  });
  $("btnAddGroup").addEventListener("click", () => {
    let g = null;
    commit("Create group bus", () => { g = engine.createGroup(); });
    if (g && selectedId) commit("Route track to " + g.name, () => engine.assignTrackToGroup(selectedId, g.id));
    setStatus(g ? `Created ${g.name}${selectedId ? " and routed the selected track to it" : ""}.` : "");
  });
  $("btnAddVca").addEventListener("click", () => {
    let v = null;
    commit("Create VCA", () => { v = engine.createVca(); });
    if (v && selectedId) commit("Assign track to " + v.name, () => engine.assignTrackToVca(selectedId, v.id, true));
    setStatus(v ? `Created ${v.name}.` : "");
  });
  $("btnDupTrack").addEventListener("click", () => duplicateSelected());
  $("selGroupAssign").addEventListener("change", (e) => {
    if (!selectedId) return;
    const gid = e.target.value || null;
    commit("Route track", () => engine.assignTrackToGroup(selectedId, gid));
  });
  $("selVcaAssign").addEventListener("change", (e) => {
    if (!selectedId) return;
    const vid = e.target.value || null;
    const tr = trackById(selectedId);
    commit("Assign VCA", () => {
      for (const v of engine.vcas) engine.assignTrackToVca(selectedId, v.id, v.id === vid);
    });
    void tr;
  });
  $("auxRevSafe").addEventListener("change", (e) => commit("Aux solo-safe", () => engine.setAuxSoloSafe("reverb", e.target.checked)));
  $("auxDlySafe").addEventListener("change", (e) => commit("Aux solo-safe", () => engine.setAuxSoloSafe("delay", e.target.checked)));
}

function duplicateSelected() {
  if (!selectedId) return;
  let copy = null;
  commit("Duplicate track", () => { copy = engine.duplicateTrack(selectedId); });
  if (copy) {
    selectedId = copy.id;
    refreshAll();
    setStatus(`Duplicated track as "${copy.name}".`);
  }
}

function refreshToolbar() {
  const btn = $("btnConsoleView");
  if (btn) btn.classList.toggle("active-on", Boolean(engine.mixerConsoleView));
  const tr = selectedId ? trackById(selectedId) : null;
  const gs = $("selGroupAssign");
  if (gs) {
    gs.innerHTML = `<option value="">Master</option>` + engine.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("");
    gs.value = tr && tr.groupId ? tr.groupId : "";
    gs.disabled = !tr;
  }
  const vs = $("selVcaAssign");
  if (vs) {
    vs.innerHTML = `<option value="">None</option>` + engine.vcas.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join("");
    vs.value = tr && tr.vcaIds && tr.vcaIds.length ? tr.vcaIds[0] : "";
    vs.disabled = !tr;
  }
  if ($("auxRevSafe")) $("auxRevSafe").checked = engine.auxSoloSafe.reverb !== false;
  if ($("auxDlySafe")) $("auxDlySafe").checked = engine.auxSoloSafe.delay !== false;
}

/* ========================================================================== *
 * Decoration of existing track strips
 * ========================================================================== */

function paletteHtml(kind, id) {
  return `<div class="mixer-palette" data-palette="${kind}:${esc(id)}">` +
    MIXER_PALETTE.map((c) => `<button class="mixer-swatch" style="background:${c}" data-swatch="${c}" title="${c}"></button>`).join("") +
    `</div>`;
}

function decorateStrips() {
  for (const { el, track } of rackStrips()) {
    el.dataset.trackId = track.id;
    el.classList.toggle("mixer-selected", track.id === selectedId);
    el.style.borderLeft = `4px solid ${track.color}`;
    el.classList.toggle("mixer-collapsed-member", isCollapsedMember(track));

    const header = el.querySelector(".track-header");
    if (header && !header.querySelector(".mixer-drag-handle")) {
      header.setAttribute("draggable", "true");
      const handle = document.createElement("span");
      handle.className = "mixer-drag-handle";
      handle.title = "Drag to reorder track";
      handle.textContent = "⋮⋮";
      header.insertBefore(handle, header.firstChild);
      const swatch = document.createElement("button");
      swatch.className = "mixer-color-btn";
      swatch.dataset.colorFor = track.id;
      swatch.title = "Track colour";
      header.insertBefore(swatch, header.querySelector(".btn-remove"));
    }
    const colorBtn = el.querySelector(".mixer-color-btn");
    if (colorBtn) {
      colorBtn.dataset.colorFor = track.id;
      colorBtn.style.background = track.color;
    }

    const nameEl = el.querySelector(".track-name");
    if (nameEl) {
      nameEl.dataset.rename = track.id;
      nameEl.title = track.name + " (double-click to rename)";
      if (editingId !== track.id) nameEl.textContent = track.name;
    }

    // Colour the meter with the track colour.
    const meter = el.querySelector(".v-meter");
    if (meter) meter.style.boxShadow = `inset 0 -2px 0 ${track.color}`;

    let extra = el.querySelector(".mixer-strip-extra");
    if (!extra) {
      extra = document.createElement("div");
      extra.className = "mixer-strip-extra";
      const anchor = el.querySelector(".track-buttons");
      if (anchor) anchor.after(extra); else el.appendChild(extra);
    }
    if (editingId !== track.id || !extra.contains(document.activeElement)) {
      extra.innerHTML = stripExtraHtml(track);
    }
    if (!el.querySelector(".mixer-thumb")) {
      const thumb = document.createElement("canvas");
      thumb.className = "mixer-thumb";
      thumb.width = 160;
      thumb.height = 28;
      extra.after(thumb);
    }
    const thumb = el.querySelector(".mixer-thumb");
    if (thumb) drawThumb(thumb, track.buffer, track.color);

    if (paletteFor === track.id && !el.querySelector(".mixer-palette")) {
      header.after(paletteFromHtml(track.id));
    }
    if (paletteFor !== track.id) el.querySelector(".mixer-palette")?.remove();

    wireStripDrag(el, track);
  }
}

function paletteFromHtml(id) {
  const d = document.createElement("div");
  d.innerHTML = paletteHtml("track", id);
  return d.firstChild;
}

function isCollapsedMember(track) {
  if (!track.groupId) return false;
  const g = engine.groups.find((x) => x.id === track.groupId);
  return Boolean(g && g.collapsed);
}

function stripExtraHtml(tr) {
  const group = tr.groupId ? engine.groups.find((g) => g.id === tr.groupId) : null;
  const vcas = (tr.vcaIds || []).map((id) => engine.vcas.find((v) => v.id === id)).filter(Boolean);
  const eff = typeof tr.getEffectiveDb === "function" ? tr.getEffectiveDb() : tr.volumeDb;
  const groupOpts = `<option value="">Master</option>` + engine.groups.map((g) =>
    `<option value="${esc(g.id)}" ${g.id === tr.groupId ? "selected" : ""}>${esc(g.name)}</option>`).join("");
  return `
    <div class="mixer-extra-row">
      <button class="btn-mini ${tr.polarity ? "active-pol" : ""}" data-pol="${tr.id}" title="Polarity invert">Ø</button>
      <button class="btn-mini ${tr.armed ? "active-arm" : ""}" data-arm="${tr.id}" title="Record arm (marker only)">R</button>
      <button class="btn-mini" data-dup="${tr.id}" title="Duplicate track">Dup</button>
    </div>
    <label class="mixer-mini-label">Trim <input type="range" min="-24" max="24" step="0.5" value="${tr.trimDb || 0}" data-trim="${tr.id}"><span data-trim-val="${tr.id}">${fmtDb(tr.trimDb || 0)}</span></label>
    <label class="mixer-mini-label">Width <input type="range" min="0" max="2" step="0.05" value="${typeof tr.width === "number" ? tr.width : 1}" data-width="${tr.id}"><span data-width-val="${tr.id}">${Math.round((typeof tr.width === "number" ? tr.width : 1) * 100)}%</span></label>
    <label class="mixer-mini-label">Out <select data-group-sel="${tr.id}">${groupOpts}</select></label>
    <div class="mixer-tags">
      ${group ? `<span class="mixer-tag" style="border-color:${group.color}">${esc(group.name)}</span>` : ""}
      ${vcas.map((v) => `<span class="mixer-tag vca">${esc(v.name)} ${fmtDb(v.gainDb)}</span>`).join("")}
      ${vcas.length ? `<span class="mixer-tag eff" title="Fader + VCA offset">eff ${fmtDb(eff)} dB</span>` : ""}
    </div>
  `;
}

/* ========================================================================== *
 * Inline rename
 * ========================================================================== */

function beginRename(nameEl, trackId) {
  const tr = trackById(trackId);
  if (!tr || editingId) return;
  editingId = trackId;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "mixer-rename-input";
  input.value = tr.name;
  input.maxLength = 64;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    editingId = null;
    const value = input.value;
    if (save && value.trim() && value.trim() !== tr.name) {
      commit("Rename track", () => engine.renameTrack(trackId, value));
    } else {
      refreshAll();
    }
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

/* ========================================================================== *
 * Drag to reorder
 * ========================================================================== */

function wireStripDrag(el, track) {
  const header = el.querySelector(".track-header");
  if (!header || header.dataset.mixerDragWired) return;
  header.dataset.mixerDragWired = "1";
  header.addEventListener("dragstart", (e) => {
    dragTrackId = el.dataset.trackId;
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/aethermix-track", dragTrackId); } catch {}
    el.classList.add("mixer-dragging");
  });
  header.addEventListener("dragend", () => {
    dragTrackId = null;
    el.classList.remove("mixer-dragging");
    document.querySelectorAll(".mixer-drop-before,.mixer-drop-after").forEach((x) => x.classList.remove("mixer-drop-before", "mixer-drop-after"));
  });
  el.addEventListener("dragover", (e) => {
    if (!dragTrackId || dragTrackId === el.dataset.trackId) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = el.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    el.classList.toggle("mixer-drop-after", after);
    el.classList.toggle("mixer-drop-before", !after);
  });
  el.addEventListener("dragleave", () => el.classList.remove("mixer-drop-before", "mixer-drop-after"));
  el.addEventListener("drop", (e) => {
    if (!dragTrackId) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = el.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    const targetId = el.dataset.trackId;
    const from = dragTrackId;
    dragTrackId = null;
    if (!targetId || from === targetId) return;
    const order = reorderIds(engine.tracks.map((t) => t.id), from, targetId, after ? "after" : "before");
    commit("Reorder tracks", () => engine.reorderTracks(order));
  });
  void track;
}

/* ========================================================================== *
 * Console view
 * ========================================================================== */

function insertsSummary(tr) {
  const list = (tr.inserts || []).filter((s) => s.enabled).map((s) => s.type.toUpperCase().slice(0, 3));
  return list.length ? list.join(" ") : "—";
}

function consoleChannelHtml(tr) {
  const eff = typeof tr.getEffectiveDb === "function" ? tr.getEffectiveDb() : tr.volumeDb;
  const group = tr.groupId ? engine.groups.find((g) => g.id === tr.groupId) : null;
  return `
    <div class="console-strip ${tr.id === selectedId ? "mixer-selected" : ""}" data-console-track="${tr.id}" style="border-top: 4px solid ${tr.color}">
      <div class="console-name" data-rename="${tr.id}" title="${esc(tr.name)} (double-click to rename)">${esc(tr.name)}</div>
      <div class="console-buttons">
        <button class="btn-mini ${tr.armed ? "active-arm" : ""}" data-arm="${tr.id}" title="Record arm (marker only)">R</button>
        <button class="btn-mini ${tr.mute ? "active-mute" : ""}" data-cmute="${tr.id}">M</button>
        <button class="btn-mini ${tr.solo ? "active-solo" : ""}" data-csolo="${tr.id}">S</button>
        <button class="btn-mini ${tr.polarity ? "active-pol" : ""}" data-pol="${tr.id}" title="Polarity invert">Ø</button>
      </div>
      <div class="console-summary" title="Active inserts">INS: ${esc(insertsSummary(tr))}</div>
      <div class="console-summary" title="Aux sends">SND: R${Math.round((tr.sendReverbLevel || 0) * 100)} D${Math.round((tr.sendDelayLevel || 0) * 100)}</div>
      <input type="range" class="console-pan" min="-1" max="1" step="0.02" value="${tr.pan}" data-cpan="${tr.id}" title="Pan ${panLabel(tr.pan)}">
      <div class="console-pan-label">${panLabel(tr.pan)}</div>
      <div class="console-fader-row">
        <input type="range" class="console-fader" orient="vertical" min="-60" max="12" step="0.5" value="${tr.volumeDb}" data-cvol="${tr.id}">
        <div class="v-meter console-meter" style="box-shadow: inset 0 -2px 0 ${tr.color}"><div class="v-meter-fill" data-cmeter="${tr.id}"></div></div>
      </div>
      <div class="console-db">${fmtDb(tr.volumeDb)} dB</div>
      ${(tr.vcaIds || []).length ? `<div class="console-db eff">eff ${fmtDb(eff)}</div>` : ""}
      <select class="console-route" data-group-sel="${tr.id}" title="Output routing">
        <option value="">Master</option>
        ${engine.groups.map((g) => `<option value="${esc(g.id)}" ${g.id === tr.groupId ? "selected" : ""}>${esc(g.name)}</option>`).join("")}
      </select>
      ${group ? `<div class="console-route-tag" style="color:${group.color}">▸ ${esc(group.name)}</div>` : ""}
    </div>
  `;
}

function consoleGroupHtml(g) {
  const members = engine.getGroupMembers(g.id);
  const ins = g.inserts.map((s) => (s.enabled ? "" : "(") + s.type.toUpperCase().slice(0, 3) + (s.enabled ? "" : ")")).join(" ");
  return `
    <div class="console-strip console-group" data-console-group="${g.id}" style="border-top: 4px solid ${g.color}">
      <div class="console-name" data-rename-group="${g.id}" title="Double-click to rename">${esc(g.name)}</div>
      <div class="console-buttons">
        <button class="btn-mini ${g.mute ? "active-mute" : ""}" data-gmute="${g.id}">M</button>
        <button class="btn-mini ${g.solo ? "active-solo" : ""}" data-gsolo="${g.id}" title="Solo group (solos all members)">S</button>
        <button class="btn-mini" data-gcollapse="${g.id}" title="Collapse/expand member tracks in the rack">${g.collapsed ? "▸" : "▾"}</button>
      </div>
      <div class="console-summary">${members.length} trk · BUS</div>
      <div class="console-summary" title="Group inserts">INS: ${esc(ins || "—")}</div>
      <input type="range" class="console-pan" min="-1" max="1" step="0.02" value="${g.pan}" data-gpan="${g.id}">
      <div class="console-pan-label">${panLabel(g.pan)}</div>
      <div class="console-fader-row">
        <input type="range" class="console-fader group-fader" min="-60" max="12" step="0.5" value="${g.volumeDb}" data-gvol="${g.id}">
        <div class="v-meter console-meter"><div class="v-meter-fill" data-gmeter="${g.id}"></div></div>
      </div>
      <div class="console-db">${fmtDb(g.volumeDb)} dB</div>
      <div class="console-route-tag">▸ Master</div>
    </div>
  `;
}

function consoleVcaHtml(v) {
  const members = engine.getVcaMembers(v.id);
  return `
    <div class="console-strip console-vca" data-console-vca="${v.id}">
      <div class="console-name" data-rename-vca="${v.id}" title="Double-click to rename">${esc(v.name)}</div>
      <div class="console-buttons">
        <button class="btn-mini ${v.mute ? "active-mute" : ""}" data-vmute="${v.id}">M</button>
        <button class="btn-mini ${v.solo ? "active-solo" : ""}" data-vsolo="${v.id}">S</button>
      </div>
      <div class="console-summary">${members.length} trk · VCA</div>
      <div class="console-summary muted-label">no audio</div>
      <div class="console-fader-row">
        <input type="range" class="console-fader vca-fader" min="-60" max="12" step="0.5" value="${v.gainDb}" data-vvol="${v.id}">
      </div>
      <div class="console-db">${fmtDb(v.gainDb)} dB</div>
      <div class="console-members">${members.map((m) => `<label><input type="checkbox" data-vmem="${v.id}:${m.id}" checked> ${esc(m.name)}</label>`).join("")}
        ${engine.tracks.filter((t) => !(t.vcaIds || []).includes(v.id)).map((m) => `<label><input type="checkbox" data-vmem="${v.id}:${m.id}"> ${esc(m.name)}</label>`).join("")}</div>
    </div>
  `;
}

function renderConsole() {
  const wrap = $("mixerConsole");
  if (!wrap) return;
  wrap.hidden = !engine.mixerConsoleView;
  if (wrap.hidden) return;
  if (wrap.contains(document.activeElement) && document.activeElement.matches("input[type=range]")) {
    // Avoid rebuilding while a fader is being dragged; values are updated live instead.
    return;
  }
  const masterDb = engine.masterVolumeDb;
  wrap.innerHTML =
    `<div class="console-section-label">Channels</div>` +
    (engine.tracks.map(consoleChannelHtml).join("") || `<div class="muted-label">No tracks</div>`) +
    (engine.groups.length ? `<div class="console-section-label">Groups</div>` + engine.groups.map(consoleGroupHtml).join("") : "") +
    (engine.vcas.length ? `<div class="console-section-label">VCA</div>` + engine.vcas.map(consoleVcaHtml).join("") : "") +
    `<div class="console-section-label">Master</div>
     <div class="console-strip console-master">
       <div class="console-name">Master</div>
       <div class="console-fader-row">
         <input type="range" class="console-fader" min="-48" max="6" step="0.5" value="${masterDb}" data-cmaster>
         <div class="v-meter console-meter"><div class="v-meter-fill" id="consoleMeterL"></div></div>
       </div>
       <div class="console-db">${fmtDb(masterDb)} dB</div>
     </div>`;
}

/* ========================================================================== *
 * Groups & VCA panel (details: inserts, members, delete)
 * ========================================================================== */

function renderGroupsPanel() {
  const host = $("mixerGroupsPanel");
  if (!host) return;
  if (engine.groups.length === 0 && engine.vcas.length === 0) {
    host.innerHTML = "";
    return;
  }
  const groupCards = engine.groups.map((g) => {
    const members = engine.getGroupMembers(g.id);
    const inserts = g.inserts.map((s) => {
      const st = typeof s.processor.getState === "function" ? s.processor.getState() : {};
      let params = "";
      if (s.type === "eq") {
        const bands = st.bands || [];
        params = bands.map((b, i) => `<label>${esc(b.name || "B" + i)} <input type="range" min="-15" max="15" step="0.5" value="${b.gain}" data-geq="${g.id}:${s.id}:${i}"></label>`).join("");
      } else if (s.type === "compressor") {
        params = `<label>Thr <input type="range" min="-48" max="0" step="1" value="${st.threshold ?? -16}" data-gcomp="${g.id}:${s.id}:threshold"></label>
                  <label>Rat <input type="range" min="1" max="12" step="0.5" value="${st.ratio ?? 3}" data-gcomp="${g.id}:${s.id}:ratio"></label>`;
      }
      return `<div class="group-insert ${s.enabled ? "" : "disabled"}">
        <label><input type="checkbox" ${s.enabled ? "checked" : ""} data-gins-en="${g.id}:${s.id}"> ${s.type === "eq" ? "EQ" : "Compressor"}</label>
        <button class="insert-btn" data-gins-rm="${g.id}:${s.id}" title="Remove insert">&times;</button>
        <div class="group-insert-params">${params}</div>
      </div>`;
    }).join("");
    return `
      <div class="group-card" style="border-top: 3px solid ${g.color}">
        <div class="group-card-head">
          <strong data-rename-group="${g.id}" title="Double-click to rename">${esc(g.name)}</strong>
          <span class="muted-label">${members.length} member${members.length === 1 ? "" : "s"}</span>
          <button class="btn-mini ${g.mute ? "active-mute" : ""}" data-gmute="${g.id}">M</button>
          <button class="btn-mini ${g.solo ? "active-solo" : ""}" data-gsolo="${g.id}">S</button>
          <button class="btn-remove" data-grm="${g.id}" title="Delete group (members return to master)">&times;</button>
        </div>
        <div class="group-members">${members.map((m) => `<span class="mixer-tag" style="border-color:${m.color}">${esc(m.name)}</span>`).join("") || `<span class="muted-label">No tracks routed here</span>`}</div>
        <div class="ctrl-row"><label>Fader <span class="val">${fmtDb(g.volumeDb)} dB</span></label><input type="range" min="-60" max="12" step="0.5" value="${g.volumeDb}" data-gvol="${g.id}"></div>
        <div class="ctrl-row"><label>Pan <span class="val">${panLabel(g.pan)}</span></label><input type="range" min="-1" max="1" step="0.02" value="${g.pan}" data-gpan="${g.id}"></div>
        <div class="group-inserts">${inserts}
          <div class="insert-add-row">
            <button class="insert-btn" data-gins-add="${g.id}:eq" ${g.inserts.some((s) => s.type === "eq") ? "disabled" : ""}>+ EQ</button>
            <button class="insert-btn" data-gins-add="${g.id}:compressor" ${g.inserts.some((s) => s.type === "compressor") ? "disabled" : ""}>+ Comp</button>
          </div>
        </div>
      </div>`;
  }).join("");

  const vcaCards = engine.vcas.map((v) => `
    <div class="group-card vca-card">
      <div class="group-card-head">
        <strong data-rename-vca="${v.id}" title="Double-click to rename">${esc(v.name)}</strong>
        <span class="muted-label">VCA · ${engine.getVcaMembers(v.id).length} member(s)</span>
        <button class="btn-mini ${v.mute ? "active-mute" : ""}" data-vmute="${v.id}">M</button>
        <button class="btn-mini ${v.solo ? "active-solo" : ""}" data-vsolo="${v.id}">S</button>
        <button class="btn-remove" data-vrm="${v.id}" title="Delete VCA">&times;</button>
      </div>
      <div class="ctrl-row"><label>Offset <span class="val">${fmtDb(v.gainDb)} dB</span></label><input type="range" min="-60" max="12" step="0.5" value="${v.gainDb}" data-vvol="${v.id}"></div>
      <div class="console-members">${engine.tracks.map((m) => `<label><input type="checkbox" data-vmem="${v.id}:${m.id}" ${(m.vcaIds || []).includes(v.id) ? "checked" : ""}> ${esc(m.name)}</label>`).join("")}</div>
    </div>`).join("");

  host.innerHTML = `<div class="groups-grid">${groupCards}${vcaCards}</div>`;
}

/* ========================================================================== *
 * Refresh
 * ========================================================================== */

function refreshAll() {
  if (!engine) return;
  ensureSelection();
  buildToolbar();
  decorateStrips();
  refreshToolbar();
  renderConsole();
  renderGroupsPanel();
}

/* ========================================================================== *
 * Event delegation
 * ========================================================================== */

function wireDelegation() {
  const root = document.body;

  root.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;

    const strip = t.closest(".track-strip, .console-strip[data-console-track]");
    if (strip) {
      const id = strip.dataset.trackId || strip.dataset.consoleTrack;
      if (id && id !== selectedId) {
        selectedId = id;
        decorateStrips();
        refreshToolbar();
        document.querySelectorAll("[data-console-track]").forEach((x) => x.classList.toggle("mixer-selected", x.dataset.consoleTrack === selectedId));
      }
    }

    const colorBtn = t.closest("[data-color-for]");
    if (colorBtn) {
      paletteFor = paletteFor === colorBtn.dataset.colorFor ? null : colorBtn.dataset.colorFor;
      refreshAll();
      return;
    }
    const sw = t.closest("[data-swatch]");
    if (sw) {
      const pal = sw.closest("[data-palette]");
      const [kind, id] = pal.dataset.palette.split(":");
      const color = sw.dataset.swatch;
      paletteFor = null;
      if (kind === "track") commit("Track colour", () => engine.setTrackColor(id, color));
      return;
    }
    if (!t.closest(".mixer-palette")) {
      if (paletteFor) { paletteFor = null; refreshAll(); }
    }

    const pol = t.closest("[data-pol]");
    if (pol) {
      const tr = trackById(pol.dataset.pol);
      if (tr) commit("Polarity invert", () => tr.setPolarity(!tr.polarity));
      return;
    }
    const arm = t.closest("[data-arm]");
    if (arm) {
      const tr = trackById(arm.dataset.arm);
      if (tr) commit("Record arm", () => { tr.armed = !tr.armed; });
      return;
    }
    const dup = t.closest("[data-dup]");
    if (dup) {
      selectedId = dup.dataset.dup;
      duplicateSelected();
      return;
    }
    const cm = t.closest("[data-cmute]");
    if (cm) {
      const tr = trackById(cm.dataset.cmute);
      if (tr) commit("Mute track", () => engine.setTrackMute(tr.id, !tr.mute));
      return;
    }
    const cs = t.closest("[data-csolo]");
    if (cs) {
      const tr = trackById(cs.dataset.csolo);
      if (tr) commit("Solo track", () => engine.setTrackSolo(tr.id, !tr.solo));
      return;
    }
    const gm = t.closest("[data-gmute]");
    if (gm) {
      const g = engine.groups.find((x) => x.id === gm.dataset.gmute);
      if (g) commit("Mute group", () => engine.setGroupMute(g.id, !g.mute));
      return;
    }
    const gso = t.closest("[data-gsolo]");
    if (gso) {
      const g = engine.groups.find((x) => x.id === gso.dataset.gsolo);
      if (g) commit("Solo group", () => engine.setGroupSolo(g.id, !g.solo));
      return;
    }
    const gc = t.closest("[data-gcollapse]");
    if (gc) {
      const g = engine.groups.find((x) => x.id === gc.dataset.gcollapse);
      if (g) { g.collapsed = !g.collapsed; refreshAll(); }
      return;
    }
    const grm = t.closest("[data-grm]");
    if (grm) {
      commit("Delete group", () => engine.removeGroup(grm.dataset.grm));
      return;
    }
    const add = t.closest("[data-gins-add]");
    if (add) {
      const [gid, type] = add.dataset.ginsAdd.split(":");
      const g = engine.groups.find((x) => x.id === gid);
      if (g) commit("Add group insert", () => g.addInsert(type));
      return;
    }
    const irm = t.closest("[data-gins-rm]");
    if (irm) {
      const [gid, iid] = irm.dataset.ginsRm.split(":");
      const g = engine.groups.find((x) => x.id === gid);
      if (g) commit("Remove group insert", () => g.removeInsert(iid));
      return;
    }
    const vm = t.closest("[data-vmute]");
    if (vm) {
      const v = engine.vcas.find((x) => x.id === vm.dataset.vmute);
      if (v) commit("Mute VCA", () => engine.setVcaMute(v.id, !v.mute));
      return;
    }
    const vs = t.closest("[data-vsolo]");
    if (vs) {
      const v = engine.vcas.find((x) => x.id === vs.dataset.vsolo);
      if (v) commit("Solo VCA", () => engine.setVcaSolo(v.id, !v.solo));
      return;
    }
    const vrm = t.closest("[data-vrm]");
    if (vrm) {
      commit("Delete VCA", () => engine.removeVca(vrm.dataset.vrm));
    }
  });

  root.addEventListener("dblclick", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const rn = t.closest("[data-rename]");
    if (rn) {
      beginRename(rn, rn.dataset.rename);
      return;
    }
    const rg = t.closest("[data-rename-group]");
    if (rg) {
      const g = engine.groups.find((x) => x.id === rg.dataset.renameGroup);
      const name = g && window.prompt("Group name", g.name);
      if (g && name && name.trim()) commit("Rename group", () => { g.name = name.trim().slice(0, 64); });
      return;
    }
    const rv = t.closest("[data-rename-vca]");
    if (rv) {
      const v = engine.vcas.find((x) => x.id === rv.dataset.renameVca);
      const name = v && window.prompt("VCA name", v.name);
      if (v && name && name.trim()) commit("Rename VCA", () => { v.name = name.trim().slice(0, 64); });
    }
  });

  root.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    const d = t.dataset;
    if (d.trim) {
      const tr = trackById(d.trim);
      if (!tr) return;
      tr.setTrim(Number(t.value));
      document.querySelectorAll(`[data-trim-val="${tr.id}"]`).forEach((x) => { x.textContent = fmtDb(tr.trimDb); });
    } else if (d.width) {
      const tr = trackById(d.width);
      if (!tr) return;
      tr.setWidth(Number(t.value));
      document.querySelectorAll(`[data-width-val="${tr.id}"]`).forEach((x) => { x.textContent = Math.round(tr.width * 100) + "%"; });
    } else if (d.cvol) {
      const tr = trackById(d.cvol);
      if (!tr) return;
      tr.setVolume(Number(t.value));
      const db = t.closest(".console-strip")?.querySelector(".console-db");
      if (db) db.textContent = fmtDb(tr.volumeDb) + " dB";
      const rack = $( `volVal_${tr.id}`);
      if (rack) rack.textContent = tr.volumeDb.toFixed(1) + " dB";
      const fader = document.querySelector(`[data-vol="${tr.id}"]`);
      if (fader) fader.value = String(tr.volumeDb);
    } else if (d.cpan) {
      const tr = trackById(d.cpan);
      if (tr) tr.setPan(Number(t.value));
    } else if (d.gvol) {
      const g = engine.groups.find((x) => x.id === d.gvol);
      if (g) g.setVolume(Number(t.value));
    } else if (d.gpan) {
      const g = engine.groups.find((x) => x.id === d.gpan);
      if (g) g.setPan(Number(t.value));
    } else if (d.vvol) {
      engine.setVcaGain(d.vvol, Number(t.value));
      updateEffectiveReadouts();
    } else if (d.geq) {
      const [gid, iid, band] = d.geq.split(":");
      const g = engine.groups.find((x) => x.id === gid);
      const slot = g && g.inserts.find((s) => s.id === iid);
      if (slot) slot.processor.setBand(Number(band), { gain: Number(t.value) });
    } else if (d.gcomp) {
      const [gid, iid, param] = d.gcomp.split(":");
      const g = engine.groups.find((x) => x.id === gid);
      if (g) g.updateInsertParams(iid, { [param]: Number(t.value) });
    } else if (t.hasAttribute("data-cmaster")) {
      engine.setMasterVolume(Number(t.value));
      const mv = $("masterVol");
      if (mv) mv.value = String(engine.masterVolumeDb);
      const mvTxt = $("masterVolVal");
      if (mvTxt) mvTxt.textContent = engine.masterVolumeDb.toFixed(1) + " dB";
    }
  });

  root.addEventListener("change", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const d = t.dataset || {};
    if (d.groupSel) {
      const id = d.groupSel;
      commit("Route track", () => engine.assignTrackToGroup(id, t.value || null));
    } else if (d.ginsEn) {
      const [gid, iid] = d.ginsEn.split(":");
      const g = engine.groups.find((x) => x.id === gid);
      if (g) commit("Toggle group insert", () => g.setInsertEnabled(iid, t.checked));
    } else if (d.vmem) {
      const [vid, tid] = d.vmem.split(":");
      commit("VCA membership", () => engine.assignTrackToVca(tid, vid, t.checked));
    } else if (d.gvol || d.gpan || d.vvol) {
      // Slider release: refresh labels.
      refreshAll();
    }
  });
}

function updateEffectiveReadouts() {
  for (const tr of engine.tracks) {
    const eff = typeof tr.getEffectiveDb === "function" ? tr.getEffectiveDb() : tr.volumeDb;
    const strip = document.querySelector(`[data-console-track="${tr.id}"] .console-db.eff`);
    if (strip) strip.textContent = "eff " + fmtDb(eff);
  }
}

/* ========================================================================== *
 * Keyboard shortcuts
 * ========================================================================== */

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function wireKeyboard() {
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;
    if (!engine.tracks.length) return;
    ensureSelection();
    const key = e.key;
    if (key === "m" || key === "M") {
      const tr = trackById(selectedId);
      if (!tr) return;
      e.preventDefault();
      commit("Mute track", () => engine.setTrackMute(tr.id, !tr.mute));
    } else if (key === "s" || key === "S") {
      const tr = trackById(selectedId);
      if (!tr) return;
      e.preventDefault();
      commit("Solo track", () => engine.setTrackSolo(tr.id, !tr.solo));
    } else if (key === "ArrowRight" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowUp") {
      e.preventDefault();
      const ids = engine.tracks.map((t) => t.id);
      const i = Math.max(0, ids.indexOf(selectedId));
      const dir = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
      selectedId = ids[Math.max(0, Math.min(ids.length - 1, i + dir))];
      refreshAll();
      const el = document.querySelector(`.track-strip[data-track-id="${selectedId}"]`);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });
}

/* ========================================================================== *
 * Meters for console strips
 * ========================================================================== */

function meterLoop() {
  if (engine && engine.mixerConsoleView) {
    const pct = (db) => ((Math.max(-60, Math.min(0, db)) + 60) / 60) * 100;
    for (const tr of engine.tracks) {
      const fill = document.querySelector(`[data-cmeter="${tr.id}"]`);
      if (fill) fill.style.height = pct(tr.getPeakDb()) + "%";
    }
    for (const g of engine.groups) {
      const fill = document.querySelector(`[data-gmeter="${g.id}"]`);
      if (fill) fill.style.height = pct(g.getPeakDb()) + "%";
    }
    const ml = $("consoleMeterL");
    const src = $("meterL");
    if (ml && src) ml.style.height = src.style.height;
  }
  requestAnimationFrame(meterLoop);
}

/* ========================================================================== *
 * Init
 * ========================================================================== */

export function initMixerUI() {
  const start = () => {
    if (!window.AetherMix || !window.AetherMix.engine) return false;
    engine = window.AetherMix.engine;
    history = window.AetherMix.history;
    engine.init();
    buildToolbar();
    wireDelegation();
    wireKeyboard();
    window.addEventListener("aethermix:tracks-rendered", () => refreshAll());
    engine.onChange(() => refreshAll());
    refreshAll();
    requestAnimationFrame(meterLoop);
    window.AetherMix.mixer = {
      refresh: refreshAll,
      select: (id) => { selectedId = id; refreshAll(); },
      getSelected: () => selectedId,
      reorderIds
    };
    return true;
  };
  if (start()) return;
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (start() || tries > 100) clearInterval(timer);
  }, 50);
}
