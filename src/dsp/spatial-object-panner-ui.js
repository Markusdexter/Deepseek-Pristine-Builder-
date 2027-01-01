/**
 * AetherMix Pro v2.7 (V27-3) — Spatial Object Panner UI
 */
import { setStatus } from "../ui.js";
import { SpatialObjectTrajectory, buildTrajectoryAdmAxml } from "./spatial-object-panner.js";

function mountSpatialPannerUI() {
  if (document.getElementById("v27SpatialPannerPanel")) return;
  const host = document.getElementById("panel-mastering") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v27SpatialPannerPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "3D Spatial Object Panner");
  sec.innerHTML = `
    <div class="panel-header"><h3>Loudness-Normalized 3D Spatial Object Panner &rarr; ADM BWF (v2.7)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <label>Azimuth (&deg;) <input id="v27SpAz" type="range" min="-180" max="180" value="-30" /></label>
        <label>Elevation (&deg;) <input id="v27SpEl" type="range" min="-90" max="90" value="20" /></label>
        <label>Distance <input id="v27SpDist" type="range" min="10" max="100" value="85" /></label>
        <button id="v27SpExportBtn" class="btn btn-sm">Generate ADM Trajectory XML</button>
      </div>
      <div id="v27SpStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">3D object trajectory panner ready (ITU-R BS.2076).</div>
    </div>`;
  host.appendChild(sec);

  const build = () => {
    const az = Number(document.getElementById("v27SpAz").value);
    const el = Number(document.getElementById("v27SpEl").value);
    const dist = Number(document.getElementById("v27SpDist").value) / 100;
    const traj = new SpatialObjectTrajectory("Lead Object");
    traj.addKeyframe(0, { azimuthDeg: az, elevationDeg: el, distance: dist });
    traj.addKeyframe(4, { azimuthDeg: -az, elevationDeg: el, distance: dist });
    const xml = buildTrajectoryAdmAxml(traj, { durationSec: 4 });
    document.getElementById("v27SpStatus").textContent =
      `ADM trajectory generated (${az}° → ${-az}°, el ${el}°, dist ${dist.toFixed(2)}, ${xml.length} B axml).`;
    setStatus("3D Spatial Object ADM trajectory ready.");
    return { traj, xml };
  };

  document.getElementById("v27SpExportBtn").addEventListener("click", build);
  window.AetherMixSpatialPanner = { build };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountSpatialPannerUI);
  else queueMicrotask(mountSpatialPannerUI);
}
