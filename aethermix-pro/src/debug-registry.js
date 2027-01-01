/**
 * AetherMix Pro v3.1 (V31-2) — Debug Resource & Leak Registry
 * Tracks active AudioNodes, AudioWorkletNodes, Tracks, Inserts, and EventListeners
 * for automated memory & leak audits (tools/leak-audit.mjs).
 */

export class DebugRegistry {
  constructor() {
    this.audioNodes = new Set();
    this.worklets = new Set();
    this.tracks = new Set();
    this.inserts = new Set();
    this._listeners = new Map(); // target -> Set<{ type, fn, capture }>
    this._instrumented = false;
  }

  trackAudioNode(node) { if (node) this.audioNodes.add(node); return node; }
  untrackAudioNode(node) { if (node) this.audioNodes.delete(node); }

  trackWorklet(node) { if (node) this.worklets.add(node); return node; }
  untrackWorklet(node) { if (node) this.worklets.delete(node); }

  trackTrack(track) { if (track) this.tracks.add(track); return track; }
  untrackTrack(track) { if (track) this.tracks.delete(track); }

  trackInsert(slot) { if (slot) this.inserts.add(slot); return slot; }
  untrackInsert(slot) { if (slot) this.inserts.delete(slot); }

  trackListener(target, type, fn, capture = false) {
    if (!target || typeof fn !== "function") return;
    let set = this._listeners.get(target);
    if (!set) { set = new Set(); this._listeners.set(target, set); }
    for (const entry of set) {
      if (entry.type === type && entry.fn === fn && entry.capture === Boolean(capture)) return;
    }
    set.add({ type, fn, capture: Boolean(capture) });
  }

  untrackListener(target, type, fn, capture = false) {
    const set = this._listeners.get(target);
    if (!set) return;
    for (const entry of set) {
      if (entry.type === type && entry.fn === fn && entry.capture === Boolean(capture)) {
        set.delete(entry);
        break;
      }
    }
    if (set.size === 0) this._listeners.delete(target);
  }

  /** Prune listeners attached solely to detached DOM elements (eligible for browser GC). */
  pruneDetachedListeners() {
    for (const target of Array.from(this._listeners.keys())) {
      if (target && typeof target === "object" && "isConnected" in target && !target.isConnected && target !== globalThis.document) {
        this._listeners.delete(target);
      }
    }
  }

  get listenerCount() {
    this.pruneDetachedListeners();
    let n = 0;
    for (const set of this._listeners.values()) n += set.size;
    return n;
  }

  snapshot() {
    return {
      audioNodes: this.audioNodes.size,
      worklets: this.worklets.size,
      tracks: this.tracks.size,
      inserts: this.inserts.size,
      listeners: this.listenerCount
    };
  }

  /**
   * Instrument browser AudioContext / EventTarget prototypes so every AudioNode,
   * AudioWorkletNode, and DOM listener created during an audit session is tracked.
   */
  installInstrumentation(win = globalThis) {
    if (this._instrumented || !win) return this;
    this._instrumented = true;
    const reg = this;

    // Instrument EventTarget add/removeEventListener
    const ET = win.EventTarget?.prototype;
    if (ET && !ET.__aetherInstrumented) {
      const origAdd = ET.addEventListener;
      const origRem = ET.removeEventListener;
      ET.addEventListener = function (type, fn, opts) {
        const cap = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
        reg.trackListener(this, type, fn, cap);
        return origAdd.call(this, type, fn, opts);
      };
      ET.removeEventListener = function (type, fn, opts) {
        const cap = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
        reg.untrackListener(this, type, fn, cap);
        return origRem.call(this, type, fn, opts);
      };
      ET.__aetherInstrumented = true;
    }

    // Instrument BaseAudioContext node factories & AudioNode.disconnect
    const BAC = win.BaseAudioContext?.prototype;
    const AN = win.AudioNode?.prototype;
    if (BAC && AN && !BAC.__aetherInstrumented) {
      const factories = [
        "createGain", "createBiquadFilter", "createDynamicsCompressor", "createDelay",
        "createAnalyser", "createStereoPanner", "createWaveShaper", "createConvolver",
        "createChannelSplitter", "createChannelMerger", "createBufferSource", "createOscillator"
      ];
      for (const name of factories) {
        if (typeof BAC[name] === "function") {
          const orig = BAC[name];
          BAC[name] = function (...args) {
            const node = orig.apply(this, args);
            reg.trackAudioNode(node);
            return node;
          };
        }
      }
      const origDisc = AN.disconnect;
      AN.disconnect = function (...args) {
        reg.untrackAudioNode(this);
        reg.untrackWorklet(this);
        return origDisc.apply(this, args);
      };
      BAC.__aetherInstrumented = true;
    }

    if (typeof win.AudioWorkletNode === "function" && !win.AudioWorkletNode.__aetherInstrumented) {
      const OrigAWN = win.AudioWorkletNode;
      win.AudioWorkletNode = function (...args) {
        const node = new OrigAWN(...args);
        reg.trackWorklet(node);
        return node;
      };
      win.AudioWorkletNode.prototype = OrigAWN.prototype;
      win.AudioWorkletNode.__aetherInstrumented = true;
    }
    return this;
  }
}

export const debugRegistry = new DebugRegistry();
if (typeof globalThis !== "undefined") {
  globalThis.__aethermixDebug = debugRegistry;
}
