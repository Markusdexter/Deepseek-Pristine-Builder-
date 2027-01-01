/**
 * AetherMix Pro v2.6 (V26-4) — Multi-Take Comping Lanes & Swipe-Comp Editor UI
 */
import { engine, setStatus } from "./ui.js";
import { CompingLaneManager } from "./comping-lanes.js";

function mountCompingUI() {
  if (document.getElementById("v26CompingPanel")) return;
  const host = document.getElementById("panel-mixer") || document.querySelector("main") || document.body;
  const manager = new CompingLaneManager();

  const sec = document.createElement("section");
  sec.id = "v26CompingPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Multi-Take Comping Lanes & Swipe-Comp Editor");
  sec.innerHTML = `
    <div class="panel-header"><h3>Multi-Take Comping Lanes &amp; Swipe-Comp Editor (v2.6)</h3></div>
    <div class="panel-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:6px;">
        <label>Crossfade (ms) <input id="v26CompFadeMs" type="number" value="10" min="0" max="100" step="1" style="width:60px"></label>
        <button id="v26CompRenderBtn" class="btn btn-sm">Demo Swipe-Comp &amp; Render</button>
      </div>
      <div id="v26CompStatus" role="status" aria-live="polite" style="font-size:12px;color:#9bb0cc;">Multi-take swipe-comping engine ready.</div>
    </div>`;
  host.appendChild(sec);

  const runDemoComp = () => {
    const t0 = engine.tracks?.[0]?.buffer || { sampleRate: 48000, numberOfChannels: 2, length: 4800, getChannelData: () => new Float32Array(4800).fill(0.2) };
    const t1 = engine.tracks?.[1]?.buffer || { sampleRate: 48000, numberOfChannels: 2, length: 4800, getChannelData: () => new Float32Array(4800).fill(0.4) };
    const n = Math.min(t0.length, t1.length, 48000);
    manager.addTake("take1", "Take 1", t0);
    manager.addTake("take2", "Take 2", t1);
    manager.swipeSelect("take1", 0, Math.floor(n / 2));
    manager.swipeSelect("take2", Math.floor(n / 2), n);
    const out = manager.renderCompBuffer({ crossfadeMs: Number(document.getElementById("v26CompFadeMs").value) || 10 });
    document.getElementById("v26CompStatus").textContent =
      `Rendered swipe-comp (${out.regions.length} regions, ${out.spliceCount} equal-power crossfade splice(s), ${out.buffer.length} samples).`;
    setStatus(`Rendered swipe-comp across ${out.regions.length} takes.`);
    return out;
  };

  document.getElementById("v26CompRenderBtn").addEventListener("click", runDemoComp);
  window.AetherMixComping = { manager, runDemoComp };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountCompingUI);
  else queueMicrotask(mountCompingUI);
}
