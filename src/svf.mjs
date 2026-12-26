/**
 * State-Variable Filter (SVF) — Item 18
 * Topology-Preserving Transform (TPT) / Zero-Delay Feedback form.
 * Stable under per-sample modulation of fc / Q.
 * Outputs: lowpass, bandpass, highpass.
 * Based on Zavalishin / standard TPT SVF.
 */

export function createSVF(sr) {
  if (sr <= 0) throw new Error('invalid sr');
  let ic1eq = 0; // integrator states
  let ic2eq = 0;

  return function process(x, fc, Q) {
    if (fc <= 0 || Q <= 0) throw new Error('invalid fc/Q');
    // Clamp fc to safe range
    const maxFc = 0.49 * sr;
    fc = Math.min(Math.max(fc, 1), maxFc);

    const g = Math.tan(Math.PI * fc / sr);
    const k = 1 / Q;
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;

    const v3 = x - ic2eq;
    const v1 = a1 * ic1eq + a2 * v3;
    const v2 = ic2eq + a2 * ic1eq + a3 * v3;

    ic1eq = 2 * v1 - ic1eq;
    ic2eq = 2 * v2 - ic2eq;

    // outputs
    const lp = v2;
    const bp = v1;
    const hp = x - k * v1 - v2;

    return { lp, bp, hp };
  };
}

export function processSVFBuffer(svfProcess, input, fc, Q) {
  const outLP = new Float64Array(input.length);
  const outBP = new Float64Array(input.length);
  const outHP = new Float64Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const r = svfProcess(input[i], fc, Q);
    outLP[i] = r.lp;
    outBP[i] = r.bp;
    outHP[i] = r.hp;
  }
  return { lp: outLP, bp: outBP, hp: outHP };
}
