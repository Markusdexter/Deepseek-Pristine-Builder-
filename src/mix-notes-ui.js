/**
 * AetherMix Pro v2.7 (V27-5) — Mix Notes & Client Review Pack UI
 */
import { setStatus } from "../ui.js";
import { MixNotesManager } from "./mix-notes.js";

function mountMixNotesUI() {
  if (document.getElementById("v27MixNotesPanel")) return;
  const host = document.getElementById("panel-sessions") || document.querySelector("main") || document.body;
  const mgr = new MixNotesManager("AetherMix Session");

  const sec = document.createElement("section");
  sec.id = "v27MixNotesPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mix Notes & Client Review Pack");
  sec.innerHTML = `
    <div class="panel-header"><h3>Mix Notes, Client Review Comments &amp; JSON Review Pack (v2.7)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <input id="v27NoteTime" type="number" min="0" step="0.5" value="15.0" style="width:72px;" title="Time (sec)" />
        <input id="v27NoteAuthor" type="text" value="Client" style="width:90px;" placeholder="Author" />
        <input id="v27NoteText" type="text" value="Check vocal clarity on chorus" style="flex:1;min-width:180px;" placeholder="Time-stamped review comment..." />
        <button id="v27NoteAddBtn" class="btn btn-sm">+ Add Note</button>
        <button id="v27NoteExportBtn" class="btn btn-sm">Export JSON Review Pack</button>
      </div>
      <div id="v27NoteList" style="font-size:12px;margin-top:6px;color:#9bb0cc;">No review notes yet.</div>
    </div>`;
  host.appendChild(sec);

  const render = () => {
    const list = mgr.listNotes();
    document.getElementById("v27NoteList").textContent = list.length
      ? list.map((n) => `[${n.timecode}] ${n.author}: ${n.text}${n.resolved ? " (resolved)" : ""}`).join(" | ")
      : "No review notes yet.";
  };

  const add = () => {
    const timeSec = Number(document.getElementById("v27NoteTime").value) || 0;
    const author = document.getElementById("v27NoteAuthor").value || "Client";
    const text = document.getElementById("v27NoteText").value || "Review note";
    const note = mgr.addNote({ timeSec, author, text });
    render();
    setStatus(`Added mix note at ${note.timecode}.`);
    return note;
  };

  const exportPack = () => {
    const json = mgr.exportReviewPack();
    setStatus(`Exported JSON review pack (${json.length} bytes, ${mgr.notes.length} note(s)).`);
    return json;
  };

  document.getElementById("v27NoteAddBtn").addEventListener("click", add);
  document.getElementById("v27NoteExportBtn").addEventListener("click", exportPack);
  window.AetherMixNotes = { mgr, add, exportPack };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountMixNotesUI);
  else queueMicrotask(mountMixNotesUI);
}
