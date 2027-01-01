const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/**
 * AetherMix Pro v1.8 Milestone 1 (V18-1) — Live External Sidechain Router UI.
 */

import { engine } from "./ui.js";
import { SidechainRouter } from "./sidechain-router.js";

const $ = (id) => document.getElementById(id);
let router = null;

function syncSelectors() {
  const tracks = engine.tracks || [];
  const srcSel = $("scSrcTrack");
  const tgtSel = $("scTgtInsert");
  if (srcSel) {
    const prev = srcSel.value;
    srcSel.innerHTML = tracks.length
      ? tracks.map((t) => '<option value="' + t.id + '">' + t.name + "</option>").join("")
      : '<option value="">(No tracks)</option>';
    if (prev && tracks.some((t) => t.id === prev)) srcSel.value = prev;
  }
  if (tgtSel) {
    const opts = [];
    for (const tr of tracks) {
      for (const s of tr.inserts || []) {
        if (s.processor && s.processor.sidechainInput) {
          opts.push('<option value="' + tr.id + "::" + s.id + '">' + tr.name + " -> " + s.type + "</option>");
        }
      }
    }
    tgtSel.innerHTML = opts.length ? opts.join("") : '<option value="">(Add specproc or mbsidechain insert to a track)</option>';
  }
  renderRoutes();
}

function renderRoutes() {
  const wrap = $("scRoutesList");
  if (!wrap || !router) return;
  const list = router.listRoutes();
  if (!list.length) {
    wrap.innerHTML = '<span class="muted-label">No live external sidechain routes active.</span>';
    return;
  }
  wrap.innerHTML = list.map((r) =>
    '<span class="v16-mk-chip">' + escHtml(r.sourceName) + " &rarr; " + escHtml(r.targetName) + " (" + r.insertType + ")" +
    ' <span class="v16-mk-del" aria-label="Disconnect sidechain route" data-sc-del="' + r.targetTrackId + "::" + r.insertId + '">&times;</span></span>'
  ).join("");
  wrap.querySelectorAll("[data-sc-del]").forEach((el) => {
    el.addEventListener("click", () => {
      const [tid, iid] = el.dataset.scDel.split("::");
      router.disconnect(tid, iid);
      renderRoutes();
    });
  });
}

function buildPanel() {
  if ($("sidechainRouterPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "sidechainRouterPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "External Sidechain Bus Router");
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Live External Sidechain Bus Router <span class="muted-label">(v1.8 — specproc &amp; mbsidechain)</span></h2>' +
    '<span class="muted-label">Route any track output into live AudioWorklet Input 1</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label>Key Source <select id="scSrcTrack"></select></label>' +
    '<label>Target Insert <select id="scTgtInsert"></select></label>' +
    '<button id="btnScRoute" class="primary">Connect Sidechain</button>' +
    '<span id="scStatus" class="muted-label" role="status" aria-live="polite">Ready</span>' +
    "</div>" +
    '<div id="scRoutesList" style="display:flex;flex-wrap:wrap;gap:6px"></div>';
  mainCol.appendChild(sec);
  syncSelectors();

  $("btnScRoute")?.addEventListener("click", () => {
    const srcId = $("scSrcTrack")?.value;
    const raw = $("scTgtInsert")?.value || "";
    const [tgtId, insId] = raw.split("::");
    const res = router.connect(srcId, tgtId, insId);
    if ($("scStatus")) $("scStatus").textContent = res.ok ? "Connected live sidechain route." : res.error;
    renderRoutes();
  });
}

function boot() {
  router = new SidechainRouter(engine);
  buildPanel();
  engine.onChange(() => syncSelectors());
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.sidechainRouter = router;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
