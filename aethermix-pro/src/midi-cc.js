/**
 * AetherMix Pro v1.7 Milestone 5 (V17-5) — WebMIDI Hardware Controller CC Mapping & MIDI Learn.
 *
 * Pure ES module with DOM-free testable MidiCCMapper + optional browser WebMIDI bridge.
 * Supports Omni (channel 0) or channels 1–16, linear/toggle curves, MIDI Learn, and JSON persistence.
 */

export const MIDI_TARGET_PRESETS = Object.freeze([
  { target: "master:volume", label: "Master Volume (dB)", min: -36, max: 6, curve: "linear" },
  { target: "track:0:volume", label: "Track 1 Volume (dB)", min: -48, max: 6, curve: "linear" },
  { target: "track:0:pan", label: "Track 1 Pan", min: -1, max: 1, curve: "linear" },
  { target: "track:1:volume", label: "Track 2 Volume (dB)", min: -48, max: 6, curve: "linear" },
  { target: "track:1:pan", label: "Track 2 Pan", min: -1, max: 1, curve: "linear" },
  { target: "track:2:volume", label: "Track 3 Volume (dB)", min: -48, max: 6, curve: "linear" },
  { target: "track:2:pan", label: "Track 3 Pan", min: -1, max: 1, curve: "linear" },
  { target: "transport:play", label: "Transport Play", min: 0, max: 1, curve: "toggle" },
  { target: "transport:stop", label: "Transport Stop", min: 0, max: 1, curve: "toggle" },
]);

/**
 * Decode standard 3-byte MIDI Channel Voice message (CC, Note On, Note Off).
 * @param {Uint8Array | number[]} data
 */
export function parseMidiMessage(data) {
  if (!data || data.length < 2) return null;
  const status = data[0] & 0xf0;
  const channel = (data[0] & 0x0f) + 1;
  const d1 = data[1] & 0x7f;
  const d2 = data.length > 2 ? (data[2] & 0x7f) : 0;

  if (status === 0xb0) return { type: "cc", channel, cc: d1, value: d2 };
  if (status === 0x90) {
    return d2 > 0
      ? { type: "noteon", channel, note: d1, value: d2 }
      : { type: "noteoff", channel, note: d1, value: 0 };
  }
  if (status === 0x80) return { type: "noteoff", channel, note: d1, value: d2 };
  return null;
}

export class MidiCCMapper {
  constructor({ onDispatch, onLearn, onChange } = {}) {
    this._onDispatch = onDispatch || (() => {});
    this._onLearn = onLearn || (() => {});
    this._onChange = onChange || (() => {});
    this._nextId = 1;
    /** @type {Array<{ id: string, channel: number, cc: number, target: string, label: string, min: number, max: number, curve: string }>} */
    this._mappings = [];
    this._learnSpec = null;
    this.midiAccess = null;
    this.connectedInputs = [];
  }

  armLearn(spec) {
    this._learnSpec = {
      target: String(spec.target),
      label: String(spec.label || spec.target),
      min: Number(spec.min ?? 0),
      max: Number(spec.max ?? 1),
      curve: spec.curve === "toggle" ? "toggle" : "linear",
    };
    this._onChange();
  }

  cancelLearn() {
    this._learnSpec = null;
    this._onChange();
  }

  isLearning() {
    return this._learnSpec !== null;
  }

  addMapping(spec) {
    const id = spec.id || ("midi-" + (this._nextId++));
    const entry = {
      id,
      channel: Math.max(0, Math.min(16, Number(spec.channel ?? 0) | 0)),
      cc: Math.max(0, Math.min(127, Number(spec.cc ?? 0) | 0)),
      target: String(spec.target),
      label: String(spec.label || spec.target),
      min: Number(spec.min ?? 0),
      max: Number(spec.max ?? 1),
      curve: spec.curve === "toggle" ? "toggle" : "linear",
    };
    // Replace any existing binding for the exact same target
    this._mappings = this._mappings.filter((m) => m.target !== entry.target);
    this._mappings.push(entry);
    this._onChange();
    return entry;
  }

  removeMapping(id) {
    const before = this._mappings.length;
    this._mappings = this._mappings.filter((m) => m.id !== id);
    if (this._mappings.length !== before) {
      this._onChange();
      return true;
    }
    return false;
  }

  getMappings() {
    return this._mappings.map((m) => ({ ...m }));
  }

  handleMidiBytes(bytes) {
    const msg = parseMidiMessage(bytes);
    if (!msg || msg.type !== "cc") return { handled: false, learned: false };

    if (this._learnSpec) {
      const spec = this._learnSpec;
      this._learnSpec = null;
      const mapping = this.addMapping({
        channel: msg.channel,
        cc: msg.cc,
        ...spec,
      });
      this._onLearn(mapping, msg);
      return { handled: true, learned: true, mapping };
    }

    let dispatched = 0;
    const norm = msg.value / 127;
    for (const m of this._mappings) {
      if (m.cc !== msg.cc) continue;
      if (m.channel !== 0 && m.channel !== msg.channel) continue;
      if (m.curve === "toggle") {
        if (msg.value >= 64) {
          this._onDispatch(m.target, 1, msg, m);
          dispatched++;
        }
      } else {
        const val = m.min + norm * (m.max - m.min);
        this._onDispatch(m.target, val, msg, m);
        dispatched++;
      }
    }
    return { handled: dispatched > 0, learned: false, dispatched };
  }

  toJSON() {
    return { version: 1, mappings: this.getMappings() };
  }

  fromJSON(data) {
    if (!data || !Array.isArray(data.mappings)) return;
    this._mappings = [];
    for (const m of data.mappings) this.addMapping(m);
  }

  async connectWebMidi() {
    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      return { ok: false, reason: "WebMIDI not supported in this browser; virtual CC simulator active." };
    }
    try {
      this.midiAccess = await navigator.requestMIDIAccess();
      this._bindInputs();
      this.midiAccess.onstatechange = () => this._bindInputs();
      return { ok: true, inputs: this.connectedInputs };
    } catch (err) {
      return { ok: false, reason: err?.message || "WebMIDI permission denied." };
    }
  }

  _bindInputs() {
    if (!this.midiAccess) return;
    this.connectedInputs = [];
    for (const input of this.midiAccess.inputs.values()) {
      this.connectedInputs.push(input.name || input.id);
      input.onmidimessage = (ev) => this.handleMidiBytes(ev.data);
    }
    this._onChange();
  }
}
