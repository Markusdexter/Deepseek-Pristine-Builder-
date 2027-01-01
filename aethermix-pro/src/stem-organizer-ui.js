/**
 * AetherMix Pro v2.5 (V25-5) — Stem Auto-Coloring, Grouping Presets & Cue-Marker Export UI
 */
import { engine, setStatus } from "./ui.js";
import { autoColorTracks, applyGroupingPreset, exportMarkersCsv, exportMarkersReaper, exportMarkersProTools } from "./stem-organizer.js";

function mountStemOrganizerUI() {
  if (document.getElementById("v25StemOrganizerPanel")) return;
  const host = document.getElementById("panel-mixer") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v25StemOrganizerPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Stem Auto-Coloring, Grouping Presets & Cue-Marker Export");
  sec.innerHTML = `
    <div class="panel-header"><h3>Stem Auto-Coloring, Grouping Presets &amp; Cue-Marker Export (v2.5)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <button id="v25AutoColorBtn" class="btn btn-sm">Auto-Color Stems</button>
        <select id="v25GroupPresetSel" aria-label="Track Grouping Preset">
          <option value="pop-rock">Pop / Rock</option>
          <option value="electronic">Electronic / Club</option>
          <option value="orchestral">Orchestral / Film</option>
        </select>
        <button id="v25ApplyGroupBtn" class="btn btn-sm">Apply Group Preset</button>
        <select id="v25MarkerFmtSel" aria-label="Cue Marker Export Format">
          <option value="csv">CSV Markers</option>
          <option value="reaper">Reaper (.csv)</option>
          <option value="protools">Pro Tools (.txt)</option>
        </select>
        <button id="v25ExportMarkersBtn" class="btn btn-sm">Export Cue Markers</button>
      </div>
      <div id="v25StemOrgStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">Stem organizer &amp; cue-marker exporter ready.</div>
    </div>`;
  host.appendChild(sec);

  const autoColor = () => {
    const res = autoColorTracks(engine.tracks || []);
    (engine.tracks || []).forEach((t, i) => { if (res[i]) t.color = res[i].color; });
    document.getElementById("v25StemOrgStatus").textContent =
      `Auto-colored ${res.length} track(s): ` + res.map((r) => `${r.name} (${r.role})`).join(", ");
    setStatus(`Auto-colored ${res.length} stems.`);
    return res;
  };

  const applyGroup = () => {
    const presetId = document.getElementById("v25GroupPresetSel").value;
    const res = applyGroupingPreset(engine.tracks || [], presetId);
    document.getElementById("v25StemOrgStatus").textContent =
      `Applied ${res.presetName}: ${Object.keys(res.groups).length} bus group(s).`;
    return res;
  };

  const exportMarkers = () => {
    const fmt = document.getElementById("v25MarkerFmtSel").value;
    const markers = (window.AetherMix?.markers?.length ? window.AetherMix.markers : [
      { name: "Intro", timeSec: 0, color: "#339af0" },
      { name: "Drop / Chorus", timeSec: 16.0, color: "#ff6b6b" }
    ]);
    const text = fmt === "reaper" ? exportMarkersReaper(markers)
      : fmt === "protools" ? exportMarkersProTools(markers, engine.sampleRate || 48000)
      : exportMarkersCsv(markers);
    document.getElementById("v25StemOrgStatus").textContent = `Generated ${fmt.toUpperCase()} cue sheet (${text.length} chars, ${markers.length} markers).`;
    return text;
  };

  document.getElementById("v25AutoColorBtn").addEventListener("click", autoColor);
  document.getElementById("v25ApplyGroupBtn").addEventListener("click", applyGroup);
  document.getElementById("v25ExportMarkersBtn").addEventListener("click", exportMarkers);
  window.AetherMixStemOrganizer = { autoColor, applyGroup, exportMarkers };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountStemOrganizerUI);
  else queueMicrotask(mountStemOrganizerUI);
}
