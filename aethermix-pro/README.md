# AetherMix Pro

Browser-based multi-track mixing and mastering suite using the Web Audio API.

## Status (2026-12-25)
- Modular structure initialized on this GitHub under `aethermix-pro/`
- Current files (~780 lines total):
  - `index.html` — Dark professional UI shell with track list, master controls, canvases
  - `src/main.js` — App wiring, UI event handlers, track management
  - `src/engine.js` — Multi-track AudioEngine, gain/pan, file loading, offline WAV export skeleton
  - `src/effects.js` — ParametricEQ (Biquad shelves/peaks), DynamicsProcessor, TruePeakLimiter, StereoImager stub
  - `src/metering.js` — Spectrum + waveform visualization, RMS/LUFS approx, true-peak display, analysis features
- Incorporating signal priority hierarchy, RBJ EQ concepts, BS.1770-style metering, and algorithms from repo docs (universal_ai_daw blueprint + 100 Algorithms...)
- Goal: expand to 2500+ lines with full multiband, accurate K-weighted LUFS + true-peak (oversampling), reference matching, presets, AI-assisted suggestions, convolution reverb, automation

## Next
- Expand EQ to full multi-band parametric with more filters
- Implement multiband compressor with LR4 crossovers
- Add proper K-weighting filters for LUFS
- True-peak oversampling detection
- Preset system (JSON save/load)
- Better offline bounce that recreates the full graph
- Professional UI polish and more controls

All work happens in this repository. Continuous improvement in progress.
