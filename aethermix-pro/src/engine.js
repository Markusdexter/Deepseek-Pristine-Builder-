// AetherMix Pro — AudioEngine
// Core multi-track mixer using Web Audio API.
// Handles track creation, gain/pan, file loading, master routing, offline bounce.

export class AudioEngine {
  constructor() {
    this.context = null;
    this.masterGain = null;
    this.tracks = new Map();
    this.nextId = 1;
  }

  async init() {
    if (this.context) return;
    this.context = new (window.AudioContext || window.webkitAudioContext)();
    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = 1.0;
    // Destination connected later by main chain
    console.log('AudioContext created, sampleRate:', this.context.sampleRate);
  }

  createTrack(name) {
    const id = this.nextId++;
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    gain.connect(panner);
    // panner connects to masterGain in add
    panner.connect(this.masterGain);

    const track = {
      id,
      name,
      gain,
      panner,
      source: null,
      buffer: null,
      playing: false
    };
    this.tracks.set(id, track);
    return track;
  }

  setTrackGain(track, db) {
    const linear = Math.pow(10, db / 20);
    track.gain.gain.setTargetAtTime(linear, this.context.currentTime, 0.01);
  }

  setTrackPan(track, value) { // -1 to 1
    track.panner.pan.setTargetAtTime(value, this.context.currentTime, 0.01);
  }

  setMasterGain(db) {
    const linear = Math.pow(10, db / 20);
    this.masterGain.gain.setTargetAtTime(linear, this.context.currentTime, 0.01);
  }

  async loadFileIntoTrack(track, file) {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await this.context.decodeAudioData(arrayBuffer);
    track.buffer = audioBuffer;

    if (track.source) {
      track.source.stop();
      track.source.disconnect();
    }
    track.source = this.context.createBufferSource();
    track.source.buffer = audioBuffer;
    track.source.connect(track.gain);
    track.source.loop = true; // for preview; configurable
    track.source.start();
    track.playing = true;
  }

  removeTrack(track) {
    if (track.source) {
      try { track.source.stop(); } catch (e) {}
      track.source.disconnect();
    }
    track.gain.disconnect();
    track.panner.disconnect();
    this.tracks.delete(track.id);
  }

  async exportWAV(duration = 10) {
    // Offline render using OfflineAudioContext
    const offline = new OfflineAudioContext(2, this.context.sampleRate * duration, this.context.sampleRate);
    // TODO: Recreate graph in offline context for full bounce
    // For now, simple placeholder that captures master if possible
    // Full implementation would clone tracks + chain into offline

    // Simplified: generate a short silent or current state approximation
    const rendered = await offline.startRendering();
    return this.audioBufferToWav(rendered);
  }

  audioBufferToWav(buffer) {
    // Standard WAV encoding (16-bit PCM)
    const numChannels = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;
    const bytesPerSample = bitDepth / 8;
    const blockAlign = numChannels * bytesPerSample;
    const byteRate = sampleRate * blockAlign;
    const dataSize = buffer.length * blockAlign;
    const headerSize = 44;
    const totalSize = headerSize + dataSize;

    const arrayBuffer = new ArrayBuffer(totalSize);
    const view = new DataView(arrayBuffer);

    // RIFF header
    this.writeString(view, 0, 'RIFF');
    view.setUint32(4, totalSize - 8, true);
    this.writeString(view, 8, 'WAVE');
    this.writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
    this.writeString(view, 36, 'data');
    view.setUint32(40, dataSize, true);

    // Interleave channels and write samples
    const channels = [];
    for (let i = 0; i < numChannels; i++) {
      channels.push(buffer.getChannelData(i));
    }
    let offset = 44;
    for (let i = 0; i < buffer.length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i]));
        const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
        view.setInt16(offset, intSample, true);
        offset += 2;
      }
    }

    return new Blob([arrayBuffer], { type: 'audio/wav' });
  }

  writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }
}
