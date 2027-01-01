/**
 * AetherMix Pro v1.8 Milestone 2 (V18-2) — Album Mastering Sequencer Dark Studio UI.
 */

import { engine } from "./ui.js";
import { compileAlbumMaster, buildDdpImageSet, parseDdpImageSet } from "./album-sequencer.js";
import { encodeWavArrayBuffer } from "./exporter.js";

const $ = (id) => document.getElementById(id);

function buildPanel() {
  if ($("albumSequencerPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const sec = document.createElement("section");
  sec.id = "albumSequencerPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Album Mastering Sequencer, CUE Sheet and DDP Export");
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>Album Mastering Sequencer &amp; CUE Sheet <span class="muted-label">(v1.8)</span></h2>' +
    '<span class="muted-label">Sequence session tracks with gaps, equal-power crossfades &amp; LUFS balancing</span>' +
    "</div>" +
    '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px;font-size:11.5px;color:#c7d5e8">' +
    '<label>Album Title <input type="text" id="albTitle" value="AetherMix Sessions" style="background:#0c1017;color:#dbe4f0;border:1px solid #2b3445;border-radius:4px;padding:3px 6px;width:150px"></label>' +
    '<label>Gap (s) <input type="number" id="albGapSec" value="1.0" min="0" max="10" step="0.25" style="width:54px"></label>' +
    '<label>Crossfade (s) <input type="number" id="albXfadeSec" value="0" min="0" max="5" step="0.25" style="width:54px"></label>' +
    '<label>Target LUFS <input type="number" id="albTargetLufs" value="-14" min="-24" max="-6" step="0.5" style="width:54px"></label>' +
    '<label class="inline-check"><input type="checkbox" id="albBalanceOn" checked> Loudness Balance</label>' +
    '<button id="btnAlbCompile" class="primary">Compile Album &amp; CUE</button><button id="btnAlbDdp" title="Export Red Book DDP 2.00 image set (DDPID, DDPMS, DDPPQ, IMAGE.DAT) as ZIP">Export DDP 2.00 (.zip)</button>' +
    '<span id="albStatus" class="muted-label" role="status" aria-live="polite">Ready</span>' +
    "</div>" +
    '<pre id="albCuePreview" style="margin:0;padding:8px;background:#090d14;border:1px solid #1c2536;border-radius:5px;font-size:11px;color:#9fdfff;max-height:140px;overflow:auto"></pre>';

  mainCol.appendChild(sec);

  $("btnAlbCompile")?.addEventListener("click", () => {
    const tracks = (engine.tracks || []).filter((t) => t.buffer).map((t) => ({
      title: t.name,
      performer: "AetherMix Pro",
      buffer: t.buffer,
      gapSec: Number($("albGapSec")?.value ?? 1.0),
      crossfadeSec: Number($("albXfadeSec")?.value ?? 0),
    }));
    if (!tracks.length) {
      if ($("albStatus")) $("albStatus").textContent = "No tracks with audio loaded.";
      return;
    }
    const res = compileAlbumMaster(tracks, {
      albumTitle: $("albTitle")?.value || "AetherMix Album",
      performer: "AetherMix Pro",
      targetLufs: Number($("albTargetLufs")?.value ?? -14),
      balanceLoudness: Boolean($("albBalanceOn")?.checked),
    });
    if ($("albCuePreview")) $("albCuePreview").textContent = res.cueSheet;
    if ($("albStatus")) {
      $("albStatus").textContent = "Compiled " + res.report.length + " tracks (" + res.totalDurationSec.toFixed(1) + " s) + Red Book CUE.";
    }
    if (window.AetherMix) window.AetherMix.lastAlbumCompile = res;
  });

  $("btnAlbDdp")?.addEventListener("click", () => {
    const tracks = (engine.tracks || []).filter((t) => t.buffer).map((t) => ({
      title: t.name,
      performer: "AetherMix Pro",
      buffer: t.buffer,
      gapSec: Number($("albGapSec")?.value ?? 1.0),
      crossfadeSec: Number($("albXfadeSec")?.value ?? 0),
    }));
    if (!tracks.length) {
      if ($("albStatus")) $("albStatus").textContent = "No tracks with audio loaded.";
      return;
    }
    const title = $("albTitle")?.value || "AetherMix Album";
    const res = compileAlbumMaster(tracks, {
      albumTitle: title,
      performer: "AetherMix Pro",
      targetLufs: Number($("albTargetLufs")?.value ?? -14),
      balanceLoudness: Boolean($("albBalanceOn")?.checked),
    });
    const ddp = buildDdpImageSet(res, { title, performer: "AetherMix Pro" });
    if ($("albCuePreview")) $("albCuePreview").textContent = res.cueSheet;
    if ($("albStatus")) {
      $("albStatus").textContent = "DDP 2.00 ready: " + ddp.totalSectors + " CDDA sectors (" + (ddp.zipBytes.length / 1024).toFixed(1) + " KB ZIP, " + ddp.pqRecordCount + " PQ records).";
    }
    if (window.AetherMix) {
      window.AetherMix.lastAlbumCompile = res;
      window.AetherMix.lastDdpImageSet = ddp;
    }
    if (!window.__AETHERMIX_NO_DOWNLOAD) {
      const blob = new Blob([ddp.zipBytes], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = title.replace(/[^a-zA-Z0-9_-]+/g, "_") + "_DDP200.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  });
}

function boot() {
  buildPanel();
  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.albumSequencer = { compileAlbumMaster, buildDdpImageSet, parseDdpImageSet, encodeWavArrayBuffer };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
