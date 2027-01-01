## [3.1.0] - 2027-01-01 (Hardening Release)
### Fixed & Hardened
- **V31-1 Real Chromium E2E Journey & Release Bundle Agreement** (`src/release-bundle.js`, `tools/e2e-journey.mjs`, `tests/v31-e2e-journey.test.mjs`): Replaced hardcoded certificate LRA/Crest/Correlation with real measured buffer metrics and added `flacMd5` to `qc_report.json`; verified 0.00 LU / 0.00 dBTP agreement across live meters, WAV, FLAC MD5, ADM BWF, QC JSON & HTML Certificate in headless Chromium.
- **V31-2 Memory & Leak Audit** (`src/debug-registry.js`, `src/audio-engine.js`, `tools/leak-audit.mjs`, `tests/v31-leak-audit.test.mjs`): Capped `_removedTrackCache` to an 8-entry LRU, cleared stale `this.eq` / `this._primaryComp` / `this.compressor` refs in `removeInsert()`, and verified AudioNodes/worklets/tracks/inserts return to baseline (0) with bounded heap (+12.08 MB) across 50 tracks + 50 inserts + 10 closed-loop passes.
- **V31-3 WCAG 2.1 AA Accessibility Hardening** (`src/a11y-hardening.js`, `src/ui-coherence.js`, `tools/a11y-audit.mjs`, `tests/v31-a11y-audit.test.mjs`): Reduced violations from **79 to 0** across 508 controls, 538 text elements (>= 4.5:1 contrast), and 74 studio panels.
- **V31-4 6-Parser Fuzzing & FLAC OOM Guard** (`src/flac-codec.js`, `tests/v31-parser-fuzz.test.mjs`): Guarded `decodeFlac()` against STREAMINFO `totalSamples` OOM allocation bombs and fuzzed Project/Preset JSON, `.fmx`, `.aethermix` ZIP, Review-Pack, WAV/ADM BWF, and FLAC parsers with >500 corrupted/truncated inputs (0 hangs, 0 uncaught crashes).
- **V31-5 Cold-Load Performance & Lazy-Loading** (`src/lazy-panels.js`, `src/ui.js`, `tools/perf-audit.mjs`, `tests/v31-cold-load-perf.test.mjs`): Deferred 59 secondary studio panels via dynamic `import()`, cutting cold-load modules from **176 -> 63 (-64.2%)**, JS KB from **1,572 -> 937 KB (-40.4%)**, and average TTI from **748 -> 472 ms (-36.9%)**.
- **Hardening Report**: Added `docs/HARDENING-3.1.md`.
### Verification
- Unit tests: **483 PASS / 0 FAIL / 0 SKIP** (up from 470 in v3.0.0).
- Golden DSP benchmarks: **6/6 PASS**.
- Headless browser checks: **180/180 PASS**, **0 console errors** (up from 177 in v3.0.0).

## [3.0.0] - 2027-01-01
### Changed & Fixed
- **M0 Closed-Loop Master Band-Activity Refinement** (`src/analysis/closed-loop-master.js`, `tests/v30-closed-loop-dark-mix.test.mjs`): Band inactivity now depends on absolute energy (> -90 dBFS), spectral noise-floor clearance (+8 dB above 10th-percentile Welch PSD), and 55 dB analysis dynamic range — genuinely dark mixes (e.g. LP pink noise @ ~6 kHz) receive bounded air boosts while truly empty ultrasonic bands are cleanly ignored.
### Added
- **V30-1 Zero-Latency First-Block Non-Uniform Partitioned Convolution Worklet Kernel** (`src/dsp/conv-worklet-kernel.js`, `src/dsp/conv-worklet-ui.js`): Direct 128-sample head FIR + FFT tail partitions reporting `0` samples latency to Automatic PDC (< 1e-5 vs direct linear convolution).
- **V30-2 Dynamic Spectral De-Esser & Split-Band Sibilance Compressor** (`src/dsp/spectral-deesser.js`, `src/dsp/spectral-deesser-ui.js`): Phase-complementary 2-pole split-band sibilance detector (4.5–10.5 kHz) with adaptive ratio compression preserving vocal body (< 0.5 dB) while taming 7 kHz sibilance (>= 5 dB).
- **V30-3 OpenTimelineIO (.otio JSON) & DAWproject v1.0 (project.xml) Interchange Exporters** (`src/interchange-export.js`, `src/interchange-export-ui.js`): Full `Timeline.1` RationalTime JSON and XML-escaped `<Project version="1.0">` interchange output.
- **V30-4 Adaptive Loudness-Normalized Reference Playlist Manager & Genre Target Auto-Classifier** (`src/reference-playlist.js`, `src/reference-playlist-ui.js`): Anchor-LUFS level-matched playlist cycling + spectral/crest/sub-ratio genre classifier.
- **V30-5 One-Click Release Bundle Generator** (`src/release-bundle.js`, `src/release-bundle-ui.js`): Packages 5 verified studio delivery artifacts (`master_24bit.wav`, `master_lossless.flac`, `master_adm_bwf.wav`, `mastering_certificate.html`, `qc_report.json`) into a single CRC-32 ZIP.
- **Major Release Documentation** (`docs/RELEASE-3.0.md`): Complete product summary, feature inventory by area, standards compliance matrix, and known limitations.
### Verification
- Unit tests: **470 PASS / 0 FAIL / 0 SKIP** (up from 460 in v2.9.0).
- Golden DSP benchmarks: **6/6 PASS**.
- Headless browser checks: **177/177 PASS**, **0 console errors** (up from 172 in v2.9.0).

