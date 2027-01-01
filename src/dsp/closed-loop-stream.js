/** Streaming version of the Closed-Loop Master assistant's processing chain. */
import { Biquad, clamp, dbToGain } from "./kernels.js";
import { MidSideKernel } from "./processors.js";
import { MultibandSidechainKernel } from "./multiband-sidechain.js";

const EQ_BANDS = [
  { type: "lowshelf", freq: 60, q: 0.8 },
  { type: "peaking", freq: 180, q: 1.0 },
  { type: "peaking", freq: 750, q: 0.9 },
  { type: "peaking", freq: 3000, q: 1.0 },
  { type: "highshelf", freq: 10000, q: 0.7 }
];

export function isNeutralClosedLoopChain(p) {
  if (!p) return true;
  return (p.eqGainsDb || []).every(g => Math.abs(g || 0) < 0.05)
    && !p.dynamics?.enabled
    && Math.abs((p.stereo?.width ?? 1) - 1) <= 0.01
    && (p.stereo?.monoBelowHz ?? 0) <= 20
    && Math.abs(p.loudness?.gainDb ?? 0) <= 0.01
    && !p.loudness?.limiterEnabled;
}

const TP_BANK = [1, 2, 3].map(phaseIndex => {
  const phase = phaseIndex / 4;
  const c = Array.from({ length: 12 }, (_, k) => {
    const x = k - 6 + 1 - phase;
    const sinc = Math.sin(Math.PI * x) / (Math.PI * x);
    return sinc * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / 11));
  });
  // The original kernel normalizes all four phases, including phase 0.
  const sum = c.reduce((a, b) => a + b, 0);
  return c.map(v => v / sum);
});

class StreamStage {
  constructor(sr, p) {
    this.filters = [];
    EQ_BANDS.forEach((spec, i) => {
      const g = clamp(p.eqGainsDb?.[i] || 0, -4.5, 4.5);
      if (Math.abs(g) < 0.05) return;
      const l = new Biquad(sr), r = new Biquad(sr);
      l.set(spec.type, spec.freq, spec.q, g);
      r.set(spec.type, spec.freq, spec.q, g);
      this.filters.push([l, r]);
    });
    this.mb = null;
    if (p.dynamics?.enabled) {
      const d = p.dynamics;
      const cfg = {
        thresholdDb: clamp(d.thresholdDb ?? -14, -36, 0),
        ratio: clamp(d.ratio ?? 1.5, 1, 8),
        kneeDb: clamp(d.kneeDb ?? 6, 0, 12),
        attackMs: clamp(d.attackMs ?? 12, 1, 80),
        releaseMs: clamp(d.releaseMs ?? 100, 20, 400),
        makeupDb: clamp(d.makeupDb ?? 0, -6, 12),
        sidechainSource: "BAND"
      };
      this.mb = new MultibandSidechainKernel(sr);
      this.mb.setParams({ bypass: false, bands: [cfg, cfg, cfg] });
    }
    this.ms = null;
    const width = clamp(p.stereo?.width ?? 1, 0.2, 2);
    const mono = clamp(p.stereo?.monoBelowHz ?? 0, 0, 250);
    if (Math.abs(width - 1) > 0.01 || mono > 20) {
      this.ms = new MidSideKernel(sr);
      this.ms.setParams({
        bypass: false, monoBelowHz: mono > 20 ? mono : 20,
        widthLow: mono > 20 ? 0 : width, widthMid: width, widthHigh: width
      });
      this.ms.snapBypass();
    }
    const gain = clamp(p.loudness?.gainDb ?? 0, -18, 24);
    this.gain = Math.abs(gain) > 0.01 ? dbToGain(gain) : 1;
    this.limit = Boolean(p.loudness?.limiterEnabled);
    const ceiling = clamp(p.loudness?.ceilingDb ?? -1, -6, -0.1);
    this.ceiling = dbToGain(ceiling);
    this.limitLevel = dbToGain(ceiling - 0.08);
    this.delay = Math.max(16, Math.round(0.004 * sr)) - 1;
    this.size = this.delay + 1;
    this.dl = new Float32Array(this.size);
    this.dr = new Float32Array(this.size);
    this.pos = 0;
    this.time = 0;
    this.gainEnv = 1;
    this.release = Math.exp(-1 / (0.060 * sr));
    this.qPeak = new Float32Array(this.size + 1);
    this.qTime = new Float64Array(this.size + 1);
    this.head = 0;
    this.tail = 0;
    this.histL = new Float32Array(12);
    this.histR = new Float32Array(12);
    this.histPos = 0;
  }

