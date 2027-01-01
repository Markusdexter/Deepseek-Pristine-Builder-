/**
 * AetherMix Pro v2.9 (V29-5) — Mastering Certificate & HTML/SVG Spec Sheet UI
 */
import { setStatus } from "./ui.js";
import { buildMasteringCertificate, renderCertificateHtml } from "./mastering-certificate.js";

function mountCertUI() {
  if (document.getElementById("v29CertPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v29CertPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Audio Mastering Certificate & Spec Sheet");
  sec.innerHTML = `
    <div class="panel-header"><h3>Audio Mastering Certificate &amp; Printable HTML/SVG Spec Sheet (v2.9)</h3></div>
    <div class="panel-body">
      <button id="v29CertGenBtn" class="btn btn-sm">Generate Mastering Certificate (HTML + SVG)</button>
      <div id="v29CertStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Printable delivery spec sheet generator ready.</div>
    </div>`;
  host.appendChild(sec);

  const generate = () => {
    const cert = buildMasteringCertificate({
      title: "AetherMix Master Delivery",
      artist: "Studio Artist",
      integratedLufs: -14.0,
      truePeakDbTP: -1.1,
      lraLu: 6.2,
      crestDb: 9.6,
      correlation: 0.74
    });
    const html = renderCertificateHtml(cert);
    document.getElementById("v29CertStatus").textContent =
      `Certificate ${cert.certificateId} generated (${html.length} B printable HTML/SVG spec sheet).`;
    setStatus(`Mastering certificate ${cert.certificateId} ready.`);
    return { cert, html };
  };

  document.getElementById("v29CertGenBtn").addEventListener("click", generate);
  window.AetherMixCertificate = { generate };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountCertUI);
  else queueMicrotask(mountCertUI);
}
