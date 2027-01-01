# AetherMix Pro v2.4 — Codebase Audit Sweep (`docs/AUDIT-v2.4.md`)

**Date**: 2027-01-01  
**Scope**: All audio metering, DSP, resampling, FLAC/WAV export, and analysis modules — checking for hidden caps, truncations, boundary bugs (empty buffers, 0/1 samples, odd lengths, extreme sample rates 8 kHz & 384 kHz, long durations), and metering math approximations (ITU-R BS.1770-4 LUFS gating & 4x oversampled true peak).

---

## Findings Fixed (with Regression Tests in `tests/v24-audit-regressions.test.mjs`)

| # | Module | Finding | Severity | Fix Applied |
|---|---|---|---|---|
| **A1** | `src/metering.js` (`computeTruePeak4x`) | Skipped inter-sample evaluation on the first 6 and last 6 samples (`i >= 6 && i < len - 6`) and completely skipped oversampling on any buffer `<= 12` samples, missing leading/trailing-edge ISPs. | High | Evaluate all `0..len-1` indices for `len >= 2` with zero-padded boundary taps; guard empty/`null` inputs cleanly. |
| **A2** | `src/metering.js`, `src/worklets/meter-processor.js`, `src/analysis/dsp-core.js` | Polyphase 4x FIR window was centered on tap index `k + 0.5` rather than fractional sample offset `x`, creating asymmetric phase responses between `p = 0.25` and `p = 0.75`. | Medium | Centered Hamming / Blackman window symmetrically on `x`; verified time-reversal invariance `< 1e-6`. |
| **A3** | `src/metering.js` (`LUFSMeter.analyzeBuffer`) | Buffers shorter than 400 ms (`0 < totalSamples < block400`) produced zero gating blocks and returned `-70 LUFS` even for full-scale audio; relative gate used strict `>` instead of BS.1770-4 inclusive `>=`; channel count hard-capped at 2 (ignoring 5.1 surround weights). | High | Added short-item fallback (`0 < totalSamples < block400`), switched relative gate to inclusive `>=` (also in `meter-processor.js`), guarded `block400/hop100 >= 1`, and added BS.1770-4 5.1 channel weighting (`L/R/C=1.0`, `LFE=0.0`, `Ls/Rs=1.41`). |
| **A4** | `src/resample.js` (`resampleChannel`, `resampleBuffer`) | `resampleChannel` returned a 1-sample `[0]` array for empty (`0`-sample) input due to `Math.max(1, ...)`; `resampleBuffer` threw `TypeError` on `0`-channel buffers. | Medium | Early-return `Float32Array(0)` for empty input; guard `channels[0]?.length || 0`. |
| **A5** | `src/exporter.js` (`encodeWavArrayBuffer`) | RIFF WAV header wrote `36 + dataSize` with `DataView.setUint32` without checking `> 0xffffffff` (~4 GB), silently corrupting headers on > 4 GB renders; 32-bit Float loop ignored `shouldCancel` and `onProgress`. | High | Throw `RangeError` before allocation when `36 + dataSize > 0xffffffff` (recommending streaming FLAC); wired cooperative cancel/progress hooks into the Float32 loop. |

---

## Verified Clean / Documented Known Limits (No Silent Truncation)

- **FLAC Codec (`src/flac-codec.js`)**: Verified exact lossless round-trip at `8 kHz` (1-sample), `384 kHz` (odd 5-sample length via RFC 9639 decaHz `srCode=14`), and 61-minute (`175,680,000` samples, 36-bit `totalSamples`) streaming renders.
- **K-Weighting Biquad (`computeKWeightingCoefficients`)**: Verified finite, stable, and accurate across `8 kHz` to `384 kHz` in IEEE-754 float64.
- **Live Worklet History Ring (`src/worklets/meter-processor.js`)**: `gatingBlocks` / `stLraBlocks` retain up to `36,000` 100 ms hops (~1 hour of live real-time playback) by design to bound AudioWorklet heap memory; offline `LUFSMeter.analyzeBuffer` has no duration cap.
- **`.fmx` Snapshot Portability Cap (`src/fmx-snapshot.js`)**: Explicit documented 15 KB (`FMX_MAX_BYTES = 15360`) portability limit with hard validation error (never silent truncation).
