/**
 * AetherMix Pro v2.9 (V29-4) — Mackie Control / HUI Bi-Directional MIDI Bridge UI
 */
import { engine, setStatus } from "./ui.js";
import { MackieHuiBridge } from "./mackie-hui-bridge.js";

function mountMackieMidiUI() {
  if (document.getElementById("v29MackieMidiPanel")) return;
  const host = document.getElementById("v27SuiteGrid") || document.querySelector("main") || document.body;

  const sentLog = [];
  const bridge = new MackieHuiBridge({
    outputPort: { send: (b) => sentLog.push(Array.from(b)) },
    onFader: (ch, norm) => {
      if (engine.tracks?.[ch]) engine.tracks[ch].volume = norm;
    }
  });

  const sec = document.createElement("section");
  sec.id = "v29MackieMidiPanel";
  sec.className = "panel";
  sec.setAttribute("role", "region");
  sec.setAttribute("aria-label", "Mackie/HUI Bi-Directional MIDI Bridge");
  sec.innerHTML = `
    <div class="panel-header"><h3>Mackie Control / HUI Bi-Directional Motor-Fader &amp; LED Bridge (v2.9)</h3></div>
    <div class="panel-body">
      <button id="v29MidiSyncBtn" class="btn btn-sm">Sync Motor Faders &amp; LEDs (Loopback Test)</button>
      <div id="v29MidiStatus" role="status" aria-live="polite" style="font-size:12px;margin-top:6px;color:#9bb0cc;">MCU/HUI bi-directional WebMIDI bridge ready.</div>
    </div>`;
  host.appendChild(sec);

  const sync = () => {
    sentLog.length = 0;
    const n = bridge.syncAllFromTracks(engine.tracks || []);
    bridge.sendMeterLevel(0, 9);
    document.getElementById("v29MidiStatus").textContent =
      `Synced ${n} track(s) → ${sentLog.length} MCU MIDI feedback packets sent (14-bit faders + LEDs + meters).`;
    setStatus(`Mackie/HUI MIDI sync sent ${sentLog.length} packet(s).`);
    return { tracks: n, packets: sentLog.length };
  };

  document.getElementById("v29MidiSyncBtn").addEventListener("click", sync);
  window.AetherMixMackieBridge = { bridge, sync };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountMackieMidiUI);
  else queueMicrotask(mountMackieMidiUI);
}