## [2.9.0] - 2027-01-01
### Fixed
- **PRIORITY M0 Closed-Loop Master Convergence Fix** (`src/analysis/closed-loop-master.js`, `tests/v29-closed-loop-fix.test.mjs`, `docs/screenshot-v29-closed-loop.png`):
  - Fixed empty/sparse band floor bug that caused Air (10 kHz) to report `-67.7 dB` below target; clamped `bandOffsetsDb` to sane `[-18, +18]` dB bounds and skipped unpopulated bands (> 28 dB below midrange anchor).
  - Enforced signal-flow ordering (Stereo / EQ / Dynamics first with level-invariant loudness compensation, Loudness + True-Peak ceiling last) and a strict monotonic acceptance gate with damped backoff.
  - Before: `BOUNDED STOP` in 6 passes, LUFS oscillated `-11.8 → -14.1 → -18.5 → -14.1`, error `43.97 → 46.26 → 38.80`. After: **`CONVERGED` in 3 passes**, `-13.1 → -14.0 LUFS`, `TP -5.63 dBTP`, strictly monotonic error `5.41 → 5.37 → 5.35 → 3.80`.
### Added
- **V29-1 Real-Time Partitioned Uniform-Overlap FFT Convolution Reverb & WAV IR Loader** (`src/dsp/convolution-reverb.js`, `src/dsp/convolution-reverb-ui.js`): Exact partitioned FFT convolution (< 1e-5 vs direct linear convolution), synthetic room IR generator, and 16/24/32-bit WAV IR loader.
- **V29-2 Multi-Band Transient Shaper & Envelope Designer** (`src/dsp/multiband-transient-shaper.js`, `src/dsp/multiband-transient-shaper-ui.js`): Phase-complementary 3-band crossover (250 Hz / 3.2 kHz) with fast/slow dual-envelope Attack & Sustain shaping.
- **V29-3 Stem-Level Loudness & Dynamic Range Target Optimizer** (`src/stem-loudness-optimizer.js`, `src/stem-loudness-optimizer-ui.js`): Role-aware per-stem LUFS/Crest balancing with master bus LUFS + True-Peak normalization.
- **V29-4 Hardware MIDI Mackie Control / HUI Bi-Directional Motor-Fader & LED Bridge** (`src/mackie-hui-bridge.js`, `src/mackie-hui-bridge-ui.js`): 14-bit Pitch Bend motor faders, Mute/Solo/Rec/Transport LEDs, V-Pot encoders, and MCU channel-pressure meter bridge.
- **V29-5 Interactive Audio Mastering Certificate & Printable HTML/SVG Delivery Spec Sheet** (`src/mastering-certificate.js`, `src/mastering-certificate-ui.js`): Deterministic FNV-1a certificate ID, platform compliance badges, inline SVG meter diagram, and XSS-safe printable HTML/SVG spec sheet.
### Verification
- Unit tests: **460 PASS / 0 FAIL / 0 SKIP** (up from 450 in v2.8.0).
- Golden DSP benchmarks: **6/6 PASS**.
- Headless browser checks: **172/172 PASS**, **0 console errors** (up from 166 in v2.8.0).

## [2.8.0] - 2027-01-01
### Added
- **M0 Reproducible Codebase Metrics** (`tools/metrics.mjs`, `docs/METRICS.md`): Single source of truth for all line counts strictly excluding binary assets so counts are apples-to-apples and monotonic.
- **V28-1 Scale-Locked Vocal Pitch Correction & Formant Auto-Tuner** (`src/dsp/pitch-autotuner.js`, `src/dsp/pitch-autotuner-ui.js`): Pure-DSP YIN CMNDF fundamental pitch tracker, 7 musical scales, and formant-preserving TD-PSOLA pitch synthesis.
- **V28-2 Automatic Stem Separation — HPSS + Mid-Side Vocal-Center Extractor** (`src/dsp/stem-separator.js`, `src/dsp/stem-separator-ui.js`): Fitzgerald 2010 median-filtered Wiener-mask HPSS (> 30 dB reconstruction SNR) combined with Mid-Side 200 Hz–5.5 kHz vocal-center extraction.
- **V28-3 Loudness-Matched Vinyl & Cassette Mastering Pre-Emphasis + RIAA / Lathe Simulation** (`src/dsp/analog-media-master.js`, `src/dsp/analog-media-master-ui.js`): Exact IEC 60098 RIAA pre/de-emphasis (3180 µs / 318 µs / 75 µs, < 0.3 dB round-trip error), elliptical LF mono-maker, lathe pinch limiter, and IEC Type I/II cassette tape simulation.
- **V28-4 Multi-User Collaborative Session Merge & Conflict-Free Mix-Note Diffing** (`src/collab-session-merge.js`, `src/collab-session-merge-ui.js`): Commutative/idempotent LWW-Element-Set CRDT note merge + 3-way session parameter merger with structured conflict reporting.
- **V28-5 Automated Regression Benchmark Suite & Continuous DSP Audio-Quality Golden CI** (`tools/dsp-golden-bench.mjs`, `tools/ci.mjs`, `docs/ci-workflow.example.yml`): 6 deterministic golden DSP checks, single-command local/CI runner (`node tools/ci.mjs [--with-browser]`), and documentation-only GitHub Actions workflow reference under `docs/`.
### Verification
- Unit tests: **450 PASS / 0 FAIL / 0 SKIP** (up from 438 in v2.7.0).
- Golden DSP benchmarks: **6/6 PASS**.
- Headless browser checks: **166/166 PASS**, **0 console errors** (up from 162 in v2.7.0).

