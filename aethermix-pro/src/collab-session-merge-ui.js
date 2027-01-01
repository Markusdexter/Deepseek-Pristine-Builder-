/**
 * AetherMix Pro v2.8 (V28-4) — Collaborative Session Merge & CRDT Mix-Note Diffing UI
 */
import { setStatus } from "./ui.js";
import { mergeMixNotesCrdt, mergeSessionStates3Way } from "./collab-session-merge.js";

function mountCollabMergeUI() {
  if (document.getElementById("v28CollabMergePanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v28CollabMergePanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Collaborative Session Merge & Mix-Note Diffing");
  sec.innerHTML = `
    <div class="panel-header"><h3>Collaborative Session Merge &amp; CRDT Mix-Note Diffing (v2.8)</h3></div>
    <div class="panel-body">
      <button id="v28CollabDemoBtn" class="btn btn-sm">Run 3-Way Session + CRDT Note Merge</button>
      <div id="v28CollabStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">CRDT LWW-Element-Set &amp; 3-way session merger ready.</div>
    </div>`;
  host.appendChild(sec);

  const runDemo = () => {
    const crdt = mergeMixNotesCrdt(
      [{ id: "n1", timeSec: 12, author: "MixEng", text: "Check vocal sibilance", resolved: false, updatedAt: "2027-01-01T10:00:00Z" }],
      [{ id: "n1", timeSec: 12, author: "Client", text: "De-essed + resolved", resolved: true, updatedAt: "2027-01-01T10:05:00Z" },
       { id: "n2", timeSec: 48, author: "Client", text: "Lift chorus +0.5 dB", resolved: false, updatedAt: "2027-01-01T10:06:00Z" }]
    );
    const sess = mergeSessionStates3Way(
      { master: { targetLufs: -14, ceilingDb: -1.0 } },
      { master: { targetLufs: -16, ceilingDb: -1.0 } },
      { master: { targetLufs: -14, ceilingDb: -1.2 } }
    );
    document.getElementById("v28CollabStatus").textContent =
      `Merged ${crdt.activeNotes.length} CRDT notes + ${sess.autoMergedPaths.length} session params (${sess.conflicts.length} conflict(s)).`;
    setStatus("Collaborative session + CRDT note merge complete.");
    return { crdt, sess };
  };

  document.getElementById("v28CollabDemoBtn").addEventListener("click", runDemo);
  window.AetherMixCollabMerge = { runDemo };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountCollabMergeUI);
  else queueMicrotask(mountCollabMergeUI);
}
