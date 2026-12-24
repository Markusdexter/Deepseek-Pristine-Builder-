# Changelog

## v1.1.0 (pass 2)

### Added
- `src/history.js`: snapshot and command undo/redo with gesture coalescing, transactions, a depth limit, toolbar buttons, and Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z / Ctrl+Y shortcuts.
- `src/presets.js`: 11 factory mastering presets, user presets in localStorage, JSON import and export, and full session serialization (`captureSessionState` / `applySessionState`). Removed tracks are cached so undo can restore them.
- `src/assistant.js`: rule-based AI mastering assistant with genre targets, metric readouts and suggestion cards whose Apply buttons go through history.
- `src/reference.js`: reference track loading, overlaid 1/3-octave spectra with a difference curve, Match EQ, and level-matched A/B monitoring.
- `src/analysis.js`: DOM-free analysis utilities (FFT, 1/3-octave bands, spectral tilt, crest factor, stereo correlation, LR4 crossover response).
- `src/worklets/limiter-processor.js`: 3 ms lookahead brickwall limiter with 4x true-peak detection and gain-reduction reporting.
- `src/worklets/meter-processor.js`: live BS.1770-4 meter on the audio thread (momentary, short-term and gated integrated LUFS, plus true peak).
- `src/worklet-host.js`: worklet loading, API-compatible wrappers, and fallback to the v1.0 limiter and analyser metering.
- `src/panels.js`: integrates the new features into the UI. `syncUIFromEngine()` refreshes every control after undo, redo, preset loads and imports.
- Toolbar for undo/redo and presets, an assistant panel, a reference panel, and a DSP badge in the sidebar.
- `tests/`: 31 Node unit tests covering LUFS calibration, true peak, WAV headers, LR4 summation, analysis, the assistant, reference matching, history and presets.
- `tools/browser-check.mjs`: headless Chrome smoke test over the DevTools protocol.
- README.md, PROGRESS.md, CHANGELOG.md and an inline SVG favicon.

### Changed
- `audio-engine.js`:
  - Loads the worklets and swaps in the lookahead limiter, both live and in offline renders.
  - Taps the worklet meter.
  - `pollMeters()` prefers the worklet readings.
  - Removed tracks are kept for undo.
  - The WAV encoder is split into a DOM-free `encodeWavArrayBuffer()`.
- `ui.js`: exports the engine and UI helpers, adds transport hooks, and loads the panels after bootstrap.
- `index.html`: version badge updated to v1.1, plus the new toolbar and panels.

### Fixed
- The missing favicon caused a 404 in the console.

## v1.0.0

- Initial web suite: multi-track mixer, master chain (6-band EQ, saturator, LR4 multiband compressor, stereo imager, true-peak limiter), BS.1770-4 metering, spectrum and waveform views, demo session, and offline WAV export.
