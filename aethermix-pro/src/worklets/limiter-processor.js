/**
 * AetherMix Pro — Lookahead Brickwall Limiter AudioWorkletProcessor
 *
 * True-peak-aware lookahead limiter:
 *   1. Input drive (dB) is applied.
 *   2. A 4x polyphase windowed-sinc interpolator estimates intersample peaks (BS.1770 style).
 *   3. The required gain is ceiling / peak, smoothed by a forward sliding-minimum over the
 *      lookahead window followed by a one-pole release, which guarantees the gain is fully
 *      reduced BEFORE a peak reaches the output (no overshoot on transients).
 *   4. Audio is delayed by the lookahead and multiplied by the smoothed gain, then hard
 *      clamped to the ceiling as a final safety net.
 *
 * Parameters (AudioParams, k-rate): driveDb, ceilingDb, releaseMs, bypass.
 * Messages to main thread: { type: "gr", grDb } roughly every 50 ms.
 * Message from main thread: { type: "reset" }.
 *
 * Self-contained: AudioWorklet global scope has no DOM and module imports are avoided for
 * maximum browser compatibility.
 */

const TP_PHASES = 4;
const TP_TAPS = 12;

/** Build 4x polyphase interpolation bank (phase 0 is identity). */
function buildPolyphase() {
  const bank = [];
  for (let p = 0; p < TP_PHASES; p++) {
    const phase = p / TP_PHASES;
    const c = new Float32Array(TP_TAPS);
    let sum = 0;
    for (let k = 0; k < TP_TAPS; k++) {
      const x = k - TP_TAPS / 2 + 1 - phase;
      const sinc = Math.abs(x) < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * (k + 0.5)) / TP_TAPS);
      c[k] = sinc * win;
      sum += c[k];
    }
    for (let k = 0; k < TP_TAPS; k++) c[k] /= sum;
    bank.push(c);
  }
  return bank;
}

class LookaheadLimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "driveDb", defaultValue: 0, minValue: -24, maxValue: 24, automationRate: "k-rate" },
      { name: "ceilingDb", defaultValue: -1, minValue: -24, maxValue: 0, automationRate: "k-rate" },
      { name: "releaseMs", defaultValue: 80, minValue: 5, maxValue: 2000, automationRate: "k-rate" },
      { name: "bypass", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" }
    ];
  }

  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.lookaheadMs = opts.lookaheadMs || 3.0;
    this.L = Math.max(16, Math.round((this.lookaheadMs / 1000) * sampleRate));
    this.maxCh = 2;

    // Ring buffers sized to lookahead + history needed by the interpolator
    this.size = this.L + TP_TAPS + 4;
    this.delay = [new Float32Array(this.size), new Float32Array(this.size)];
    this.tpHist = [new Float32Array(TP_TAPS), new Float32Array(TP_TAPS)];
    this.writePos = 0;

    // Sliding minimum via monotonic wedge (deque) over required gains
    this.reqBuf = new Float32Array(this.L + 1);
    this.dequeIdx = new Int32Array(this.L + 2);
    this.dequeHead = 0;
    this.dequeTail = 0;
    this.gainHistPos = 0;
    this.sampleCounter = 0;

    this.envGain = 1;
    this.poly = buildPolyphase();
    this.minGainInWindow = 1;
    this.reportCounter = 0;
    this.reportInterval = Math.round(sampleRate * 0.05);

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === "reset") this._reset();
    };
  }

  _reset() {
    for (const d of this.delay) d.fill(0);
    for (const h of this.tpHist) h.fill(0);
    this.envGain = 1;
    this.dequeHead = 0;
    this.dequeTail = 0;
  }

  /**
   * Estimate the true peak of the sample that just entered, using the interpolation
   * history for each channel.
   */
  _truePeakEstimate(ch, x) {
    const h = this.tpHist[ch];
    h.copyWithin(0, 1);
    h[TP_TAPS - 1] = x;
    let peak = Math.abs(x);
    for (let p = 1; p < TP_PHASES; p++) {
      const c = this.poly[p];
      let acc = 0;
      for (let k = 0; k < TP_TAPS; k++) acc += h[k] * c[k];
      const a = Math.abs(acc);
      if (a > peak) peak = a;
    }
    return peak;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0].length;
    const channels = Math.min(this.maxCh, output.length);

    const drive = Math.pow(10, parameters.driveDb[0] / 20);
    const ceiling = Math.pow(10, parameters.ceilingDb[0] / 20);
    const releaseMs = parameters.releaseMs[0];
    const bypass = parameters.bypass[0] >= 0.5;
    // Release coefficient: time to recover ~63% toward unity
    const relCoef = Math.exp(-1 / ((releaseMs / 1000) * sampleRate));

    const hasInput = input && input.length > 0;

    for (let i = 0; i < frames; i++) {
      // 1. Read & drive input
      let peak = 0;
      for (let ch = 0; ch < channels; ch++) {
        const src = hasInput ? (input[ch] || input[0]) : null;
        const x = src ? src[i] * drive : 0;
        this.delay[ch][this.writePos] = x;
        const tp = this._truePeakEstimate(ch, x);
        if (tp > peak) peak = tp;
      }

      // 2. Required gain for this sample
      const req = peak > ceiling ? ceiling / peak : 1;

      // 3. Sliding minimum over the last (L+1) required gains (monotonic deque)
      const ringLen = this.L + 1;
      const pos = this.sampleCounter % ringLen;
      this.reqBuf[pos] = req;
      // pop back while larger than req
      while (this.dequeTail > this.dequeHead) {
        const backIdx = this.dequeIdx[(this.dequeTail - 1) % this.dequeIdx.length];
        if (this.reqBuf[backIdx % ringLen] >= req) this.dequeTail--;
        else break;
      }
      this.dequeIdx[this.dequeTail % this.dequeIdx.length] = this.sampleCounter;
      this.dequeTail++;
      // pop front if outside window
      while (this.dequeIdx[this.dequeHead % this.dequeIdx.length] <= this.sampleCounter - ringLen) this.dequeHead++;
      const slidingMin = this.reqBuf[this.dequeIdx[this.dequeHead % this.dequeIdx.length] % ringLen];

      // 4. Release smoothing: instantly follow downward, slowly recover upward
      if (slidingMin < this.envGain) this.envGain = slidingMin;
      else this.envGain = slidingMin + (this.envGain - slidingMin) * relCoef;

      // 5. Output delayed audio
      let readPos = this.writePos - this.L;
      if (readPos < 0) readPos += this.size;
      for (let ch = 0; ch < output.length; ch++) {
        const dch = Math.min(ch, channels - 1);
        let y;
        if (bypass) {
          // Still delayed so bypass toggling doesn't change latency alignment
          y = this.delay[dch][readPos] / drive;
        } else {
          y = this.delay[dch][readPos] * this.envGain;
          if (y > ceiling) y = ceiling;
          else if (y < -ceiling) y = -ceiling;
        }
        output[ch][i] = y;
      }

      if (this.envGain < this.minGainInWindow) this.minGainInWindow = this.envGain;

      this.writePos = (this.writePos + 1) % this.size;
      this.sampleCounter++;
      this.reportCounter++;
      if (this.reportCounter >= this.reportInterval) {
        this.reportCounter = 0;
        const grDb = this.minGainInWindow < 1 ? 20 * Math.log10(Math.max(1e-6, this.minGainInWindow)) : 0;
        this.port.postMessage({ type: "gr", grDb: bypass ? 0 : grDb });
        this.minGainInWindow = 1;
      }
    }
    return true;
  }
}

registerProcessor("aethermix-lookahead-limiter", LookaheadLimiterProcessor);
