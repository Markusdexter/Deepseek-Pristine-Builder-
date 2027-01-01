/**
 * AetherMix Pro v3.0 (V30-3) — OpenTimelineIO & DAWproject XML Interchange UI
 */
import { engine, setStatus } from "./ui.js";
import { exportOpenTimelineIO, exportDawprojectXml } from "./interchange-export.js";

function mountInterchangeUI() {
  if (document.getElementById("v30InterchangePanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v30InterchangePanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "OpenTimelineIO & DAWproject Export");
  sec.innerHTML = `
    <div class="panel-header"><h3>OpenTimelineIO (.otio) &amp; DAWproject XML Export (v3.0)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="v30OtioBtn" class="btn btn-sm">Export OTIO JSON</button>
        <button id="v30DawpBtn" class="btn btn-sm">Export DAWproject XML</button>
      </div>
      <div id="v30InterchangeStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Cross-DAW interchange exporter ready.</div>
    </div>`;
  host.appendChild(sec);

  const getSession = () => ({
    title: "AetherMix v3.0 Session",
    sampleRate: engine.ctx?.sampleRate || 48000,
    bpm: 120,
    tracks: (engine.tracks || []).map((t, i) => ({
      id: t.id || `trk_${i + 1}`,
      name: t.name,
      durationSec: t.buffer?.duration || 4.0,
      gainDb: 0,
      pan: t.pan || 0,
      file: `stems/${t.id || i}.wav`
    }))
  });

  const exportOtio = () => {
    const json = exportOpenTimelineIO(getSession());
    document.getElementById("v30InterchangeStatus").textContent = `OpenTimelineIO Timeline.1 generated (${json.length} bytes).`;
    setStatus("OpenTimelineIO (.otio) export ready.");
    return json;
  };

  const exportDawp = () => {
    const xml = exportDawprojectXml(getSession());
    document.getElementById("v30InterchangeStatus").textContent = `DAWproject v1.0 project.xml generated (${xml.length} bytes).`;
    setStatus("DAWproject XML export ready.");
    return xml;
  };

  document.getElementById("v30OtioBtn").addEventListener("click", exportOtio);
  document.getElementById("v30DawpBtn").addEventListener("click", exportDawp);
  window.AetherMixInterchange = { exportOtio, exportDawp };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountInterchangeUI);
  else queueMicrotask(mountInterchangeUI);
}
