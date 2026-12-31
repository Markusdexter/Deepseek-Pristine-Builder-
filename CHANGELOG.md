# Changelog

## [1.5.0] - 2026-12-31 (Live Kernel Wiring + Pending Roadmap Algorithms)
### Added
- **Algo #55 Haas Widener, #56 All-Pass Phase Rotator, #57 LR4 All-Pass Compensation & #91 STFT Spectral Ducking (`src/dsp/spatial-spectral-v15.js`, `src/dsp/kernels.js`)**: Added exact RBJ `allpass` mode to `Biquad`, Haas 5–30 ms widener with mono comb-filtering notch warning, unity-magnitude RBJ all-pass phase rotator (1–4 stages), LR4 phase-compensated parallel blender (±0.1 dB flat blend), and zero-phase per-bin STFT spectral ducking. Wired `haas` & `phaserot` as live AudioWorklet track inserts. 5 unit tests (`tests/spatial-spectral-v15.test.mjs`).
- **Algo #33 ADAA2 Wavefolder & Algo #43 Stereo Chorus/Flanger (`src/dsp/modulation-wavefolder.js`)**: Exact `sin(π·x)` ADAA2 wavefolder (`F1 = -cos(πx)/π`, `F2 = -sin(πx)/π²`, ≥ 10 dB aliasing reduction + post-asymmetry DC blocker) & triangle wavefolder, plus quadrature-LFO cubic Hermite Stereo Chorus/Flanger, wired as live AudioWorklet track inserts (`wavefolder`, `chorus`). 4 unit tests (`tests/wavefolder-chorus.test.mjs`).
- **Live Wiring of v1.4 Standalone Kernels (`src/dsp/processors.js`, `src/dsp/dsp-host.js`, `src/dsp/dsp-ui.js`)**: Wired `fdnreverb` (FDN Reverb), `mbsidechain` (3-band LR4 Multiband Comp with BAND/WIDE SC & upward mode), `tptsvf` (TPT SVF + 129-tap Linear-Phase FIR with 64-sample latency reporting), `tilteq` (1 kHz Pivot Tilt EQ), and `expander` (Upward Expander / Gate) into the AudioWorklet (`aethermix-dsp`), native Web Audio fallbacks, Master DSP Rack (`tilteq` + `mbsidechain`), track insert menus, session/preset persistence, undo/redo, and offline rendering.
- **BWF (`bext`) + `iXML` WAV Export Option (`src/exporter.js`, `src/audio-engine.js`, `src/ui.js`, `index.html`)**: Added `BWF` export toggle embedding EBU Tech 3285 v2 loudness metadata (LUFS, LRA, True Peak) into exported master WAVs. Verified with 4 unit tests (`tests/v15-live-wiring.test.mjs`) and 2 new browser checks (80/80 PASS, 0 console errors).

