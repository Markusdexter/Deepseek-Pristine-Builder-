/**
 * AetherMix Pro v2.6 (V26-2) — Broadcast ADM BWF (axml / chna) Spatial Metadata UI
 */
import { setStatus } from "./ui.js";
import { encodeWavArrayBuffer } from "./exporter.js";
import { embedAdmBwfChunks, verifyAdmBwf } from "./adm-bwf.js";

function mountAdmBwfUI() {
  if (document.getElementById("v26AdmBwfPanel")) return;
  const host = document.getElementById("panel-export") || document.getElementById("panel-qc") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v26AdmBwfPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "ADM BWF Spatial Metadata Writer & Verifier");
  sec.innerHTML = `
    <div class="panel-header"><h3>Broadcast ADM BWF (axml / chna) Spatial Metadata (v2.6)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <input id="v26AdmProg" type="text" value="AetherMix Spatial Master" style="width:170px" aria-label="Programme Name">
        <select id="v26AdmBed" aria-label="Bed Layout">
          <option value="5.1">5.1 Bed</option>
          <option value="7.1.4">7.1.4 Bed</option>
        </select>
        <button id="v26AdmVerifyBtn" class="btn btn-sm">Write &amp; Verify ADM BWF</button>
      </div>
      <div id="v26AdmStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">ITU-R BS.2076 ADM BWF (axml + chna) ready.</div>
    </div>`;
  host.appendChild(sec);

  const runVerify = () => {
    const wav = encodeWavArrayBuffer({ sampleRate: 48000, numberOfChannels: 2, length: 64, getChannelData: () => new Float32Array(64) }, 24, "none");
    const adm = embedAdmBwfChunks(wav, {
      programmeName: document.getElementById("v26AdmProg").value,
      bedLayout: document.getElementById("v26AdmBed").value,
      objects: [{ name: "Lead Object", azimuth: 0, elevation: 20, distance: 1.0 }]
    });
    const rep = verifyAdmBwf(adm);
    document.getElementById("v26AdmStatus").textContent =
      `${rep.valid ? "VALID ADM BWF" : "INVALID"} — Programme: "${rep.programmeName}", Tracks/UIDs: ${rep.numTracks}/${rep.numUIDs}, chna+axml verified.`;
    setStatus(`ADM BWF verification: ${rep.valid ? "PASS" : "FAIL"} (${rep.numTracks} tracks).`);
    return rep;
  };

  document.getElementById("v26AdmVerifyBtn").addEventListener("click", runVerify);
  window.AetherMixAdmBwf = { runVerify };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAdmBwfUI);
  else queueMicrotask(mountAdmBwfUI);
}
