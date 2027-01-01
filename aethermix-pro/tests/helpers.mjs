/** Shared helpers for DOM-free DSP tests. */

export function makeBuffer(channels, sampleRate) {
  const length = channels[0].length;
  return {
    numberOfChannels: channels.length,
    sampleRate,
    length,
    duration: length / sampleRate,
    getChannelData: (c) => channels[c]
  };
}

export function sine(freq, sampleRate, seconds, amp = 1, phase = 0) {
  const n = Math.round(sampleRate * seconds);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate + phase);
  return x;
}

/** Minimal in-memory Storage implementation for preset tests. */
export function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  };
}
