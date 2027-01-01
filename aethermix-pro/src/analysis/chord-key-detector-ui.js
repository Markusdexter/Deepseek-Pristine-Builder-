/**
 * AetherMix Pro v2.7 (V27-1) — Chord & Key Progression Detector UI
 */
import { engine, setStatus } from "../ui.js";
import { detectKeyAndScale, detectChordProgression, detectHarmonicClashes } from "./chord-key-detector.js";

function mountChordKeyUI() {
  if (document.getElementById("v27ChordKeyPanel")) return;
  const host = document.getElementById("panel-analysis") || document.querySelector("main") || document.body;

  const sec = document.createElement("section");
  sec.id = "v27ChordKeyPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Chord & Key Progression Detector");
  sec.innerHTML = `
    <div class="panel-header"><h3>Polyphonic Chord &amp; Key Detector + Harmonic Clash Warnings (v2.7)</h3></div>
    <div class="panel-body">
      <button id="v27ChordAnalyzeBtn" class="btn btn-sm">Detect Key, Chords &amp; Harmonic Clashes</button>
      <div id="v27ChordStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">Click to analyze musical key, chord progression &amp; track clashes.</div>
    </div>`;
  host.appendChild(sec);

  const analyze = () => {
    const t0 = engine.tracks?.[0]?.buffer;
    const t1 = engine.tracks?.[1]?.buffer || t0;
    const sr = t0?.sampleRate || 48000;
    const len = Math.min(sr * 2, t0?.length || 4800);
    const s0 = t0 ? t0.getChannelData(0).subarray(0, len) : new Float32Array(len);
    const s1 = t1 ? t1.getChannelData(0).subarray(0, Math.min(len, t1.length)) : s0;
    const key = detectKeyAndScale(s0, sr);
    const chords = detectChordProgression(s0, sr, 0.5);
    const clash = detectHarmonicClashes(s0, s1, sr);
    document.getElementById("v27ChordStatus").textContent =
      `Key: ${key.key} (${Math.round(key.confidence * 100)}%) | Chords: ${chords.slice(0, 6).map((c) => c.chord).join(" → ") || "N/A"} | Clashes: ${clash.clashes.length}`;
    setStatus(`Detected key: ${key.key} (${clash.clashes.length} harmonic clash warning(s)).`);
    return { key, chords, clash };
  };

  document.getElementById("v27ChordAnalyzeBtn").addEventListener("click", analyze);
  window.AetherMixChordKey = { analyze };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountChordKeyUI);
  else queueMicrotask(mountChordKeyUI);
}
