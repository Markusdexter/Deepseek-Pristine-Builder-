/**
 * De-Clicking Impulse Isolation — Item 30
 * Detect impulse: |x[n] - median(x[n ± L])| > θ · σ_local
 * Replace by median or linear interpolation.
 * Clicks are 1–20 samples. Median window length typically 5–11.
 * HARD: preserves non-click samples bit-exactly; rejects invalid params.
 */
export function median(arr) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function localStd(arr, mean) {
  if (arr.length < 2) return 0;
  let sumSq = 0;
  for (const v of arr) {
    const d = v - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (arr.length - 1));
}

export function createDeClicker({
  windowHalf = 5,          // L: half-window, full length = 2*L+1 (odd preferred)
  threshold = 3.0,         // θ multiplier on local σ
  method = 'median',       // 'median' | 'interp'
  maxClickLength = 20
} = {}) {
  if (windowHalf < 1 || windowHalf > 15) throw new Error('windowHalf must be 1–15');
  if (threshold <= 0) throw new Error('threshold must be > 0');
  if (maxClickLength < 1 || maxClickLength > 64) throw new Error('maxClickLength invalid');
  if (method !== 'median' && method !== 'interp') throw new Error('method must be median or interp');

  const winLen = 2 * windowHalf + 1;

  return {
    processBuffer(input) {
      if (!input || input.length === 0) return new Float64Array(0);
      const n = input.length;
      const out = new Float64Array(input); // copy
      const isClick = new Array(n).fill(false);

      // Detection pass using wider context median so multi-sample clicks stand out
      const detectHalf = Math.max(windowHalf, 11);
      for (let i = detectHalf; i < n - detectHalf; i++) {
        const window = [];
        for (let j = -detectHalf; j <= detectHalf; j++) {
          if (Math.abs(j) > 2) window.push(input[i + j]); // skip immediate neighbors to avoid self-contamination on short runs
        }
        if (window.length < 5) continue;
        const med = median(window);
        const sigma = localStd(window, med);
        const residual = Math.abs(input[i] - med);
        const isOutlier = (sigma <= 1e-12 && residual > 0.5) ||
                          (sigma > 1e-12 && residual > threshold * sigma);
        if (isOutlier) {
          isClick[i] = true;
        }
      }

      // Second pass optional growth omitted for robustness; wider detection handles short runs
      // isClick already populated by wider-context detector above

      // Replacement pass — grow contiguous click runs up to maxClickLength
      let i = 0;
      while (i < n) {
        if (!isClick[i]) { i++; continue; }
        let end = i;
        while (end + 1 < n && isClick[end + 1] && (end - i + 1) < maxClickLength) {
          end++;
        }
        const start = i;
        const length = end - start + 1;

        if (method === 'median') {
          // Use median of surrounding non-click samples
          const context = [];
          for (let k = Math.max(0, start - windowHalf); k < start; k++) {
            if (!isClick[k]) context.push(input[k]);
          }
          for (let k = end + 1; k < Math.min(n, end + 1 + windowHalf); k++) {
            if (!isClick[k]) context.push(input[k]);
          }
          const rep = context.length > 0 ? median(context) : 0;
          for (let k = start; k <= end; k++) out[k] = rep;
        } else {
          // Linear interpolation between flanking samples
          const left = start > 0 ? out[start - 1] : 0;
          const right = end + 1 < n ? input[end + 1] : left;
          const span = length + 1;
          for (let k = 0; k < length; k++) {
            const t = (k + 1) / span;
            out[start + k] = left + t * (right - left);
          }
        }
        i = end + 1;
      }
      return out;
    },

    // Convenience single-sample is not meaningful for median-based; use buffer
    reset() {},
    getParams() {
      return { windowHalf, threshold, method, maxClickLength, winLen };
    }
  };
}

/**
 * Static helper for one-shot processing.
 */
export function deClick(input, options) {
  return createDeClicker(options).processBuffer(input);
}
