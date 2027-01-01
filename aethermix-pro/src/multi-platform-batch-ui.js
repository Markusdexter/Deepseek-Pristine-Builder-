/**
 * AetherMix Pro v2.3 Milestone 3 (V23-3) — Multi-Platform Batch Master Renderer UI.
 */

import { engine } from "./ui.js";
import { runBatchMasterInWorker } from "./workers/export-worker-client.js";

const $ = (id) => document.getElementById(id);

function mountMultiPlatformPanel() {
  if ($("v23BatchMasterPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.className = "panel";
  sec.id = "v23BatchMasterPanel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Multi-Platform Batch Master Renderer");
  sec.innerHTML = [
    '<div class="panel-header">',
    '  <h2>Multi-Platform Batch Master Renderer (v2.3)</h2>',
    '  <span class="muted-label">Spotify (-14) &bull; Apple (-16) &bull; Club (-8.5) &bull; EBU R128 (-23)</span>',
    '</div>',
    '<div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; font-size:12px;">',
    '  <select id="v23BatchFmt" aria-label="Batch master format"><option value="wav">24-bit WAV (BWF)</option><option value="flac">24-bit FLAC</option></select>',
    '  <button id="btnV23BatchRender" class="primary">Render 4-Platform ZIP</button>',
    '  <button id="btnV23BatchCancel" disabled>Cancel</button>',
    '</div>',
    '<div id="v23BatchStatus" class="muted-label" role="status" aria-live="polite" style="margin-top:6px;">Ready to render all 4 platform masters with exact BS.1770 loudness &amp; true-peak ceilings.</div>',
  ].join("\n");
  mainCol.appendChild(sec);

  let activeAc = null;
  const setStatus = (m) => { const el = $("v23BatchStatus"); if (el) el.textContent = m; };

  async function runBatch({ download = true, formatOverride = null } = {}) {
    const fmt = formatOverride || $("v23BatchFmt")?.value || "wav";
    activeAc = new AbortController();
    if ($("btnV23BatchCancel")) $("btnV23BatchCancel").disabled = false;
    setStatus(`Rendering master & normalizing 4 platforms (${fmt.toUpperCase()})...`);
    try {
      const buf = await engine.renderOffline();
      const batch = await runBatchMasterInWorker(buf, {
        format: fmt,
        signal: activeAc.signal,
        onProgress: (p) => setStatus(`Worker rendered ${p.done}/${p.total}: ${p.stage || ""} (${p.pct}%)...`),
      });
      if (download && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const url = URL.createObjectURL(new Blob([batch.zipBytes], { type: "application/zip" }));
        const a = document.createElement("a");
        a.href = url; a.download = `aethermix-4platform-masters-${fmt}.zip`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      const summary = batch.results.map((r) => `${r.id}: ${r.integratedLufs} LUFS / ${r.truePeakDbTp} dBTP`).join(" | ");
      setStatus(`Batch ZIP ready (${(batch.zipBytes.byteLength / 1024).toFixed(1)} KB): ${summary}`);
      return batch;
    } finally {
      activeAc = null;
      if ($("btnV23BatchCancel")) $("btnV23BatchCancel").disabled = true;
    }
  }

  $("btnV23BatchRender")?.addEventListener("click", () => { runBatch({ download: true }).catch((e) => setStatus("Error: " + e.message)); });
  $("btnV23BatchCancel")?.addEventListener("click", () => { if (activeAc) activeAc.abort(); });

  const apiObj = { runBatch };
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.multiPlatformBatch = apiObj;
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(mountMultiPlatformPanel, 0);
