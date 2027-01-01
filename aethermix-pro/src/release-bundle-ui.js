/**
 * AetherMix Pro v3.0 (V30-5) — One-Click Release Bundle Generator UI
 */
import { engine, setStatus } from "./ui.js";
import { RELEASE_PIPELINE_PRESETS, generateReleaseBundle } from "./release-bundle.js";

function mountReleaseBundleUI() {
  if (document.getElementById("v30ReleaseBundlePanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const opts = Object.values(RELEASE_PIPELINE_PRESETS)
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join("");

  const sec = document.createElement("section");
  sec.id = "v30ReleaseBundlePanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "One-Click Release Bundle Generator");
  sec.innerHTML = `
    <div class="panel-header"><h3>One-Click Release Bundle Generator (WAV + FLAC + ADM + Cert + QC ZIP) (v3.0)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <select id="v30RelPreset">${opts}</select>
        <button id="v30RelBuildBtn" class="btn btn-sm">Build 5-Artifact Release ZIP</button>
      </div>
      <div id="v30RelStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Ready to package WAV, FLAC, ADM BWF, HTML/SVG Certificate &amp; QC JSON.</div>
    </div>`;
  host.appendChild(sec);

  const build = () => {
    const preset = document.getElementById("v30RelPreset").value;
    const t0 = engine.tracks?.[0]?.buffer;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(Math.round(sr * 0.25), t0?.length || 4800);
    const L = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const R = t0 && t0.numberOfChannels > 1 ? t0.getChannelData(1).subarray(0, len) : L;
    const buf = { numberOfChannels: 2, sampleRate: sr, length: len, getChannelData: (c) => (c === 0 ? L : R) };
    const res = generateReleaseBundle(buf, { title: "AetherMix v3.0 Master", artist: "Studio", preset });
    document.getElementById("v30RelStatus").textContent =
      `Release ZIP built (${(res.zipBytes.byteLength / 1024).toFixed(1)} KB, 5 files: WAV + ${res.flacMagic} + ADM=${res.admVerification.valid ? "OK" : "ERR"} + ${res.certificate.certificateId} + QC JSON).`;
    setStatus(`One-click release bundle ready (${res.manifest.length} artifacts).`);
    return res;
  };

  document.getElementById("v30RelBuildBtn").addEventListener("click", build);
  window.AetherMixReleaseBundle = { build };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountReleaseBundleUI);
  else queueMicrotask(mountReleaseBundleUI);
}
