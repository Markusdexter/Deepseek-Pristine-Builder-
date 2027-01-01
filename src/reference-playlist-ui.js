/**
 * AetherMix Pro v3.0 (V30-4) — Reference Playlist Manager & Genre Classifier UI
 */
import { setStatus } from "./ui.js";
import { ReferencePlaylistManager } from "./reference-playlist.js";

function mountRefPlaylistUI() {
  if (document.getElementById("v30RefPlaylistPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const pl = new ReferencePlaylistManager(-14.0);
  pl.addTrack({ id: "ref-pop", title: "Modern Pop Ref", lufs: -11.5, crestDb: 8.8, subEnergyRatio: 0.24 });
  pl.addTrack({ id: "ref-club", title: "Club Techno Ref", lufs: -8.2, crestDb: 6.4, subEnergyRatio: 0.41 });
  pl.addTrack({ id: "ref-jazz", title: "Acoustic Trio Ref", lufs: -18.0, crestDb: 15.2, subEnergyRatio: 0.11 });

  const sec = document.createElement("section");
  sec.id = "v30RefPlaylistPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Reference Playlist & Genre Target Classifier");
  sec.innerHTML = `
    <div class="panel-header"><h3>Reference Playlist Manager &amp; Genre Target Auto-Classifier (v3.0)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button id="v30RefPrevBtn" class="btn btn-sm">&larr; Prev Ref</button>
        <button id="v30RefNextBtn" class="btn btn-sm">Next Ref &rarr;</button>
      </div>
      <div id="v30RefPlaylistStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;"></div>
    </div>`;
  host.appendChild(sec);

  const render = () => {
    const cur = pl.getActiveTrack();
    document.getElementById("v30RefPlaylistStatus").textContent = cur
      ? `Active: ${cur.title} (${cur.lufs} LUFS, trim ${cur.trimDb >= 0 ? "+" : ""}${cur.trimDb} dB) → Target: ${cur.recommendedTarget.label}`
      : "No references loaded.";
    return cur;
  };
  render();

  document.getElementById("v30RefPrevBtn").addEventListener("click", () => { pl.prev(); const c = render(); setStatus(`Reference: ${c.title}`); });
  document.getElementById("v30RefNextBtn").addEventListener("click", () => { pl.next(); const c = render(); setStatus(`Reference: ${c.title}`); });
  window.AetherMixRefPlaylist = { manager: pl, next: () => { pl.next(); return render(); } };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountRefPlaylistUI);
  else queueMicrotask(mountRefPlaylistUI);
}