## [1.4.0] - 2026-12-31 (Doc-Driven Roadmap Build Loop)
### Added
- **Spectral STFT/ISTFT, Dynamic Resonance Suppression, Upward Expander & BWF/iXML Delivery (`src/dsp/spectral-delivery-v14.js`)**: Double-precision Hann 75% COLA STFT/ISTFT (< −120 dBFS reconstruction error, Algo #62), STFT narrow-peak dynamic resonance suppression (Algo #97), soft-knee Upward Expander with sample-identical bypass (Algo #93), and EBU Tech 3285 v2 BWF (`bext`) + `iXML` loudness metadata chunk writer/reader (Algo #79). 4 unit tests (`tests/spectral-delivery-v14.test.mjs`).
- **1–100 Algorithms Pack (`src/dsp/algorithms-v14.js`)**: Q↔octave bandwidth (#17), TPT/ZDF State-Variable Filter (#18), Linear-Phase Kaiser-Windowed Sinc FIR (#20), Peak+RMS Combo Detector (#23), Seeded Paul Kellet Pink Noise + −90 dBFS Thermal Floor + Calibration Gate (#40/#95), and 1 kHz Pivot Tilt EQ (#96). 6 unit tests (`tests/algorithms-v14.test.mjs`).
- **Closed-Loop Mastering Assistant — CL-1 / CL-2 / CL-3 (`src/analysis/closed-loop-master.js`, `src/analysis/closed-loop-ui.js`)**: `headroom`/`oXygen` physics-driven iterative mastering engine measuring LUFS, 4× true peak, crest factor, PLR, stereo & sub-120 Hz bass correlation, 24-band Bark energies, and 5-band level-invariant spectral offsets; routes largest normalized error to 1 bounded specialist (EQ / Dynamics / Stereo / Loudness), re-renders offline from source, re-measures, and stops inside tolerance with deterministic cassette replay. Includes dark FabFilter/iZotope-style Analysis Lab tab + 6 unit tests (`tests/closed-loop-master.test.mjs`).
- **Pristine Rule 6.3 / Algo #73 & #94 — Multiband Selectable Sidechain & Upward Compression (`src/dsp/multiband-sidechain.js`)**: 3-band LR4 multiband compressor with per-band selectable `BAND` / `WIDE` / `EXT` sidechain source, optional detector HPF, continuous soft-knee gain computer, upward compression mode (Algo #94), phase-matched low-band allpass, and sample-identical bypass. Un-skipped final Pristine oracle (Rule 6.3) + 3 unit tests (`tests/multiband-sidechain.test.mjs`) — **all 35/35 Pristine Tier 0–7 rules now GREEN with 0 skipped!**
- **Pristine Rule 5.3 / Algo #47, #48 & #98 — 8-Channel Hadamard FDN Reverb (`src/dsp/fdn-reverb.js`)**: Orthogonal Walsh-Hadamard feedback matrix, power-of-two bitmask ring delays, 4-stage Schroeder allpass input diffusion, per-sample exponentially smoothed RT60 decay/damping/diffusion (zero zipper noise), ≥ 20 ms default pre-delay, stereo decorrelation, sample-identical bypass, and offline IR synthesis (`synthesizeFdnImpulseResponse`). Un-skipped Rule 5.3 oracle + 4 unit tests (`tests/fdn-reverb.test.mjs`).
- **Pristine Rule 4.3 / Algo #6 & #35 — ADAA2 Saturator & Amplitude Crossover Sweep (`src/pristine-dsp.js`)**: Exact second antiderivative `tanhF2` (Taylor + dilogarithm), ill-conditioned fallback `adaa2Tanh` / stateful `Adaa2Saturator` with unity small-signal drive compensation, and `measureSaturationCrossoverSweep` (−60 to 0 dBFS ASR report). Un-skipped Rule 4.3 oracle + 5 unit tests (`tests/adaa2-saturation.test.mjs`).
- **Master Roadmap (`docs/ROADMAP.md`)**: Ordered 143-item tracking matrix across `LOCKED IN LAW RULES.md`, 1–100 Algorithms, Golden Curves, and closed-loop mastering assistant specs.
- **Pristine Rule 1.4 — Long-Term Room Resonance Detector (`src/analysis/resonance-detector.js`)**: Welch 10–30 s averaged PSD, ±1/3-octave local median baseline, parabolic sub-bin peak frequency & −3 dB Q estimation, temporal persistence gating, and Rule 1.3 narrow-cut EQ proposals. Un-skipped Rule 1.4 oracle + 4 new unit tests (`tests/resonance-detector.test.mjs`).

## v1.3.0 — Integrated Release (2026-12-31)

### Integrated Stages
- **Automation lanes** + **Interactive & Dynamic EQ** (with AudioParam bridge so automation drives dynamic EQ live and offline, plus control-rate release fix in `EqDspCore`).
- **Pristine Spec Conformance**: 13 PASS, 18 FIXED, 4 PENDING (Rules 1.4, 4.3, 5.3, 6.3), 1 N/A.
- **Analysis Lab**: Web Worker STFT spectrogram, whole-file report, tempo/onsets, masking matrix, smart & mastering assistant, multi-reference sets.
- **Mastering DSP**: 7 AudioWorklet processors (clipper with post-decimation ceiling clamp, de-esser, transient shaper, exciter, tape/tube, 3-band mid/side with mono-maker, glue/upward compressor with SC HPF and parallel mix) on both master rack and track inserts.
- **Mixer Workflow**: track reorder/rename/color, trim/polarity/width, subgroups, VCA faders, console view.
- **Platform**: Web Worker WAV export, windowed-sinc resampler, WebM/Ogg Opus muxers, procedural + custom reverb IR library, CPU perf monitor, PWA manifest/service worker/icons.

### Verification
- 166 pass / 0 fail / 4 skip unit + Pristine tests (`node --test tests/*.test.mjs tests/pristine/*.test.mjs`).
- 77/77 headless Chrome browser checks (`tools/browser-check.mjs`), 0 console errors.

## v1.3.0 — Automation lanes

### Added
- DAW-style automation lanes for track volume, pan, mute, Aux 1/Aux 2 sends, track EQ band gains/frequencies, master volume, master EQ band gains and limiter ceiling.
- Breakpoint editing with multi-select (Shift, box select), per-segment Linear / Exponential / Hold curves, optional grid snap, hover value readout and ruler seek.
- Automation modes Off, Read, Write, Touch and Latch with recording of control moves during playback.
- Sample-accurate AudioParam scheduling with correct rescheduling on seek, stop, edits and loop boundaries.
- Automation applied identically in offline WAV / compressed / stems export.
- Automation saved in session JSON, IndexedDB sessions and autosave, and user presets (master lanes); undo/redo support; older sessions load unchanged.

### Changed
- Track routing inserts a dedicated post-fader mute gain (audibly identical to v1.2).

## v1.3.0 (interactive & dynamic EQ)

### Added
- `src/eq-dsp.js`: DOM-free EQ DSP core with RBJ cookbook coefficients for bell, shelves, cuts, notch and constant-peak band-pass; Butterworth cascades for 12/24/48 dB/oct cuts; analytic band and summed responses; a dynamic EQ gain computer with soft knee for both downward and upward ranges; and `EqDspCore`, a real-time stereo processor using transposed Direct Form II biquads with denormal flushing, per-band bypass, solo audition and dynamic bands.
- `src/worklets/dynamic-eq-processor.js`: AudioWorklet processor running `EqDspCore`, which reports dynamic offsets and detector levels to the UI. It also runs in `OfflineAudioContext`.
- `src/dynamic-eq.js`: upgrades every `ParametricEQ` (master and track inserts, live and offline) while keeping its public API. Adds `addBand`, `removeBand`, `getBandResponseDb`, dynamic readouts and a ScriptProcessorNode fallback.
- `src/eq-interactive.js` + `src/eq-interactive.css`: Pro-Q style interactive editor for the master EQ and a modal editor for each track EQ insert, with draggable nodes, wheel/Alt Q, fine control, double-click add, right-click/Delete remove, hover readout, band inspector with type, slope, bypass, solo and dynamic controls, per-band curves, summed curve, spectrum and live dynamic curves.
- `tests/eq-v13.test.mjs`: 11 unit tests for response accuracy, cut slopes, the gain computer, dynamic band behaviour, solo/bypass, legacy band normalisation and denormal safety.
- `tools/browser-check.mjs`: 11 new checks for the EQ worklet backend, node dragging, undo of a drag, wheel Q, double-click add, right-click remove, Delete plus undo, live dynamic movement, dynamic EQ in offline renders, the track EQ editor and loading legacy EQ state.

### Changed
- `src/audio-engine.js`: attaches the v1.3 EQ upgrade to master and insert EQs and waits for the EQ processors before offline renders and stem renders.
- `src/ui.js`: loads the interactive EQ after the panels, lets it draw the master curve and render the band controls, and guards the track L/M/H sliders when a track EQ has fewer than 3 bands.
- `index.html`: version badge updated to v1.3.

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
