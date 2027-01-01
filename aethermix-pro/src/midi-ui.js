/**
 * AetherMix Pro v1.7 Milestone 5 (V17-5) — WebMIDI Controller CC Mapping & MIDI Learn UI.
 */

import { engine } from "./ui.js";
import { MidiCCMapper, MIDI_TARGET_PRESETS } from "./midi-cc.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "aethermix_v17_midi_mappings";

const CSS = [
  ".midi-panel .midi-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 11.5px; color: #c7d5e8; }",
  ".midi-panel select, .midi-panel input[type=number] { background: #0c1017; color: #dbe4f0; border: 1px solid #2b3445; border-radius: 4px; padding: 3px 6px; font-size: 11.5px; }",
  ".midi-panel .midi-pill { background: #131c2b; border: 1px solid #2a3952; border-radius: 4px; padding: 3px 8px; font-size: 11px; color: #9fdfff; }",
  ".midi-panel .midi-learn-on { background: #78350f !important; border-color: #f59e0b !important; color: #fef3c7 !important; }",
  ".midi-panel table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-top: 6px; }",
  ".midi-panel th, .midi-panel td { padding: 4px 6px; border-bottom: 1px solid #1c2433; text-align: left; }",
  ".midi-panel th { color: #8c9db5; font-weight: 500; }"
].join("\n");

let mapper = null;

function injectStyles() {
  if ($("midiStyles")) return;
  const s = document.createElement("style");
  s.id = "midiStyles";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function dispatchToEngine(target, val) {
  if (target === "master:volume") {
    if (typeof engine.setMasterVolume === "function") engine.setMasterVolume(val);
    else engine.masterVolumeDb = val;
  } else if (target === "transport:play") {
    if (typeof engine.play === "function") engine.play();
  } else if (target === "transport:stop") {
    if (typeof engine.stop === "function") engine.stop();
  } else if (target.startsWith("track:")) {
    const [, idxStr, param] = target.split(":");
    const tr = engine.tracks && engine.tracks[Number(idxStr)];
    if (!tr) return;
    if (param === "volume" && typeof tr.setVolume === "function") tr.setVolume(val);
    else if (param === "pan" && typeof tr.setPan === "function") tr.setPan(val);
  }
  const st = $("midiLastMsg");
  if (st) st.textContent = "Last: " + target + " = " + val.toFixed(2);
}

function saveMappings() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(mapper.toJSON())); } catch {}
}

function loadMappings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) mapper.fromJSON(JSON.parse(raw));
  } catch {}
}

function renderMappings() {
  const tbody = $("midiMapBody");
  const learnBtn = $("btnMidiLearn");
  if (learnBtn) {
    learnBtn.classList.toggle("midi-learn-on", mapper.isLearning());
    learnBtn.textContent = mapper.isLearning() ? "Waiting for CC... (Cancel)" : "MIDI Learn";
  }
  if (!tbody) return;
  const list = mapper.getMappings();
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted-label">No MIDI CC mappings yet — choose a target and click MIDI Learn.</td></tr>';
    return;
  }
  tbody.innerHTML = list.map((m) =>
    "<tr><td>Ch " + (m.channel === 0 ? "Omni" : m.channel) + "</td><td>CC " + m.cc + "</td><td>" + m.label +
    "</td><td>" + m.min + " .. " + m.max + " (" + m.curve + ")</td>" +
    '<td><button class="v16-btn" data-midi-del="' + m.id + '">Remove</button></td></tr>'
  ).join("");
  tbody.querySelectorAll("[data-midi-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mapper.removeMapping(btn.dataset.midiDel);
      saveMappings();
    });
  });
}

