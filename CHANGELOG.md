# Changelog

## v1.3.0 (in progress — Pristine Spec Conformance pass)

### Added
- `docs/PRISTINE_SPEC.md`: Numbered Tier 0–7 DSP, numerical discipline, closed-loop assistant, build-order, evidence-ledger, and merge-gate specification distilled from `Markusdexter/Deepseek-Pristine-Builder-`.
- `docs/PRISTINE_AUDIT.md`: Rule-by-rule conformance audit of master against every Pristine rule (13 PASS, 12 FAIL→FIXED, 10 PENDING for parallel v1.3 branches).
- `src/pristine-dsp.js`: Pure DOM-free DSP primitives (`DCBlocker`, `OnePoleSmoother`, `kahanSum`, `adaa1Tanh`, `oversample4xSaturate`, `monoSumCheck`, `pinkNoiseKellet`, `nullTestIdentity`).
- `src/golden-curves.js`: `Modern_Electronic` and `Audiophile_Acoustic` 24-band Bark psychoacoustic targets from `golden-curves.json`, plus Zwicker-Terhardt `hzToBark`, `barkBandEnergies`, and `goldenCurveToThirdOctave`.
- `tests/pristine/*.test.mjs`: 35 red-test oracles across 5 tiered test files (25 active passing, 10 `test.skip`ped PENDING parallel v1.3 branches).
- `ledger.jsonl` & `STATE.md`: Append-only evidence ledger and checkpoint state file per the Pristine Builder Contract.

### Fixed (`// v1.3 PRISTINE`)
- `src/analysis.js` & `src/effects.js`: Clamped RBJ biquad `fc <= 0.49 * sampleRate` before computing `w0` (Rule 2.3; prevents unstable poles when `fc >= 0.5 * sr`).
- `src/effects.js`: Inserted a 12 Hz DC-blocking highpass filter before `Saturator`'s asymmetric `WaveShaperNode` (Rule 0.2).
- `src/exporter.js`: Gated 2nd-order noise-shaped dither to `sampleRate >= 44100 Hz` with automatic fallback to TPDF below 44.1 kHz (Rule 7.1).
- `src/fx-extra.js`: Raised `ConvolutionReverb` default `predelay` from 18 ms to 20 ms to preserve direct transients (Rule 5.2).
- `src/assistant.js`: Registered `modern_electronic` and `audiophile_acoustic` Golden Curve targets in `GENRE_TARGETS` while preserving all 8 existing targets.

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
