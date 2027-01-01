/**
 * AetherMix Pro v2.2 Milestone 2 (V22-2) — Real-Time Dynamic Phase-Alignment
 * & Sub-Bass Mono Crossover Analyzer / Visualizer.
 */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function makeButterworth2(type, fc, sr) {
  const w0 = (2 * Math.PI * clamp(fc, 20, sr * 0.45)) / sr;
  const cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / Math.SQRT2;
  const a0 = 1 + alpha;
  if (type === "lp") {
    const b0 = ((1 - cos) / 2) / a0, b1 = (1 - cos) / a0, b2 = b0;
    return { b0, b1, b2, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
  }
  const b0 = ((1 + cos) / 2) / a0, b1 = -(1 + cos) / a0, b2 = b0;
  return { b0, b1, b2, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function runBiquad(x, c) {
  const y = new Float32Array(x.length);
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const out = c.b0 * v + z1;
    z1 = c.b1 * v - c.a1 * out + z2;
    z2 = c.b2 * v - c.a2 * out;
    y[i] = out;
  }
  return y;
}

function corrOf(a, b) {
  let num = 0, da = 0, db = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    num += a[i] * b[i];
    da += a[i] * a[i];
    db += b[i] * b[i];
  }
  const den = Math.sqrt(da * db);
  return den > 1e-12 ? clamp(num / den, -1, 1) : 1;
}

function estimateLagSamples(L, R, maxLag = 48) {
  const n = Math.min(L.length, R.length, 32768);
  const scores = new Float64Array(maxLag * 2 + 1);
  let bestIdx = maxLag, bestVal = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let s = 0;
    const start = Math.max(0, lag);
    const end = Math.min(n, n + lag);
    for (let i = start; i < end; i++) s += L[i - lag] * R[i];
    const idx = lag + maxLag;
    scores[idx] = s;
    if (s > bestVal) { bestVal = s; bestIdx = idx; }
  }
  let frac = 0;
  if (bestIdx > 0 && bestIdx < scores.length - 1) {
    const y0 = scores[bestIdx - 1], y1 = scores[bestIdx], y2 = scores[bestIdx + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) frac = clamp((y0 - y2) / denom, -0.5, 0.5);
  }
  return (bestIdx - maxLag) + frac;
}

/**
 * Analyze stereo phase correlation across LR4 sub/high crossover bands & estimate L/R lag.
 */
export function analyzeStereoPhaseAndSub(buffer, crossoverHz = 100) {
  const sr = buffer?.sampleRate || 48000;
  const xover = clamp(Number(crossoverHz || 100), 35, 300);
  const L = buffer?.getChannelData ? buffer.getChannelData(0) : new Float32Array(0);
  const R = (buffer?.numberOfChannels >= 2 && buffer?.getChannelData) ? buffer.getChannelData(1) : L;

  const lp = makeButterworth2("lp", xover, sr);
  const hp = makeButterworth2("hp", xover, sr);
  // LR4 = two cascaded 2nd-order Butterworth stages
  const subL = runBiquad(runBiquad(L, lp), lp);
  const subR = runBiquad(runBiquad(R, lp), lp);
  const hiL = runBiquad(runBiquad(L, hp), hp);
  const hiR = runBiquad(runBiquad(R, hp), hp);

  const subCorr = Number(corrOf(subL, subR).toFixed(3));
  const highCorr = Number(corrOf(hiL, hiR).toFixed(3));
  const fullCorr = Number(corrOf(L, R).toFixed(3));

  let midE = 0, sideE = 0;
  for (let i = 0; i < subL.length; i++) {
    const m = 0.5 * (subL[i] + subR[i]);
    const s = 0.5 * (subL[i] - subR[i]);
    midE += m * m;
    sideE += s * s;
  }
  const subSideRatioDb = Number((10 * Math.log10((sideE + 1e-12) / (midE + 1e-12))).toFixed(1));
  const lagSamples = Number(estimateLagSamples(L, R, 48).toFixed(2));
  const lagMs = Number(((lagSamples / sr) * 1000).toFixed(3));
  const subMonoSafe = subCorr >= 0.75 && subSideRatioDb <= -10;

  return {
    crossoverHz: xover,
    sampleRate: sr,
    subCorr,
    highCorr,
    fullCorr,
    subSideRatioDb,
    subMonoSafe,
    lagSamples,
    lagMs,
  };
}

export function drawPhaseSubCanvas(canvas, rep) {
  if (!canvas || !rep) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = "#060a12";
  ctx.fillRect(0, 0, w, h);

  // Left half: LR4 crossover curves (20 Hz..20 kHz log)
  const midX = Math.floor(w * 0.52);
  ctx.strokeStyle = "rgba(148,163,184,0.18)";
  ctx.beginPath(); ctx.moveTo(midX, 8); ctx.lineTo(midX, h - 8); ctx.stroke();

  const xForHz = (f) => 10 + ((Math.log10(f) - Math.log10(20)) / (Math.log10(20000) - Math.log10(20))) * (midX - 24);
  const drawCurve = (isLp, color) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    for (let px = 0; px < midX - 24; px += 2) {
      const f = 20 * Math.pow(1000, px / (midX - 24));
      const r = f / rep.crossoverHz;
      const mag = isLp ? 1 / (1 + Math.pow(r, 4)) : Math.pow(r, 4) / (1 + Math.pow(r, 4));
      const db = Math.max(-36, 20 * Math.log10(Math.max(1e-4, mag)));
      const y = 14 + ((-db) / 36) * (h - 28);
      if (px === 0) ctx.moveTo(10 + px, y);
      else ctx.lineTo(10 + px, y);
    }
    ctx.stroke();
  };
  drawCurve(true, "#38bdf8");
  drawCurve(false, "#a78bfa");
  const cx = xForHz(rep.crossoverHz);
  ctx.strokeStyle = "#fbbf24";
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(cx, 10); ctx.lineTo(cx, h - 10); ctx.stroke();
  ctx.setLineDash([]);

  // Right half: Sub / Full / High correlation meters (-1..+1)
  const bars = [
    { label: "Sub <" + rep.crossoverHz + "Hz", val: rep.subCorr },
    { label: "Full Band", val: rep.fullCorr },
    { label: "High >" + rep.crossoverHz + "Hz", val: rep.highCorr },
  ];
  const bx = midX + 12, bw = w - bx - 12;
  bars.forEach((b, idx) => {
    const y = 16 + idx * 24;
    ctx.fillStyle = "#94a3b8";
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(`${b.label}: ${b.val >= 0 ? "+" : ""}${b.val.toFixed(2)}`, bx, y);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(bx, y + 4, bw, 8);
    const center = bx + bw * 0.5;
    const fillW = (b.val * 0.5) * bw;
    ctx.fillStyle = b.val >= 0.5 ? "#34d399" : (b.val >= 0 ? "#fbbf24" : "#f43f5e");
    ctx.fillRect(fillW >= 0 ? center : center + fillW, y + 4, Math.abs(fillW), 8);
  });
}