  peak(l, r) {
    this.histL[this.histPos] = l;
    this.histR[this.histPos] = r;
    this.histPos = (this.histPos + 1) % 12;
    let peak = Math.max(Math.abs(l), Math.abs(r));
    for (let p = 0; p < TP_BANK.length; p++) {
      const c = TP_BANK[p];
      let a = 0, b = 0;
      for (let k = 0; k < 12; k++) {
        const idx = (this.histPos + k) % 12;
        a += this.histL[idx] * c[k];
        b += this.histR[idx] * c[k];
      }
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
    }
    return peak;
  }

  process(ch, n) {
    const L = ch[0], R = ch[1];
    for (let f = 0; f < this.filters.length; f++) {
      const fl = this.filters[f][0], fr = this.filters[f][1];
      for (let i = 0; i < n; i++) {
        L[i] = fl.process(L[i]);
        R[i] = fr.process(R[i]);
      }
    }
    for (let off = 0; off < n; off += 128) {
      const len = Math.min(128, n - off);
      const pair = off === 0 && n <= 128 ? ch : [L.subarray(off, off + len), R.subarray(off, off + len)];
      if (this.mb) this.mb.process(pair, len);
      if (this.ms) this.ms.process(pair, len);
    }
    for (let i = 0; i < n; i++) {
      let l = L[i] * this.gain, r = R[i] * this.gain;
      if (this.limit) {
        const cap = this.qPeak.length;
        const pk = this.peak(l, r);
        while (this.head !== this.tail) {
          const prev = (this.tail - 1 + cap) % cap;
          if (this.qPeak[prev] > pk) break;
          this.tail = prev;
        }
        this.qPeak[this.tail] = pk;
        this.qTime[this.tail] = this.time;
        this.tail = (this.tail + 1) % cap;
        while (this.head !== this.tail && this.qTime[this.head] < this.time - this.delay) {
          this.head = (this.head + 1) % cap;
        }
        const windowPeak = this.qPeak[this.head];
        const needed = windowPeak > this.limitLevel ? this.limitLevel / windowPeak : 1;
        if (needed < this.gainEnv) this.gainEnv = needed;
        else this.gainEnv = this.release * this.gainEnv + (1 - this.release) * needed;

        let outL = l, outR = r;
        if (this.delay > 0) {
          outL = this.dl[this.pos];
          outR = this.dr[this.pos];
          this.dl[this.pos] = l;
          this.dr[this.pos] = r;
          this.pos = (this.pos + 1) % this.delay;
        }
        l = clamp(outL * this.gainEnv, -this.ceiling, this.ceiling);
        r = clamp(outR * this.gainEnv, -this.ceiling, this.ceiling);
        this.time++;
      }
      L[i] = l;
      R[i] = r;
    }
  }
}

export class ClosedLoopStream {
  constructor(sr, stages = []) {
    this.sr = sr;
    this.setStages(stages);
  }
  setStages(stages) {
    const json = JSON.stringify(stages || []);
    // Preserve processor state for an unchanged prefix when another correction is added.
    const next = stages || [];
    let keep = 0;
    if (this.saved) {
      while (keep < this.saved.length && keep < next.length &&
             JSON.stringify(this.saved[keep]) === JSON.stringify(next[keep])) keep++;
    }
    this.stages = (this.stages || []).slice(0, keep);
    for (let i = keep; i < next.length; i++) this.stages.push(new StreamStage(this.sr, next[i]));
    this.saved = JSON.parse(json);
  }
  process(ch, n) {
    for (let i = 0; i < this.stages.length; i++) this.stages[i].process(ch, n);
  }
}