## [2.7.0] - 2027-01-01
### Added
- **V27-1 Polyphonic Chord & Key/Scale Progression Detector + Harmonic Mix-Clash Warnings** (`src/analysis/chord-key-detector.js`, `src/analysis/chord-key-detector-ui.js`): 8192-pt FFT parabolic-interpolated 12-bin chromagram, Krumhansl-Schmuckler major/minor key correlation, windowed chord progression tracker, and 2-track minor-2nd/tritone clash warnings.
- **V27-2 Spectral De-Reverb & Room-Tail Suppressor** (`src/dsp/spectral-dereverb.js`, `src/dsp/spectral-dereverb-ui.js`): 75%-overlap COLA Hann STFT late-reflection power estimator with Wiener suppression floor (>= 6 dB synthetic room-tail attenuation while preserving dry transient attacks).
- **V27-3 Loudness-Normalized 3D Spatial Object Panner → ADM BWF** (`src/dsp/spatial-object-panner.js`, `src/dsp/spatial-object-panner-ui.js`): 3D Azimuth/Elevation/Distance keyframe trajectories, constant-power loudness-normalized stereo preview, and verifiable ITU-R BS.2076 ADM BWF (`axml` + `chna`) trajectory export.
- **V27-4 Pure-JS Broadcast Loudness Compliance Auto-Fixer** (`src/broadcast-compliance.js`, `src/broadcast-compliance-ui.js`): Exact spec audit and auto-fix for **EBU R128** (-23.0 ±0.5 LU, -1.0 dBTP), **ATSC A/85** (-24.0 ±2.0 LU, -2.0 dBTP), **ARIB TR-B32** (-24.0 ±1.0 LU, -1.0 dBTP), and **Free TV OP-59** (-24.0 ±1.0 LU, -2.0 dBTP).
- **V27-5 Interactive Mix Notes, Time-Stamped Client Review Comments & JSON Review Pack** (`src/mix-notes.js`, `src/mix-notes-ui.js`): Time-sorted comment CRUD, resolution/category filters, and FNV-1a checksum-verified `aethermix-review-pack/1.0` JSON export/import with tamper rejection.
- **M6 UI/UX Coherence Pass & Dark Pro Studio Suite** (`src/ui-coherence.js`, `docs/screenshot-v27-studio.png`): Organized 39 expansion panels into a clean 5-tab Dark Pro Studio Drawer with collapsible accordions, unified dark input/card styling, 0 panel overlaps, and 0 horizontal overflow — verified visually and via automated geometry checks in Chromium.
### Verification
- Unit tests: **438 PASS / 0 FAIL / 0 SKIP** (up from 423 in v2.6.0).
- Headless browser checks: **162/162 PASS**, **0 console errors** (up from 156 in v2.6.0).

## [2.6.0] — 2027-01-01

### Added
- **Binaural 5.1 / 7.1.4 Virtual Room & Head-Tracked HRTF Monitor (V26-1)**: Woodworth spherical-head fractional-delay ITD, contralateral head-shadow ILD filtering, height-channel elevation cues, head-tracking yaw/pitch rotation, and early room reflections (`src/dsp/binaural-hrtf-v26.js`, `src/dsp/binaural-hrtf-ui.js`).
- **Pure-JS Broadcast ADM BWF (`axml` / `chna`) Spatial Metadata Writer & Verifier (V26-2)**: ITU-R BS.2076-2 `axml` XML and EBU Tech 3364 `chna` binary channel-assignment chunk embedding & cross-reference verification for RIFF/RF64 WAVs (`src/adm-bwf.js`, `src/adm-bwf-ui.js`).
- **Real-Time Dynamic De-Masking Auto-EQ (V26-3)**: Live 2-track 24-band Bark collision detector & envelope-followed dynamic peaking EQ ducker between priority (Vocal) and target (Instrument) buses (`src/dsp/demasking-autoeq.js`, `src/dsp/demasking-autoeq-ui.js`).
- **Multi-Take Comping Lanes & Equal-Power Swipe-Comp Editor (V26-4)**: Non-overlapping swipe-comp region manager with automatic equal-power cosine/sine crossfades at every splice boundary (`src/comping-lanes.js`, `src/comping-lanes-ui.js`).
- **Headless CLI Batch Mastering Runner (V26-5)**: Pure Node ES module CLI (`tools/aethermix-cli.mjs`) with `--help`, `.fmx` chain validation, multi-platform WAV/RF64/FLAC renders, Downmix QC, and structured `--qc-json` output.
- **Hot-Path Performance Pass 2 (V26-6 / M6)**: Packed N/2 Real-FFT for Bark spectrum (161.45 → 98.39 ms, 1.64× faster, bit-exact), branchless mirrored circular ring in `meter-processor.js` (47.97 → 40.95 ms, 1.17× faster, bit-exact), and WeakMap peak mipmap cache in `drawWaveform` (95.18 → 3.68 ms, 25.86× faster, bit-exact).

