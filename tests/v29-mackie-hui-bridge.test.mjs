import test from "node:test";
import assert from "node:assert/strict";
import { MackieHuiBridge, MCU_NOTES } from "../src/mackie-hui-bridge.js";

test("V29-4: MackieHuiBridge decodes 14-bit Pitch Bend faders, Mute/Solo/Transport notes, and V-Pot pan", () => {
  const events = [];
  const sent = [];
  const mockOut = { send: (bytes) => sent.push(Array.from(bytes)) };

  const bridge = new MackieHuiBridge({
    outputPort: mockOut,
    onFader: (ch, norm) => events.push({ type: "fader", ch, norm }),
    onButton: (action, ch) => events.push({ type: "btn", action, ch }),
    onPanDelta: (ch, delta) => events.push({ type: "pan", ch, delta })
  });

  // 14-bit Pitch Bend ch 0 (0xE0), max value 16383 -> LSB 127, MSB 127
  bridge.handleMidiMessage(new Uint8Array([0xE0, 0x7F, 0x7F]));
  assert.equal(events[0].type, "fader");
  assert.equal(events[0].ch, 0);
  assert.ok(Math.abs(events[0].norm - 1.0) < 1e-4);

  // Mute channel 2 (note 0x10 + 2 = 0x12), velocity 127
  bridge.handleMidiMessage(new Uint8Array([0x90, MCU_NOTES.MUTE_BASE + 2, 127]));
  assert.deepEqual(events[1], { type: "btn", action: "mute", ch: 2 });

  // Transport Play (note 0x5E)
  bridge.handleMidiMessage(new Uint8Array([0x90, MCU_NOTES.PLAY, 127]));
  assert.deepEqual(events[2], { type: "btn", action: "play", ch: -1 });

  // V-Pot ch 1 clockwise +2 ticks (CC 0x11, val 0x02)
  bridge.handleMidiMessage(new Uint8Array([0xB0, 0x11, 0x02]));
  assert.equal(events[3].type, "pan");
  assert.equal(events[3].ch, 1);
  assert.ok(events[3].delta > 0);
});

test("V29-4: MackieHuiBridge sends bidirectional 14-bit motor-fader, LED, and meter-bridge feedback", () => {
  const sent = [];
  const mockOut = { send: (bytes) => sent.push(Array.from(bytes)) };
  const bridge = new MackieHuiBridge({ outputPort: mockOut });

  bridge.sendFaderFeedback(0, 0.5); // 8192 -> LSB 0, MSB 64
  assert.deepEqual(sent[0], [0xE0, 0, 64]);

  bridge.sendLedFeedback("solo", 3, true); // note 0x08 + 3 = 11, val 127
  assert.deepEqual(sent[1], [0x90, 11, 127]);

  bridge.sendMeterLevel(1, 10); // Channel pressure 0xD0, (1<<4)|10 = 0x1A
  assert.deepEqual(sent[2], [0xD0, 0x1A]);

  bridge.syncAllFromTracks([
    { volume: 0.75, muted: true, soloed: false },
    { volume: 0.50, muted: false, soloed: true }
  ]);
  assert.ok(sent.length >= 9, "Expected fader + mute + solo LED messages for both tracks");
});
