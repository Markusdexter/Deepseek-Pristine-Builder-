/**
 * AetherMix Pro v2.4 (V24-5) — Session Diff & Project Snapshot History Browser UI
 */
import { engine, setStatus } from "./ui.js";
import { captureSessionState } from "./presets.js";
import { SnapshotHistoryBrowser } from "./session-diff.js";

function mountSessionDiffUI() {
  if (document.getElementById("v24SessionDiffPanel")) return;
  const host = document.getElementById("panel-qc") || document.getElementById("panel-master") || document.querySelector("main") || document.body;
  const browser = new SnapshotHistoryBrowser();

  const captureCurrent = () => {
    try { return captureSessionState(engine); }
    catch { return { master: { volumeDb: engine.masterVolumeDb || 0 }, tracks: (engine.tracks || []).map((t) => ({ name: t.name, volumeDb: t.volumeDb })) }; }
  };

  const r1 = browser.commitSnapshot("Initial Session", captureCurrent());

  const sec = document.createElement("section");
  sec.id = "v24SessionDiffPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Session Diff & Project Snapshot History Browser");
  sec.innerHTML = `
    <div class="panel-header"><h3>Session Diff &amp; Project Snapshot History Browser (v2.4)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
        <input id="v24SnapLabel" type="text" value="Mix Revision" style="width:130px" aria-label="Snapshot Label">
        <button id="v24SnapSaveBtn" class="btn btn-sm">Capture Snapshot</button>
        <select id="v24SnapSelA" aria-label="Revision A"></select>
        <span>vs</span>
        <select id="v24SnapSelB" aria-label="Revision B"></select>
        <button id="v24SnapDiffBtn" class="btn btn-sm">Compare Revisions</button>
      </div>
      <div id="v24SnapDiffOut" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">1 snapshot captured (${r1.id}). Capture another revision to diff.</div>
    </div>`;
  host.appendChild(sec);

  const refreshSelects = () => {
    const list = browser.listSnapshots();
    const opts = list.map((s) => `<option value="${s.id}">${s.id}: ${s.label}</option>`).join("");
    const selA = document.getElementById("v24SnapSelA");
    const selB = document.getElementById("v24SnapSelB");
    selA.innerHTML = opts;
    selB.innerHTML = opts;
    if (list.length >= 2) { selA.value = list[0].id; selB.value = list[list.length - 1].id; }
  };
  refreshSelects();

  document.getElementById("v24SnapSaveBtn").addEventListener("click", () => {
    const label = document.getElementById("v24SnapLabel").value || "Revision";
    const rev = browser.commitSnapshot(label, captureCurrent());
    refreshSelects();
    document.getElementById("v24SnapDiffOut").textContent = `Captured ${rev.id} ("${rev.label}"). Total revisions: ${browser.listSnapshots().length}.`;
    setStatus(`Captured session snapshot ${rev.id}.`);
  });

  document.getElementById("v24SnapDiffBtn").addEventListener("click", () => {
    const idA = document.getElementById("v24SnapSelA").value;
    const idB = document.getElementById("v24SnapSelB").value;
    const diff = browser.diffByIds(idA, idB);
    document.getElementById("v24SnapDiffOut").textContent =
      `Diff ${idA} → ${idB}: ${diff.summary.totalChanges} change(s) (master: ${diff.summary.masterCount}, tracks +${diff.summary.tracksAdded} / -${diff.summary.tracksRemoved} / ~${diff.summary.tracksModified}).`;
  });

  window.AetherMixSessionDiff = { browser, refreshSelects };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountSessionDiffUI);
  else queueMicrotask(mountSessionDiffUI);
}
