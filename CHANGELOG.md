# Changelog

## v1.3.0 (analysis stream, branch v13-analysis)

### Added
- `src/analysis/dsp-core.js`: buffer helpers, STFT, spectral centroid/spread/rolloff/flatness, Bark & ERB critical bands, RMS/crest, DC offset, clipping runs, 4x true-peak scan with inter-sample-over detection.
- `src/analysis/rhythm.js`: log-compressed spectral-flux onset detection, adaptive peak picking, autocorrelation tempo estimation with octave resolution.
- `src/analysis/offline-analysis.js`: whole-file analysis (loudness history, PLR/PSR, spectral descriptors, stereo width per band, low-end mono check, faults, tempo).
- `src/analysis/spectrogram.js`: log-frequency STFT spectrogram, colour maps, canvas view with hover readout and live scrolling mode.
- `src/analysis/masking.js`: critical-band masking between track pairs and against the rest of the mix, conflict ranges and suggested cuts.
- `src/analysis/smart-assistant.js`: platform targets, gain staging, ranked explained suggestions, Mastering Assistant chain proposal.
- `src/analysis/apply-actions.js`: applies master and track actions (fader, track EQ, track compressor, full master chain).
- `src/analysis/reference-plus.js`: loudness-matched multi-reference averaging, difference report, IndexedDB reference store.
- `src/analysis/analysis-worker.js` + `worker-client.js`: Web Worker execution with main-thread fallback.
- `src/analysis/analysis-panel.js` + `analysis.css`: Analysis Lab UI.
- `tests/v13-analysis.test.mjs`: 27 new unit tests (69 total).
- `tools/browser-check.mjs`: 12 new checks (42 total) and `docs/screenshot-analysis.png`.

### Changed
- `src/panels.js`: loads the Analysis Lab after the existing panels (+7 lines, marked `// v1.3 ANALYSIS`).
- References are now kept with saved sessions and the autosave (previously a v1.2 limitation).

## v1.2.0 (pass 3)

### Added
- `src/storage.js`: IndexedDB session persistence storing mixer/master state, track PCM audio, and snapshot undo/redo history, with named sessions (save/open/delete) and debounced autosave with automatic restore on load.
- `src/fx-extra.js`: `StereoDelay` (tempo-synced or free time, feedback, lowpass filter, ping-pong), `ConvolutionReverb` (deterministic generated stereo IR with size, decay, predelay, damping), and `AuxReturnBus`.
- `src/exporter.js`: Loudness normalization gain math, 4x oversampled True Peak ceiling verification & trim, 32-bit IEEE Float WAV, 2nd-order high-pass noise-shaped dither (alongside TPDF and None), and `MediaRecorder` compressed audio export (WebM/Opus, OGG/Opus) with feature detection.
- `src/metering.js`: EBU Tech 3342 Loudness Range (`computeLRA` & `lraLU`), `LoudnessHistoryGraph` (momentary & short-term LUFS vs target line), and `StereoVectorscope` (goniometer + Pearson correlation meter).
- `src/worklets/meter-processor.js`: Live audio-thread EBU Tech 3342 LRA calculation.
- Reorderable per-track insert chains (drag-and-drop and up/down buttons; add/remove/bypass EQ, Compressor, Saturator, Delay, Reverb) and shared Send/Return Aux buses (Reverb & Delay) wired into both live playback and `OfflineAudioContext` renders.
- Stems export (`engine.renderStemOffline` / `engine.exportStems`) producing one WAV per track.
- `tests/v12-features.test.mjs`: 11 new unit tests (42 total) covering LRA, storage serialization, noise-shaped dither, 32-bit float WAV, loudness normalization, and delay sync math.
- `tools/browser-check.mjs`: Extended from 21 to 30 headless-Chrome checks covering LRA, loudness graph, vectorscope, Reference B-mode metering, track inserts, 32-bit/noise-shaped/normalized/stems export, and IndexedDB autosave + history restore across page reload.

### Changed
- `src/audio-engine.js` & `src/reference.js`: Introduced `monitorBus` / `mixMonitorGain` ahead of analysers and worklet meter so Reference B-mode routes the spectrum, LUFS/LRA meters, loudness graph, and vectorscope to the reference signal.
- `src/presets.js`: Extended session state serialization to include per-track inserts, aux sends, and shared aux buses (backward-compatible with v1.1 sessions).
- `index.html`, `src/ui.js`, `src/panels.js`, `src/styles.css`: Added Sessions/Export toolbar, Send/Return Aux Buses panel, per-track insert racks & sends, LRA readout, loudness history graph, stereo vectorscope/correlation panel, and version badge v1.2.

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