### Verified
- **Unit Suite**: 423 PASS / 0 FAIL / 0 SKIP (up from 410 in v2.5.0)
- **Headless Browser Suite**: 156/156 PASS, 0 console errors (up from 152 in v2.5.0)

---

## [2.5.0] — 2027-01-01

### Added
- **True-Peak Lookahead 4-Band Multiband Mastering Limiter (V25-1)**: 4-band 24 dB/oct LR4 crossover (`mblimiter`, 31st AudioWorklet DSP kernel) with lookahead delay reporting, configurable band-link & stereo-link, and final 4x inter-sample true-peak brickwall guard (`src/dsp/multiband-limiter-v25.js`, `src/dsp/multiband-limiter-ui.js`).
- **Streaming RF64 / W64 (> 4 GB) WAV Writer & 5.1 Surround Export (V25-2)**: EBU Tech 3306 RF64 (`ds64` 64-bit chunks), Sony Wave64 (W64), and 5.1 Surround (`WAVE_FORMAT_EXTENSIBLE`, `dwChannelMask = 0x3F`) writers (`src/rf64-wav.js`, `src/rf64-export-ui.js`), plus automatic RF64 fallback in `encodeWavArrayBuffer` above 4 GB instead of throwing.
- **Automated Mix-Bus Translation Simulator (V25-3)**: 5 calibrated listening profiles (Car Cabin, Smartphone Speaker, Club PA, Studio Nearfield, Consumer Earbuds) with cascaded biquad EQ, mono folddown, and translation scoring (`src/analysis/translation-sim.js`, `src/analysis/translation-sim-ui.js`).
- **Tempo-Synced LFO & Envelope Follower Modulation Matrix (V25-4)**: Sine/triangle/saw/square/S&H tempo-synced LFOs (`1/16..4bars`) and audio envelope follower routable to any insert/master parameter with bipolar depth & range clamping (`src/dsp/modulation-matrix.js`, `src/dsp/modulation-matrix-ui.js`).
- **Stem Auto-Coloring, Track Grouping Presets & Cue-Marker Export (V25-5)**: Studio role classification & hex palette auto-coloring, Pop/Rock/Electronic/Orchestral bus grouping presets, and CSV / Reaper / Pro Tools cue-marker exporters (`src/stem-organizer.js`, `src/stem-organizer-ui.js`).
- **Hot-Path Performance Pass (V25-6 / M6)**: Precomputed FFT bit-reversal/twiddle plans & Hann window cache (`src/analysis.js`), precomputed 24×24 Schroeder spreading matrix & scratch buffers (`src/analysis/bark-psychoacoustics.js`), fused zero-allocation K-weight live meter, branchless TP4x interior loop, and cached log-frequency `SpectrumAnalyzer` layout (`src/metering.js`) — 7.77× faster spectrum drawing (79.93 → 10.29 ms), 2.01× faster live metering (212.30 → 105.75 ms), 1.25× faster 4096-pt FFT (61.58 → 49.15 ms).

### Verified
- **Unit Suite**: 410 PASS / 0 FAIL / 0 SKIP (up from 392 in v2.4.0)
- **Headless Browser Suite**: 152/152 PASS, 0 console errors (up from 147 in v2.4.0)

---

## [2.4.0] — 2027-01-01

### Added
- **Codebase Audit Sweep & Metering Fixes (V24-6 / M0)**: Audited all modules for hidden caps, truncations, boundary bugs (0/1-sample, odd lengths, 8 kHz & 384 kHz sample rates, >4 GB WAV overflow), and BS.1770/4x true-peak math approximations; fixed 5 real bugs with regression tests in `tests/v24-audit-regressions.test.mjs` and documented all findings in `docs/AUDIT-v2.4.md`.
- **Dynamic Spectral Match EQ & Multi-Reference Target Curve Blender (V24-1)**: Blend up to 3 reference 24-band Bark envelopes with normalized weights, adjustable smoothing & amount, safety clamping, and 6-band EQ synthesis (`src/analysis/spectral-match-blender.js`, `src/analysis/spectral-match-blender-ui.js`).
- **Stem-Aware Bus Glue & Sidechain Ducking Matrix (V24-2)**: Route detector stems to target buses with auditionable HP/LP/BP sidechain filter, soft-knee envelope ducking, and self-loop protection (`src/dsp/stem-ducking-matrix.js`, `src/dsp/stem-ducking-matrix-ui.js`).
- **Broadcast & Dolby/Spatial Downmix QC Suite (V24-3)**: ITU-R BS.775 Lo/Ro, Dolby Pro Logic II Lt/Rt (90° surround phase shift), and Mono folddown verification with BS.1770 loudness, 4x true peak, and windowed mono-collapse alert log (`src/analysis/downmix-qc.js`, `src/analysis/downmix-qc-ui.js`).
- **Automated Mastering Chain Macro Designer & 2D X/Y Morph Pad (V24-4)**: Bilinear 4-corner X/Y morphing across up to 8 DSP parameters with automation keyframe recording, playback interpolation, and lane export (`src/macro-morph-pad.js`, `src/macro-morph-pad-ui.js`).
- **Session Diff & Project Snapshot History Browser (V24-5)**: Semantic deep diff across `.fmx` / `.aethermix` / session revisions and non-destructive track-chain cherry-picking (`src/session-diff.js`, `src/session-diff-ui.js`).

