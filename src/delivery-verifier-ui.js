/**
 * AetherMix Pro v2.2 Milestone 4 (V22-4) — Direct Streaming FLAC Download
 * & Automated Delivery Metadata Verifier UI.
 */

import { engine } from "./ui.js";
import { encodeWavArrayBuffer } from "./exporter.js";
import { runFlacExportInWorker } from "./workers/export-worker-client.js";
import {
  exportStreamingFlacBytes,
  verifyFlacDelivery,
  verifyWavBwfMetadata,
  verifyDeliveryArtifact,
} from "./delivery-verifier.js";

const $ = (id) => document.getElementById(id);

function mountDeliveryVerifierPanel() {
  if ($("v22DeliveryPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v22DeliveryPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Streaming FLAC Export and Automated Delivery Metadata Verifier");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Streaming FLAC Export &amp; Delivery Metadata Verifier (v2.2)</h2>',
    '  <span class="muted-label">Adaptive LPC + Partitioned Rice2 FLAC &bull; BWF + iXML + DDP + MD5 Verifier</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px;">',
    '  <select id="v22FlacBits" aria-label="FLAC bit depth"><option value="24">24-bit FLAC</option><option value="16">16-bit FLAC</option></select>',
    '  <button id="btnV22ExportFlac" class="primary">Stream Export Master .flac</button>',
    '  <button id="btnV22VerifyBwf">Verify Master BWF + iXML</button>',
    '  <button id="btnV22VerifyFile">Verify Delivery File...</button>',
    '  <input id="v22VerifyFileInput" type="file" accept=".wav,.flac,.zip" hidden />',
    '</div>',
    '<div id="v22DeliveryStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Ready to stream-export lossless FLAC or verify delivery metadata.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  const setStatus = (msg) => { const el = $("v22DeliveryStatus"); if (el) el.textContent = msg; };

  async function streamExportFlac({ download = true } = {}) {
    const bps = Number($("v22FlacBits")?.value || 24);
    setStatus(`Rendering master & streaming ${bps}-bit FLAC...`);
    const buf = await engine.renderOffline();
    const { flacBytes, chunkCount } = await runFlacExportInWorker(buf, { bitsPerSample: bps, blockSize: 4096, onProgress: (p) => setStatus(`Streaming ${bps}-bit FLAC in Worker: ${p.pct}%`) });
    const ver = verifyFlacDelivery(flacBytes);
    if (download && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const url = URL.createObjectURL(new Blob([flacBytes], { type: "audio/flac" }));
      const a = document.createElement("a");
      a.href = url; a.download = `aethermix-master-${bps}bit.flac`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setStatus(`Streamed ${bps}-bit FLAC (${(flacBytes.length / 1024).toFixed(1)} KB, ${chunkCount} chunks) — MD5 ${ver.md5Verified ? "VERIFIED" : "FAILED"}.`);
    return { flacBytes, chunkCount, verification: ver };
  }

  async function verifyMasterBwf() {
    setStatus("Rendering master BWF/iXML for metadata verification...");
    const buf = await engine.renderOffline();
    const wav = encodeWavArrayBuffer(buf, 24, { dither: "tpdf", includeBwf: true, description: "AetherMix Master" });
    const ver = verifyWavBwfMetadata(new Uint8Array(wav));
    setStatus(`BWF Audit: ${ver.ok ? "PASS" : "FAIL"} | ${ver.bitDepth}-bit ${ver.sampleRate} Hz | bext=${ver.hasBext} | iXML=${ver.hasIxml} | date=${ver.originationDate}.`);
    return ver;
  }

  $("btnV22ExportFlac")?.addEventListener("click", () => { streamExportFlac({ download: true }).catch((e) => setStatus("Error: " + e.message)); });
  $("btnV22VerifyBwf")?.addEventListener("click", () => { verifyMasterBwf().catch((e) => setStatus("Error: " + e.message)); });
  $("btnV22VerifyFile")?.addEventListener("click", () => $("v22VerifyFileInput")?.click());
  $("v22VerifyFileInput")?.addEventListener("change", async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    const ver = verifyDeliveryArtifact(new Uint8Array(await f.arrayBuffer()));
    setStatus(`Verified "${f.name}" [${ver.format}]: ${ver.ok ? "PASS" : "FAIL — " + ver.errors.join("; ")}.`);
    ev.target.value = "";
  });

  const apiObj = { streamExportFlac, verifyMasterBwf, verifyDeliveryArtifact };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.deliveryVerifier = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountDeliveryVerifierPanel, 0);
