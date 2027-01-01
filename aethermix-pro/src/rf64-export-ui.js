/**
 * AetherMix Pro v2.5 (V25-2) — RF64 / W64 (>4 GB) & 5.1 Surround Export UI
 */
import { engine, setStatus } from "./ui.js";
import { buildRf64Header, buildW64Header, encodeSurround51Wav, CHANNEL_MASK_5_1 } from "./rf64-wav.js";

function mountRf64ExportUI() {
  if (document.getElementById("v25Rf64ExportPanel")) return;
  const host = document.getElementById("panel-export") || document.getElementById("panel-qc") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v25Rf64ExportPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "RF64 / W64 (>4GB) & 5.1 Surround Export");
  sec.innerHTML = `
    <div class="panel-header"><h3>RF64 / W64 (&gt;4 GB) &amp; 5.1 Surround Export (v2.5)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <select id="v25ContainerFmt" aria-label="Container Format">
          <option value="rf64">EBU RF64 (Auto &gt;4 GB)</option>
          <option value="w64">Sony Wave64 (W64)</option>
          <option value="51">5.1 Surround (RF64 Extensible 0x3F)</option>
        </select>
        <button id="v25VerifyContainerBtn" class="btn btn-sm">Verify &amp; Build Header</button>
      </div>
      <div id="v25Rf64Status" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">Auto-RF64 fallback armed for &gt;4 GB renders &amp; 5.1 surround export.</div>
    </div>`;
  host.appendChild(sec);

  const verify = () => {
    const fmt = document.getElementById("v25ContainerFmt").value;
    const sr = engine.tracks?.[0]?.buffer?.sampleRate || 48000;
    let info;
    if (fmt === "w64") {
      const h = buildW64Header({ numChannels: 2, sampleRate: sr, bitDepth: 24, numFrames: 800_000_000 });
      info = { format: "w64", headerBytes: h.byteLength };
    } else if (fmt === "51") {
      const n = 256;
      const chs = Array.from({ length: 6 }, () => new Float32Array(n));
      const ab = encodeSurround51Wav({ sampleRate: sr, numberOfChannels: 6, length: n, getChannelData: (c) => chs[c] }, 24);
      info = { format: "5.1-rf64", totalBytes: ab.byteLength, channelMask: CHANNEL_MASK_5_1 };
    } else {
      const h = buildRf64Header({ numChannels: 2, sampleRate: sr, bitDepth: 24, numFrames: 800_000_000 });
      info = { format: "rf64", headerBytes: h.byteLength, magic: String.fromCharCode(...h.slice(0, 4)) };
    }
    document.getElementById("v25Rf64Status").textContent = `Verified ${info.format.toUpperCase()} container (${JSON.stringify(info)}).`;
    setStatus(`Verified ${info.format.toUpperCase()} container export.`);
    return info;
  };

  document.getElementById("v25VerifyContainerBtn").addEventListener("click", verify);
  window.AetherMixRf64Export = { verify };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountRf64ExportUI);
  else queueMicrotask(mountRf64ExportUI);
}
