/**
 * AetherMix Pro v1.7 Milestone 5 (V17-5) — WebMIDI Hardware Controller CC Mapping & MIDI Learn Tests.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { parseMidiMessage, MidiCCMapper } from "../src/midi-cc.js";

test("v1.7 M5 (V17-5): parseMidiMessage decodes MIDI CC and Note On/Off messages", () => {
  const cc = parseMidiMessage(new Uint8Array([0xB2, 74, 100])); // Ch 3, CC 74, val 100
  assert.deepEqual(cc, { type: "cc", channel: 3, cc: 74, value: 100 });

  const noteOn = parseMidiMessage(new Uint8Array([0x90, 60, 120])); // Ch 1, Note 60, vel 120
  assert.deepEqual(noteOn, { type: "noteon", channel: 1, note: 60, value: 120 });

  const noteOff = parseMidiMessage(new Uint8Array([0x90, 60, 0])); // vel 0 -> noteoff
  assert.deepEqual(noteOff, { type: "noteoff", channel: 1, note: 60, value: 0 });
});

test("v1.7 M5 (V17-5): MidiCCMapper MIDI Learn binds next CC and dispatches scaled values", () => {
  const received = [];
  const mapper = new MidiCCMapper({
    onDispatch: (target, val, msg) => received.push({ target, val, cc: msg.cc }),
  });

  // Arm MIDI Learn for Track 1 pan (-1..+1)
  mapper.armLearn({ target: "track:0:pan", label: "Track 1 Pan", min: -1, max: 1, curve: "linear" });
  assert.equal(mapper.isLearning(), true);

  // Incoming CC 10 on Ch 1 -> automatically learns & disarms
  const learned = mapper.handleMidiBytes(new Uint8Array([0xB0, 10, 64]));
  assert.equal(learned.learned, true);
  assert.equal(mapper.isLearning(), false);
  assert.equal(mapper.getMappings().length, 1);
  assert.equal(mapper.getMappings()[0].cc, 10);

  // Send CC 10 = 127 -> +1.0, CC 10 = 0 -> -1.0
  mapper.handleMidiBytes(new Uint8Array([0xB0, 10, 127]));
  mapper.handleMidiBytes(new Uint8Array([0xB0, 10, 0]));
  assert.equal(received.length, 2);
  assert.ok(Math.abs(received[0].val - 1.0) < 1e-6);
  assert.ok(Math.abs(received[1].val - (-1.0)) < 1e-6);
});

test("v1.7 M5 (V17-5): MidiCCMapper supports Omni channel, toggle curve, JSON round-trip & removal", () => {
  const events = [];
  const mapper = new MidiCCMapper({
    onDispatch: (target, val) => events.push({ target, val }),
  });

  const m1 = mapper.addMapping({ channel: 0, cc: 64, target: "transport:play", label: "Play", min: 0, max: 1, curve: "toggle" });
  // Omni (channel 0) responds to any MIDI channel (e.g. Ch 5 = 0xB4)
  mapper.handleMidiBytes(new Uint8Array([0xB4, 64, 127]));
  mapper.handleMidiBytes(new Uint8Array([0xB4, 64, 0])); // below 64 -> ignored for trigger toggle
  assert.equal(events.length, 1);
  assert.equal(events[0].target, "transport:play");

  // JSON round-trip
  const json = mapper.toJSON();
  const mapper2 = new MidiCCMapper({ onDispatch: (t, v) => events.push({ t, v }) });
  mapper2.fromJSON(json);
  assert.equal(mapper2.getMappings().length, 1);
  assert.equal(mapper2.removeMapping(m1.id), true);
  assert.equal(mapper2.getMappings().length, 0);
});
