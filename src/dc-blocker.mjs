/**
 * DC Blocker — Tier 0.2
 * Pole radius R (not sample rate). Stable one-pole high-pass.
 * y[n] = x[n] - x[n-1] + R * y[n-1]
 * R typically 0.995 at 48 kHz for ~5 Hz corner.
 */
export function dcBlocker(R) {
  if (R <= 0 || R >= 1) throw new Error('DCBlocker R must be in (0,1)');
  let x1 = 0, y1 = 0;
  return function process(x) {
    const y = x - x1 + R * y1;
    x1 = x;
    y1 = y;
    return y;
  };
}

export function processBuffer(processFn, input) {
  const out = new Float64Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = processFn(input[i]);
  return out;
}