function buildPanel() {
  if ($("midiPanel")) return;
  const mainCol = document.querySelector(".main-col");
  if (!mainCol) return;

  const opts = MIDI_TARGET_PRESETS
    .map((p, i) => '<option value="' + i + '">' + p.label + "</option>")
    .join("");

  const sec = document.createElement("section");
  sec.id = "midiPanel";
  sec.className = "panel midi-panel";
  sec.innerHTML =
    '<div class="panel-header">' +
    '<h2>WebMIDI Hardware Controller &amp; MIDI Learn <span class="muted-label">(v1.7)</span></h2>' +
    '<span class="muted-label">Map hardware faders/knobs to mixer tracks, pan &amp; transport</span>' +
    "</div>" +
    '<div class="midi-row">' +
    '<button id="btnMidiConnect" class="primary">Connect WebMIDI</button>' +
    '<span class="midi-pill" id="midiDeviceStatus">Devices: Not connected</span>' +
    '<select id="midiTargetSelect">' + opts + "</select>" +
    '<button id="btnMidiLearn">MIDI Learn</button>' +
    '<span class="midi-pill" id="midiLastMsg">Last: --</span>' +
    "</div>" +
    '<div class="midi-row">' +
    '<span class="muted-label">Virtual CC Test:</span>' +
    '<label>Ch <input type="number" id="midiSimCh" value="1" min="1" max="16" style="width:46px"></label>' +
    '<label>CC# <input type="number" id="midiSimCc" value="7" min="0" max="127" style="width:52px"></label>' +
    '<input type="range" id="midiSimVal" min="0" max="127" value="100" style="width:120px">' +
    '<button id="btnMidiSimSend">Send CC</button>' +
    "</div>" +
    '<table><thead><tr><th>Channel</th><th>CC</th><th>Target</th><th>Range</th><th></th></tr></thead>' +
    '<tbody id="midiMapBody"></tbody></table>';

  mainCol.appendChild(sec);
  renderMappings();

  $("btnMidiConnect")?.addEventListener("click", async () => {
    const res = await mapper.connectWebMidi();
    const st = $("midiDeviceStatus");
    if (st) {
      st.textContent = res.ok
        ? ("Devices: " + (res.inputs.length ? res.inputs.join(", ") : "WebMIDI ready (0 hardware ports)"))
        : ("WebMIDI: " + res.reason);
    }
  });

  $("btnMidiLearn")?.addEventListener("click", () => {
    if (mapper.isLearning()) {
      mapper.cancelLearn();
    } else {
      const idx = Number($("midiTargetSelect")?.value ?? 0);
      const spec = MIDI_TARGET_PRESETS[idx] || MIDI_TARGET_PRESETS[0];
      mapper.armLearn(spec);
    }
  });

  const sendSim = () => {
    const ch = Math.max(1, Math.min(16, Number($("midiSimCh")?.value ?? 1) | 0));
    const cc = Math.max(0, Math.min(127, Number($("midiSimCc")?.value ?? 7) | 0));
    const val = Math.max(0, Math.min(127, Number($("midiSimVal")?.value ?? 64) | 0));
    mapper.handleMidiBytes(new Uint8Array([0xb0 | (ch - 1), cc, val]));
  };
  $("btnMidiSimSend")?.addEventListener("click", sendSim);
  $("midiSimVal")?.addEventListener("input", sendSim);
}

function boot() {
  injectStyles();
  mapper = new MidiCCMapper({
    onDispatch: dispatchToEngine,
    onLearn: () => { saveMappings(); renderMappings(); },
    onChange: renderMappings,
  });
  loadMappings();
  buildPanel();

  const expose = () => {
    if (!window.AetherMix) return false;
    window.AetherMix.midi = {
      mapper,
      connectWebMidi: () => mapper.connectWebMidi(),
      simulateCC: (ch, cc, val) => mapper.handleMidiBytes(new Uint8Array([0xb0 | ((ch - 1) & 0x0f), cc & 0x7f, val & 0x7f])),
    };
    return true;
  };
  if (!expose()) {
    const t = setInterval(() => { if (expose()) clearInterval(t); }, 100);
  }
}

setTimeout(boot, 0);
