/**
 * Peak+RMS Combo Detector — Item 23
 * Runs both peak and RMS detectors in parallel.
 * Envelope = max(peakEnv, rmsEnv)
 * Peak dominates attack (transients), RMS dominates sustained release.
 */
import { createPeakDetector, processPeakBuffer } from './peak-detector.mjs';
import { createRMSDetector, processRMSBuffer } from './rms-detector.mjs';

export function createPeakRMSCombo(peakTau = 0.05, rmsTau = 0.1, sampleRate = 48000) {
  if (peakTau <= 0 || rmsTau <= 0) throw new Error('taus must be > 0');
  const peak = createPeakDetector(peakTau, sampleRate);
  const rms = createRMSDetector(rmsTau, sampleRate);
  return {
    process(x) {
      const p = peak.process(x);
      const r = rms.process(x);
      return Math.max(p, r);
    },
    getPeak() { return peak.getEnv(); },
    getRMS() { return rms.getEnv(); },
    getEnv() { return Math.max(peak.getEnv(), rms.getEnv()); },
    reset() { peak.reset(); rms.reset(); },
    getPeakTau() { return peakTau; },
    getRMSTau() { return rmsTau; }
  };
}

export function processPeakRMSBuffer(detector, input) {
  const n = input.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = detector.process(input[i]);
  }
  return out;
}