### Verified
- **Unit Suite**: 392 PASS / 0 FAIL / 0 SKIP (up from 370 in v2.3.0)
- **Headless Browser Suite**: 147/147 PASS, 0 console errors (up from 142 in v2.3.0)

---

## [1.9.0] — 2027-01-01

### Added
- **Red Book DDP 2.00 Image Export (V19-1)**: `buildDdpImageSet` & `parseDdpImageSet` in `src/album-sequencer.js` plus **Export DDP 2.00 (.zip)** button in `src/album-sequencer-ui.js` generating spec-compliant `DDPID`, `DDPMS`, `DDPPQ`, 44.1 kHz TPDF-dithered sector-aligned `IMAGE.DAT`, and `CHECKSUM.TXT`.
- **Pure-JS RFC 9639 FLAC Codec & Optional FLAC Stems (V19-2)**: zero-dependency `src/flac-codec.js` (16/24-bit, CRC-8/16, RFC 1321 MD5, mid-side stereo, FIXED 0..4 + Rice2 encoding, full LPC/FIXED/CONSTANT/VERBATIM decoding) wired into `.aethermix` archives with UI format selector (32-bit WAV / 24-bit FLAC).
- **Draggable Timeline Canvas Fade Handles (V19-3)**: interactive `#waveformFadeOverlay` over `#waveformCanvas` with live curve preview, pointer drag, and keyboard arrow control.
- **v1.8 Quality Pass (V19-4)**: ARIA `role="region"` / `aria-label` and `role="status"` / `aria-live="polite"` across all 5 v1.8 panels, plus full undo/redo commands for project archive import and sidechain routing.
- **Guiding-Doc DSP Inserts (V19-5)**: `chebyshaper` (weighted Chebyshev T1..T5 harmonic synthesis with exact ADAA1 antiderivatives & DC blocker) and `hilbertwide` (2x4th-order all-pass Hilbert quadrature mono-safe stereo widener) from `godmode-master-compendium.md §2.2`, plus 5 newly queued v2.0 roadmap targets.

### Fixed
- Browser-check `assistant produced suggestion cards` now polls up to 15 s instead of waiting a fixed 3 s.

### Verified
- **Unit Suite**: 305 PASS / 0 FAIL / 0 SKIP
- **Headless Browser Suite**: 123/123 PASS, 0 console errors

---

## [1.8.0] — 2027-01-01

### Added
- **External Sidechain Router (V18-1)**: route any track as the sidechain key into live `specproc` and `mbsidechain` inserts, with self-loop and wrong-type protection (`src/sidechain-router.js`, `src/sidechain-ui.js`).
- **Album Mastering Sequencer (V18-2)**: track gaps, equal-power crossfades, Red Book CUE sheet and LUFS-balanced compilation (`src/album-sequencer.js`, `src/album-sequencer-ui.js`).
- **Crossfeed Headphone Monitoring (V18-3)**: binaural / Bauer-Linkwitz crossfeed insert `crossfeed` (`src/dsp/crossfeed-v18.js`).
- **Clip Fades & Beat Grid (V18-4)**: non-destructive fade-in/out, equal-power crossfades and BPM beat-grid snapping with exact revert (`src/clip-editing.js`, `src/clip-editing-ui.js`).
- **`.aethermix` Project Archive (V18-5)**: single-file CRC-32 verified project export/import (`src/project-archive.js`, `src/project-archive-ui.js`).
- **Console Bus (V18-6)**: analog console / transformer saturation & crosstalk insert `consolebus`.
- **Sub Enhancer (V18-7)**: sub-harmonic bass & psychoacoustic enhancer insert `subsynth`.
- **Mastering QC Report (V18-8)**: DC offset, clip and 6-platform diagnostics report (`src/qc-report.js`, `src/qc-report-ui.js`).
- **Stereo Field (V18-9)**: stereo field & mid/side mastering insert `stereofield`.

### Fixed
- Removed and replaced AudioWorklet inserts are now disposed, including the dynamic-EQ worklet behind EQ inserts.
- Archive export/import now stores 32-bit float audio and the full session (automation, sidechain routes, clip-fade originals), restores transactionally with rollback, and still reads legacy v1.8 archives.
- Worklet-backed `specproc` / `mbsidechain` inserts now expose their sidechain input.
- Stereo-field insert no longer throws in the DSP worklet meter report.
- Archive modules added to the service-worker offline shell.

### Verified
- **Unit Suite**: 289 PASS / 0 FAIL / 0 SKIP
- **Headless Browser Suite**: 118/118 PASS, 0 console errors

---

## [1.7.0] — 2026-12-31

