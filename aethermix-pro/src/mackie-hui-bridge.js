/**
 * AetherMix Pro v2.9 (V29-4) — Hardware MIDI Controller Mackie Control / HUI
 * Bi-Directional Motor-Fader (14-bit Pitch Bend), V-Pot Pan, LED & Meter-Bridge Protocol.
 */

export const MCU_NOTES = Object.freeze({
  REC_BASE: 0x00,  // 0x00..0x07
  SOLO_BASE: 0x08, // 0x08..0x0F
  MUTE_BASE: 0x10, // 0x10..0x17
  STOP: 0x5D,
  PLAY: 0x5E,
  RECORD: 0x5F
});

export class MackieHuiBridge {
  constructor(opts = {}) {
    this.protocol = opts.protocol === "HUI" ? "HUI" : "MCU";
    this.inputPort = null;
    this.outputPort = opts.outputPort || null;
    this.onFader = opts.onFader || (() => {});
    this.onButton = opts.onButton || (() => {});
    this.onPanDelta = opts.onPanDelta || (() => {});
    this.messagesReceived = 0;
    this.messagesSent = 0;
    this._boundHandler = (ev) => this.handleMidiMessage(ev.data || ev);
    if (opts.inputPort) this.attachInput(opts.inputPort);
  }

  attachInput(port) {
    if (this.inputPort && this.inputPort.removeEventListener) {
      this.inputPort.removeEventListener("midimessage", this._boundHandler);
    }
    this.inputPort = port;
    if (port) {
      if (port.addEventListener) port.addEventListener("midimessage", this._boundHandler);
      else port.onmidimessage = this._boundHandler;
    }
  }

  attachOutput(port) {
    this.outputPort = port;
  }

  _send(bytes) {
    if (!this.outputPort || typeof this.outputPort.send !== "function") return false;
    this.outputPort.send(bytes);
    this.messagesSent++;
    return true;
  }

  /** Decode inbound MCU/HUI MIDI message (14-bit Pitch Bend faders, Note buttons, V-Pot CC). */
  handleMidiMessage(data) {
    if (!data || data.length < 2) return;
    this.messagesReceived++;
    const status = data[0];
    const type = status & 0xF0;
    const ch = status & 0x0F;
    const d1 = data[1] & 0x7F;
    const d2 = (data[2] ?? 0) & 0x7F;

    // 14-bit Pitch Bend motor faders (channels 0..7)
    if (type === 0xE0 && ch < 8) {
      const val14 = (d2 << 7) | d1;
      this.onFader(ch, val14 / 16383);
      return;
    }

    // Note-On button presses (velocity > 0)
    if (type === 0x90 && d2 > 0) {
      if (d1 >= MCU_NOTES.REC_BASE && d1 < MCU_NOTES.REC_BASE + 8) {
        this.onButton("rec", d1 - MCU_NOTES.REC_BASE);
      } else if (d1 >= MCU_NOTES.SOLO_BASE && d1 < MCU_NOTES.SOLO_BASE + 8) {
        this.onButton("solo", d1 - MCU_NOTES.SOLO_BASE);
      } else if (d1 >= MCU_NOTES.MUTE_BASE && d1 < MCU_NOTES.MUTE_BASE + 8) {
        this.onButton("mute", d1 - MCU_NOTES.MUTE_BASE);
      } else if (d1 === MCU_NOTES.PLAY) {
        this.onButton("play", -1);
      } else if (d1 === MCU_NOTES.STOP) {
        this.onButton("stop", -1);
      } else if (d1 === MCU_NOTES.RECORD) {
        this.onButton("record", -1);
      }
      return;
    }

    // MCU V-Pot relative rotary encoders (CC 0x10..0x17: 0x01..0x3F CW, 0x41..0x7F CCW)
    if (type === 0xB0 && d1 >= 0x10 && d1 <= 0x17) {
      const trackIdx = d1 - 0x10;
      const ccw = (d2 & 0x40) !== 0;
      const ticks = d2 & 0x3F;
      this.onPanDelta(trackIdx, (ccw ? -ticks : ticks) * 0.05);
    }
  }

  /** Send 14-bit motor-fader position feedback [0..1] to hardware channel 0..7. */
  sendFaderFeedback(ch, norm01) {
    const c = Math.max(0, Math.min(7, ch | 0));
    const v = Math.round(Math.max(0, Math.min(1, norm01)) * 16383);
    // Exact center 0.5 -> 8192 (MSB 64, LSB 0) when norm01 === 0.5
    const vExact = norm01 === 0.5 ? 8192 : v;
    return this._send([0xE0 | c, vExact & 0x7F, (vExact >> 7) & 0x7F]);
  }

  /** Send Mute/Solo/Rec/Transport LED feedback (127 = lit, 0 = off). */
  sendLedFeedback(kind, ch, on) {
    const val = on ? 127 : 0;
    let note = -1;
    if (kind === "rec") note = MCU_NOTES.REC_BASE + (ch & 7);
    else if (kind === "solo") note = MCU_NOTES.SOLO_BASE + (ch & 7);
    else if (kind === "mute") note = MCU_NOTES.MUTE_BASE + (ch & 7);
    else if (kind === "play") note = MCU_NOTES.PLAY;
    else if (kind === "stop") note = MCU_NOTES.STOP;
    else if (kind === "record") note = MCU_NOTES.RECORD;
    if (note < 0) return false;
    return this._send([0x90, note, val]);
  }

  /** Send MCU Channel Pressure LED meter-bridge level (0..12) for channel 0..7. */
  sendMeterLevel(ch, level0to12) {
    const c = Math.max(0, Math.min(7, ch | 0));
    const lvl = Math.max(0, Math.min(12, Math.round(level0to12)));
    return this._send([0xD0, (c << 4) | lvl]);
  }

  /** Sync up to 8 DAW tracks' motor faders & mute/solo LEDs to hardware. */
  syncAllFromTracks(tracks = []) {
    const count = Math.min(8, tracks.length);
    for (let i = 0; i < count; i++) {
      const t = tracks[i];
      this.sendFaderFeedback(i, Math.max(0, Math.min(1, t.volume ?? 0.75)));
      this.sendLedFeedback("mute", i, Boolean(t.muted));
      this.sendLedFeedback("solo", i, Boolean(t.soloed));
    }
    return count;
  }
}