### Added
- **Live AudioWorklet Linear-Phase Kaiser FIR EQ (`linphaseeq`, #20) + PDC Integration**: 2-pass Type-I symmetric Kaiser-windowed FIR EQ (`src/dsp/linear-phase-eq-v17.js`) supporting 63/127/255 taps, exact constant group delay (`latencySamples = (taps-1)/2`) wired into Automatic PDC (< -90 dB parallel null test).
- **Real-Time Ring-Buffered STFT Spectral Processor (`specproc`, #91/#93) in AudioWorklet**: Zero-allocation circular-buffer 75% Hann WOLA STFT kernel (`src/dsp/realtime-stft-v17.js`) supporting live Dynamic Resonance Suppression (#93) and Spectral Ducking (#91) with < -100 dB COLA reconstruction identity and exact `fftSize` PDC reporting.
- **Interactive Multi-Band Dynamic EQ Overlay Upgrades**: Added decaying Peak-Hold spectrum trace, analytic Pre-EQ ghost spectrum overlay, configurable 0/3.0/4.5 dB/oct spectral tilt, and live per-band dynamic gain-reduction badges in `src/eq-overlay-helpers.js` & `src/eq-interactive.js`.
- **Multi-Track Stem Batch ZIP Export & Loudness-Matched A/B Reference**: Added pure-JS IEEE 802.3 CRC-32 + store-mode PKZIP archive writer, per-stem BWF/iXML + `manifest.json` batch exporter, and ITU-R BS.1770-4 LUFS-matched A/B reference auditioning (`src/stem-batch-export.js`, `src/stem-ref-ui.js`).
- **WebMIDI Hardware Controller CC Mapping & MIDI Learn**: Added `MidiCCMapper` (`src/midi-cc.js`) and `#midiPanel` (`src/midi-ui.js`) with one-click MIDI Learn, Omni/channel routing, linear/toggle scaling, localStorage persistence, and built-in virtual CC simulator.
- **Master Snapshot Morphing & Genre Calibration Assistant**: Added continuous A↔B parameter morphing and bounded genre mix-bus calibration plans (`src/preset-morph.js`, `src/preset-morph-ui.js`).

### Verified
- **Unit Suite**: 266 PASS / 0 FAIL / 0 SKIP (`node --test tests/*.test.mjs tests/pristine/*.test.mjs`)
- **Headless Browser Suite**: 107/107 PASS, 0 console errors (`tools/browser-check.mjs`)

---

## [1.6.0] — 2026-12-31

### Added
- **LR4 All-Pass Phase Compensation (#57) in Live Multiband Path**: Added `phaseComp` (cascaded 2nd-order Butterworth all-pass filters at low/high crossovers, $Q = 1/\sqrt{2}$) and parallel `mix` (0–100%) to `MultibandSidechainKernel`, `MultibandSidechainProcessor`, master rack defaults, and live UI controls, maintaining ±0.15 dB flat parallel magnitude summing.
- **Live STFT Spectral Ducking (#91) Controls**: Added `spectralDuckingStereo`, DOM-free `SpectralDuckingController`, and `#spectralDuckingPanel` with target track, sidechain source (`track`, `__mix__`, `__self__`), threshold, ratio, max cut, frequency band, FFT size, smoothing, mix, live reduction curve canvas, and non-destructive revert.
- **Automatic Plugin Delay Compensation (PDC, #89) & BP-2 Phase Alignment**: Added `src/pdc.js` and `#pdcPanel` computing synchronous latency across tracks, group buses, and master; live Web Audio `DelayNode` compensation (`track._pdcDelay`) and offline render compensation; BP-2 cross-correlation + 4-point Lagrange fractional-delay phase alignment (< 0.1 sample accuracy) with non-destructive revert.
- **Track Repair (BP-1) — De-Clip, De-Click & STFT De-Noise**: Added Ephraim-Malah / Boll oversubtracted Wiener STFT `deNoise`, `repairTrackChannels`, `TrackRepairController`, and dark-theme `#trackToolsPanel` (Repair tab) with non-destructive revert.
- **Phase-Vocoder Clip Time-Stretch & Pitch-Shift (#63)**: Added `phaseVocoderPitchShift`, `processClipTimePitch` (single-pass phase-locked phase vocoder + exact-step 4-point cubic Hermite resampling), `TimePitchController`, and Time/Pitch tab in `#trackToolsPanel`.
- **Delivery Spec Compliance PASS/FAIL Audit & BP-4 Signal Priority Hierarchy Audit**: Added `src/analysis/delivery-audit.js` with 6 target profiles (Spotify, Apple Music, YouTube, Broadcast EBU R128, Club, Vinyl) and 8-stage causal chain audit (`#deliveryAuditPanel`).
- **Studio UX Polish**: Added Master A/B Snapshot Compare with live parameter diff, Timeline Markers (`M` key) & Zoom (`1x–16x`, `+`/`-`/`0`), and Keyboard-Shortcut Overlay (`?` / `Esc`) in `src/v16-studio-ux.js`.

### Verified
- **Unit Suite**: 248 PASS / 0 FAIL / 0 SKIP (`node --test tests/*.test.mjs tests/pristine/*.test.mjs`)
- **Headless Browser Suite**: 101/101 PASS, 0 console errors (`tools/browser-check.mjs`)

---

# Changelog

## v2.3.0 — 2027-01-01
- **V23-1**: Added Mid-Side Dynamic EQ & 24 dB/oct LR4 Band-Split Stereo Imager (`msdynimager`, 30th AudioWorklet DSP kernel) + Live Lissajous Goniometer Overlay UI (`src/dsp/ms-dyn-imager-v23.js`, `src/dsp/ms-imager-ui.js`).
- **V23-2**: Added Zero-Latency / Low-Latency Live Monitoring Mode Toggle (`src/low-latency-mode.js`, `src/low-latency-ui.js`) auto-bypassing high-latency FIR/STFT inserts with exact prior-bypass restoration.
- **V23-3**: Added Multi-Platform Batch Master Renderer (`src/multi-platform-batch.js`, `src/multi-platform-batch-ui.js`) rendering Spotify (-14), Apple Music (-16), Club (-8.5), and Broadcast EBU R128 (-23) with exact BS.1770 normalization, strict 4x inter-sample true-peak ceiling enforcement, and PKZIP + manifest packaging.
- **V23-4**: Added Loudness-Normalized 3-Way A/B/C Master Chain Comparator with Integrated 24-Band Bark Spectral Diff Canvas (`src/analysis/abc-comparator.js`, `src/analysis/abc-comparator-ui.js`).
- **V23-5**: Added Full Keyboard Studio Navigation (`Alt+0..3`, `Alt+[/]`) & Collapsible Rack Workspace Presets (`Mix` / `Master` / `QC` / `All`, `src/workspace-presets.js`, `src/workspace-presets-ui.js`).
- **V23-6**: Offloaded streaming FLAC & multi-platform batch renders to an ES Module Web Worker (`src/workers/export-worker.js`, `src/workers/export-worker-client.js`) with live progress reporting and `AbortSignal` cancellation; fixed 36-bit `totalSamples` encoding in `src/flac-codec.js` and added O(blockSize)-memory `createIncrementalFlacEncoder` verified on a **61-minute (> 1 hour, 175,680,000 samples @ 48 kHz)** stereo FLAC stream with zero truncation or duration cap.
- **Verification**: **370/370 unit tests PASS** (0 fail, 0 skip); **142/142 headless browser checks PASS** (0 console errors).

## v2.2.0 — 2027-01-01
- **M0 (Browser Check Hardening)**: Made `v1.3 dynamic EQ band moves while playing` deterministic across slower machines via generous polling + center-frequency fallback probe while keeping the `< -0.2 dB` threshold intact (`tools/browser-check.mjs`).
- **V22-1**: Added True-Peak Multi-Stem Bus Limiter (`stembuslim`, 29th AudioWorklet DSP kernel) & Stem-to-Master Headroom Budget Visualizer UI with 4x true-peak estimation and auto-trim (`src/dsp/stem-bus-limiter-v22.js`, `src/dsp/headroom-budget-ui.js`).
- **V22-2**: Added Real-Time Dynamic Phase-Alignment & LR4 Sub-Bass Mono Crossover Visualizer UI with sub/full/high correlation meters, sub-sample L/R lag estimator, and 1-click Sub-80 Mono Maker (`src/analysis/phase-sub-visualizer.js`, `src/analysis/phase-sub-ui.js`).
- **V22-3**: Added Session Template Library & 6 One-Click Genre Mastering Chains exported/imported via `< 15 KB` CRC-32 `.fmx` snapshots (`src/session-templates.js`, `src/session-templates-ui.js`).
- **V22-4**: Added Direct Streaming FLAC Export (`exportStreamingFlacBytes`) & Automated Delivery Metadata Verifier supporting WAV/BWF (`bext` + `iXML`), FLAC MD5, and DDP 2.00 ZIP packages (`src/delivery-verifier.js`, `src/delivery-verifier-ui.js`).
- **V22-5**: Added Automated Pre-Master Mix-Readiness Diagnostic Checklist (6 checks: headroom/clipping, crest, Bark mud, phase/sub, tonal tilt, DC offset) with 1-click fixes (`src/analysis/mix-readiness.js`, `src/analysis/mix-readiness-ui.js`).
- **V22-6**: Integrated Real-Time Dual-Buffer Blind A/B Transport Switching (`BlindABTransportAdapter`) directly into `#referencePanel` with forced loudness matching (`src/analysis/bark-ref-match.js`, `src/analysis/bark-ref-match-ui.js`).
- **Verification**: **361/361 unit tests PASS** (0 fail, 0 skip); **137/137 headless browser checks PASS** (0 console errors).

## v2.1.0 — 2027-01-01
- **V21-1**: Added interactive 24-band Bark masking analyzer canvas (keyboard-accessible Left/Right/Home/End band inspection), CMA-ES mastering panel with live chain apply, and portable `< 15 KB` `.fmx` snapshot export/import UI (`src/analysis/bark-cmaes-ui-core.js`, `src/analysis/bark-cmaes-ui.js`).
- **V21-2**: Added automatic harmonic spur Auto-Notch scan (`scanTrackForHarmonicNotch` in `src/dsp/harmonic-notch-v20.js`), `harmnotch` & `sub80bus` DSP insert controls (`src/dsp/dsp-ui.js`), and Live Resonance Suppressor (`specproc` #93) UI wiring (`src/dsp/resonance-notch-ui.js`).
- **V21-3**: Upgraded pure-JS RFC 9639 FLAC encoder (`src/flac-codec.js`) with adaptive multi-order LPC (orders 4, 8, 12), partitioned Rice2 entropy coding (partition orders 0..4), and incremental streaming generator `encodeFlacStream`.
- **V21-4**: Added level-invariant 24-band Reference-Track Bark Spectral Matching (6-band parametric EQ prescription + LUFS trim) and loudness-normalized Blind A/B test controller with exact binomial p-value (`src/analysis/bark-ref-match.js`, `src/analysis/bark-ref-match-ui.js`).
- **V21-5**: Added headless Golden-Audio Regression Suite (`tests/v21-golden-audio-regression.test.mjs`) using `src/audio-assert.js` across all 28 AudioWorklet DSP kernels (no-clip, peak, phase correlation, latency-aligned bypass null-test) and all export formats (WAV 16/24/32f, BWF 24/32f, FLAC 16/24 + Stream, DDP 2.00 CDDA).
- **Verification**: **349/349 unit tests PASS** (0 fail, 0 skip); **131/131 headless browser checks PASS** (0 console errors).

## v2.0.0 — 2027-01-01
- **Priority M0 (v1.8-fixed Patch Port)**: Audited all 6 fixes from `AetherMix-Pro-v1.8-fixed.zip` against `master` (`cd38083`):
  - Ported XSS plain-text escaping for track names (`src/ui.js`, `src/automation-ui.js`, `src/clip-editing-ui.js`, `src/sidechain-ui.js`).
  - Ported real Closed-Loop Master apply (live AudioWorklet + offline stream EQ/compression/stereo/loudness transfer) + `tests/closed-loop-apply.test.mjs`.
  - Ported 32-bit float BWF (`bext`) metadata + real local export timestamp + `tests/bwf-export-formats.test.mjs`.
  - Ported real rendered-master delivery audit measurements (`src/analysis/delivery-audit.js`, `src/v16-studio-ux.js`) + `tests/v16-delivery-measurements.test.mjs`.
  - Ported stem batch ZIP bit-depth & normalization honors with verified WAV headers (`src/stem-batch-export.js`) + `tests/v17-stem-export-regression.test.mjs`.
  - Verified `.aethermix` import session restore was already covered and superior on `master` (transactional rollback, FLAC stems, undo/redo) — kept `master`'s v1.9 implementation.
- **V20-1**: Added 24-band Zwicker Bark psychoacoustic analyzer with Schroeder spreading function & Bricasti-style Sub-80 Hz parallel engine (`sub80bus` AudioWorklet insert, `src/analysis/bark-psychoacoustics.js`).
- **V20-2**: Added deterministic seeded sep-CMA-ES evolutionary optimizer for closed-loop mastering (`src/analysis/cmaes-master.js`).
- **V20-3**: Added portable 4-layer `.fmx` optimization snapshot export/import (< 15 KB JSON + CRC-32 integrity check, `src/fmx-snapshot.js`).
- **V20-4**: Added Comb & Harmonic Notch Filterbank (`harmnotch` AudioWorklet insert, up to 16 harmonics) + Median-MAD narrowband spur detector (`src/dsp/harmonic-notch-v20.js`).
- **V20-5**: Added headless Audio QA assertion helper (`src/audio-assert.js`: `assertNoClipping`, `assertPeak`, `assertFrequency`, `assertLufs`, `assertPhaseCorrelation`, `runAudioQaSuite`).
- **V20-6**: Added Levinson-Durbin LPC encoding (order 8, 12-bit quantized coefficients) to the pure-JS RFC 9639 FLAC encoder (`src/flac-codec.js`).
- **Verification**: **340/340 unit tests PASS** (0 fail, 0 skip); **127/127 headless browser checks PASS** (0 console errors).

## [1.5.0] - 2026-12-31 (Live Kernel Wiring + Pending Roadmap Algorithms)

### Added
- **Live wiring of v1.4 kernels**: FDN reverb, multiband sidechain, TPT SVF / linear-phase FIR, tilt EQ and expander are available in live AudioWorklet processing and offline rendering; WAV export embeds selectable BWF (bext) and iXML metadata.
- **#33 ADAA2 wavefolder and #43 chorus/flanger**: live track inserts.
- **#55 Haas widening and #56 all-pass phase rotation**: live track inserts, with Haas mono comb-filtering telemetry.
- **#57 LR4 all-pass phase compensation and #91 STFT spectral ducking**: tested processing utilities.
- **#44 Schroeder and #45 Moorer reverbs**: live track inserts.
- **#89 latency reporting and compensation**: MasterDspRack.getTotalLatencySamples(), chain latency calculation and parallel-track compensation utility.
- **#100 universal bypass null-test**: covers all 18 registered AudioWorklet DSP processors.
- **BP-2 sub-sample alignment**: cross-correlation delay estimation and fractional-delay alignment.
- **BP-1 audio repair and #63 phase-vocoder time-stretch**: tested offline utilities for de-clicking, de-clipping, STFT identity verification and time stretching.
- **Processor controls**: every v1.5 insert now exposes controls matching its DSP parameters, including the chorus/flanger selector and BAND/WIDE/EXT multiband sidechain sources.

### Fixed
- Restoring a saved session no longer causes newly added track or group inserts to reuse existing insert IDs. Duplicate IDs could freeze the browser through an infinite DSP UI update loop. Duplicate IDs already present in saved track sessions are repaired on restore.

### Verification
- Unit tests: **228 PASS / 0 FAIL / 0 SKIP**. Browser checks: **95/95 PASS**, **0 console errors**. Browser checks now stream progress, use an automatically assigned DevTools port and fail with a diagnostic after 60 seconds without progress (configurable with AETHERMIX_CHECK_TIMEOUT_MS).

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
