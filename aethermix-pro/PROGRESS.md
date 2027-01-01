# AetherMix Pro — v1.9 Build Progress (2027-01-01)

## v3.1.0 (2027-01-01) — Hardening Release (E2E Chromium Journey, Leak Audit, WCAG AA A11y, 6-Parser Fuzzing & Lazy-Load Perf)
- Completed **V31-1..V31-5** and published **`docs/HARDENING-3.1.md`** (proposed v3.2 next queue: V32-1..V32-5).
- **483/483 unit tests PASS** (up from 470 in v3.0.0); **6/6 Golden DSP benchmarks PASS**; **180/180 browser checks PASS, 0 console errors** (up from 177 in v3.0.0).

## v3.0.0 (2027-01-01) — Major Release: Zero-Latency Convolution, Spectral De-Esser, OTIO/DAWproject, Reference Playlist & One-Click Release Bundle
- Refined Closed-Loop Master band-activity detection (absolute noise-floor + dynamic range) and completed **V30-1..V30-5** + **`docs/RELEASE-3.0.md`**.
- **470/470 unit tests PASS** (up from 460 in v2.9.0); **6/6 Golden DSP benchmarks PASS**; **177/177 browser checks PASS, 0 console errors** (up from 172 in v2.9.0).

## v2.9.0 (2027-01-01) — Closed-Loop Convergence Fix, Partitioned Convolution, Transient Shaper, Stem Optimizer, Mackie/HUI MIDI & Mastering Certificate
- Fixed **PRIORITY M0** Closed-Loop Master convergence (`CONVERGED` in 3 passes, `-14.0 LUFS`, monotonic error `5.41 → 3.80`, verified in `docs/screenshot-v29-closed-loop.png`) and completed **V29-1..V29-5**.
- **460/460 unit tests PASS** (up from 450 in v2.8.0); **6/6 Golden DSP benchmarks PASS**; **172/172 browser checks PASS, 0 console errors** (up from 166 in v2.8.0).

## v2.8.0 (2027-01-01) — Pitch Auto-Tuner, HPSS Stem Separation, RIAA/Tape, CRDT Collab Merge & Golden DSP CI
- Completed **V28-1..V28-5** + **M0 Reproducible Metrics** (`tools/metrics.mjs`, `docs/METRICS.md`).
- **450/450 unit tests PASS** (up from 438 in v2.7.0); **6/6 Golden DSP benchmarks PASS**; **166/166 browser checks PASS, 0 console errors** (up from 162 in v2.7.0).

## v2.7.0 (2027-01-01) — Musical Intelligence, Spatial Objects, Broadcast Auto-Fix & UI/UX Coherence
- Completed **V27-1..V27-5** + **M6 UI/UX Coherence Pass** (39 panels organized into Dark Pro 5-tab Studio Suite with 0 overlaps & verified screenshot `docs/screenshot-v27-studio.png`).
- **438/438 unit tests PASS** (up from 423 in v2.6.0); **162/162 browser checks PASS, 0 console errors** (up from 156 in v2.6.0).
- Line counts: **27,799** core / **47,626** full app / **60,599** all code+tests+tools / **62,404** tracked text lines.

## v2.6.0 — 2027-01-01 (v26 -> master)
- **M1 (V26-1)**: Binaural 5.1 / 7.1.4 Virtual Room & Head-Tracked HRTF Monitor Renderer + UI.
- **M2 (V26-2)**: Pure-JS Broadcast ADM BWF (`axml` / `chna`) Spatial Metadata Writer & Verifier + UI.
- **M3 (V26-3)**: Real-Time Dynamic De-Masking Auto-EQ (2-track 24-band Bark collision ducking) + UI.
- **M4 (V26-4)**: Multi-Take Comping Lanes & Equal-Power Crossfaded Swipe-Comp Editor + UI.
- **M5 (V26-5)**: Headless CLI Batch Mastering Runner (`tools/aethermix-cli.mjs`, `.fmx`, multi-platform, QC JSON).
- **M6 (Perf Pass 2)**: Real-FFT Bark (1.64×), mirrored-ring worklet TP (1.17×), WeakMap waveform cache (25.86×) — all bit-exact.
- **Checks**: **423/423 unit tests PASS**, **156/156 browser checks PASS**, **0 console errors**.

## v2.5.0 — 2027-01-01 (v25 -> master)
- **M1 (V25-1)**: True-Peak Lookahead 4-Band Multiband Limiter (`mblimiter`, 31st kernel) + UI.
- **M2 (V25-2)**: Streaming RF64 / W64 (> 4 GB) WAV writers, automatic RF64 fallback in `src/exporter.js`, & 5.1 Surround export.
- **M3 (V25-3)**: Automated Mix-Bus Translation Simulator (Car, Phone, Club PA, Nearfield, Earbuds).
- **M4 (V25-4)**: Tempo-Synced LFO & Envelope Follower Modulation Matrix.
- **M5 (V25-5)**: Stem Auto-Coloring, Track Grouping Presets & Cue-Marker Export (CSV / Reaper / Pro Tools).
- **M6 (Perf Pass)**: Cached FFT/Hann/Schroeder/Spectrum LUTs, fused K-weight live meter, branchless TP4x interior (Spectrum draw 7.77× faster, Live meter 2.01× faster).
- **Checks**: **410/410 unit tests PASS**, **152/152 browser checks PASS**, **0 console errors**.

## v2.4.0 — 2027-01-01 (v24 -> master)
- **M0 (Audit Sweep)**: Fixed 5 real boundary/metering bugs (`computeTruePeak4x` edges & symmetry, `LUFSMeter` short-item / inclusive relative gate / 5.1 channel weighting, `resampleChannel` 0-len, `encodeWavArrayBuffer` 4 GB RIFF guard + Float32 cancel) + `docs/AUDIT-v2.4.md`.
- **M1 (V24-1)**: Dynamic Spectral Match EQ & Multi-Reference Target Curve Blender (3-ref Bark blending + 6-band EQ).
- **M2 (V24-2)**: Stem-Aware Bus Glue & Sidechain Ducking Matrix with auditionable HP/LP/BP sidechain filter.
- **M3 (V24-3)**: Broadcast & Dolby/Spatial Downmix QC Suite (Lo/Ro, Lt/Rt, Mono-Collapse alert log).
- **M4 (V24-4)**: Automated Mastering Chain Macro Designer & 2D X/Y Morph Pad with automation recording.
- **M5 (V24-5)**: Session Diff & Project Snapshot History Browser with non-destructive track-chain cherry-picking.
- **Checks**: **392/392 unit tests PASS**, **147/147 browser checks PASS**, **0 console errors**.

## v2.3.0 — 2027-01-01 (v23 -> master)
- **M1 (V23-1)**: M/S Dynamic EQ & LR4 Band-Split Stereo Imager (`msdynimager`, 30th kernel) + Goniometer UI.
- **M2 (V23-2)**: Zero-Latency / Low-Latency Live Monitoring Mode with exact state restoration.
- **M3 (V23-3)**: Multi-Platform Batch Master Renderer (Spotify/Apple/Club/EBU) with BS.1770 + 4x TP ceilings.
- **M4 (V23-4)**: Loudness-Normalized 3-Way A/B/C Master Comparator & 24-Band Bark Spectral Diff UI.
- **M5 (V23-5)**: Keyboard Studio Navigation (`Alt+0..3`, `Alt+[/]`) & Collapsible Mix/Master/QC Workspace Presets.
- **M6 (V23-6)**: ES Module Web Worker export offload (progress + cancellation) + 36-bit > 1 hour (61-min) FLAC stream verification.
- **Checks**: **370/370 unit tests PASS**, **142/142 browser checks PASS**, **0 console errors**.

## v2.2.0 — 2027-01-01 (v22 -> master)
- **M0**: Hardened live dynamic EQ browser check against timing flakes without weakening threshold.
- **M1 (V22-1)**: True-Peak Stem Bus Limiter (`stembuslim`, 29th kernel) + Headroom Budget Visualizer UI.
- **M2 (V22-2)**: Phase-Alignment & LR4 Sub-Bass Mono Crossover Visualizer UI.
- **M3 (V22-3)**: Session Template Library & 6 Genre Mastering Chains via `.fmx`.
- **M4 (V22-4)**: Direct Streaming FLAC Download UI & Automated Delivery Metadata Verifier (BWF/iXML/FLAC/DDP).
- **M5 (V22-5)**: Pre-Master Mix-Readiness Checklist (6 diagnostics + 1-click fixes).
- **M6 (V22-6)**: Real-Time Dual-Buffer Blind A/B Transport Switching in Reference Panel.
- **Checks**: **361/361 unit tests PASS**, **137/137 browser checks PASS**, **0 console errors**.

## v2.1.0 — 2027-01-01 (v21 -> master)
- **M1 (V21-1)**: Interactive 24-band Bark masking analyzer (keyboard nav), CMA-ES mastering panel & `.fmx` snapshot UI.
- **M2 (V21-2)**: Auto-Notch harmonic spur scan for `harmnotch` + live `specproc` resonance suppressor UI wiring.
- **M3 (V21-3)**: Adaptive multi-order FLAC LPC (4/8/12) + partitioned Rice2 coding & `encodeFlacStream` streaming export.
- **M4 (V21-4)**: Reference-track Bark spectral matching & loudness-normalized Blind A/B test mode + UI.
- **M5 (V21-5)**: Headless golden-audio regression suite across all 28 AudioWorklet kernels & export formats.
- **Checks**: **349/349 unit tests PASS**, **131/131 browser checks PASS**, **0 console errors**.

## v2.0.0 — 2027-01-01 (v20 -> master)
- **M0 (v1.8-fixed port)**: Verified all 6 claims; ported 5 fixes + 4 regression suites (+22 tests), kept master's superior v1.9 `.aethermix` transactional archive restore.
- **M1 (V20-1)**: 24-band Bark psychoacoustics (Schroeder spreading) + `sub80bus` AudioWorklet kernel.
- **M2 (V20-2)**: Evolutionary sep-CMA-ES closed-loop mastering optimizer (`src/analysis/cmaes-master.js`).
- **M3 (V20-3)**: Portable 4-layer `.fmx` optimization snapshot (< 15 KB JSON + CRC-32, `src/fmx-snapshot.js`).
- **M4 (V20-4)**: Comb & Harmonic Notch Filterbank (`harmnotch`) + Median-MAD spur detector (`src/dsp/harmonic-notch-v20.js`).
- **M5 (V20-5)**: Headless Audio QA assertion helper (`src/audio-assert.js`).
- **M6 (V20-6)**: Levinson-Durbin LPC encoding (order 8, 12-bit QLP) in pure-JS FLAC encoder (`src/flac-codec.js`).
- **Checks**: **340/340 unit tests PASS**, **127/127 browser checks PASS**, **0 console errors**.

- **Baseline**: `292fe78` (v1.8.0: 289 unit tests, 118/118 browser checks, 0 console errors)
- **Final v1.9 Status**: **305/305 unit tests PASS**, **123/123 browser checks PASS**, **0 console errors**
- **Net Change (v1.9)**: **+2,483 insertions / −49 deletions** across 20 files (code & tests)
- **Line Totals**: Core (`src/*.js src/worklets/*.js src/*.css index.html`) **23,674** lines | Full app (all `src/**/*.js`, `src/**/*.css`, `index.html`) **37,432** lines | All code + tests + tools **46,460** lines

| Milestone | Commit | Summary | Unit Tests Added |
|---|---|---|---|
| **v1.9-Flake** | `c5433cf` | Poll for assistant suggestion cards in browser check instead of fixed 3 s wait | Browser check reliability |
| **v1.9-M1** | `c110598` | Red Book DDP 2.00 image export (DDPID, DDPMS, DDPPQ, 44.1 kHz sector-aligned IMAGE.DAT + CHECKSUM.TXT ZIP) | +3 (`tests/v19-ddp-export.test.mjs`) |
| **v1.9-M2** | `974b5d4` | Pure-JS RFC 9639 FLAC encoder/decoder (16/24-bit, CRC-8/16, MD5, mid-side, Rice2) & optional FLAC stems in `.aethermix` | +5 (`tests/v19-flac-codec.test.mjs`) |
| **v1.9-M3** | `99a33db` | Draggable timeline canvas fade-in/out handles with live curve shading & keyboard arrow support | +3 (`tests/v19-timeline-fades.test.mjs`) |
| **v1.9-M4** | `f9c46f3` | v1.8 quality pass: ARIA regions/live status across all 5 panels & full undo/redo for archive import and sidechain routes | +2 (`tests/v19-v18-qa-undo.test.mjs`) |
| **v1.9-M5** | `232bf42`..`0cced9d` | Guiding-doc DSP additions: Chebyshev Harmonic Shaper (`chebyshaper`) & Hilbert Mono-Safe Widener (`hilbertwide`) | +3 (`tests/v19-cheby-hilbert.test.mjs`) |
| **v1.9-Verify** | `0068262` | Full verification: 305/305 unit, 123/123 browser, 0 console errors (+5 v1.9 browser checks) | +5 browser checks |

### Limitations
- Pure-JS FLAC encoder uses CONSTANT, VERBATIM, and FIXED(0..4) predictors with Rice2 (LPC decoding is supported, LPC encoding is not yet implemented; compression is still ~35–55% smaller than WAV on musical audio).
- DDP 2.00 export includes DDPID, DDPMS, DDPPQ, IMAGE.DAT, and CHECKSUM.TXT; binary CD-Text (CDTEXT.BIN) is not written.
- Timeline fade handles operate on the currently selected track in the Clip Fades panel.

---

# AetherMix Pro — v1.8 Build Progress (2027-01-01)

- **Baseline**: `71e5e5c` (v1.7.0: 266 unit tests, 107/107 browser checks, 0 console errors)
- **Final v1.8 Status**: **289/289 unit tests PASS**, **118/118 browser checks PASS**, **0 console errors**
- **Net Change (v1.8)**: **+3,216 insertions / −17 deletions** across 38 files (v1.7.0 → v1.8 fix branch)
- **Line Totals**: Core (`src/*.js src/worklets/*.js src/*.css index.html`) **22,109** lines | Full app (all `src/**/*.js`, `src/**/*.css`, `index.html`) **35,595** lines | All code + tests + tools **44,026** lines

| Milestone | Commit | Summary | Unit Tests Added |
|---|---|---|---|
| **v1.8-QA** | `5f5984b` | Dispose removed & replaced AudioWorklet inserts (audio-thread leak fix) | +2 (`tests/v18-qa-leaks.test.mjs`) |
| **v1.8-M1** | `f99a59f` | External sidechain routing into live `specproc` & `mbsidechain` | +2 (`tests/v18-external-sidechain.test.mjs`) |
| **v1.8-M2** | `06e857e` | Album mastering sequencer: gaps, equal-power crossfades, CUE sheet, LUFS balancing | +3 (`tests/v18-album-sequencer.test.mjs`) |
| **v1.8-M3** | `9a61b6c` | Binaural / Bauer-Linkwitz crossfeed headphone monitoring insert (`crossfeed`) | +2 (`tests/v18-crossfeed.test.mjs`) |
| **v1.8-M4** | `63aceb5` | Non-destructive clip fades, equal-power crossfades & BPM beat-grid snapping | +4 (`tests/v18-clip-editing.test.mjs`) |
| **v1.8-M5** | `d900892` | Portable single-file `.aethermix` project archive with CRC-32 verification | +1 (`tests/v18-project-archive.test.mjs`) |
| **v1.8-M6** | `a2b9bfb` | Analog console / transformer saturation & crosstalk insert (`consolebus`) | +1 (`tests/v18-console-bus.test.mjs`) |
| **v1.8-M7** | `57e2f8b` | Sub-harmonic bass & psychoacoustic enhancer insert (`subsynth`) | +1 (`tests/v18-sub-enhancer.test.mjs`) |
| **v1.8-M8** | `e460e06` | Mastering QC & mix diagnostics report (DC, clips, 6-platform matrix) | +1 (`tests/v18-qc-report.test.mjs`) |
| **v1.8-M9** | `96a9231` | Stereo field & mid/side mastering processor insert (`stereofield`) | +1 (`tests/v18-stereo-field.test.mjs`) |
| **v1.8-Fix** | `ad9a080` | Browser-check fixes: archive restores full session audio/state with rollback, sidechain input on `DspInsert`, dynamic-EQ worklet disposal, stereo-field meter guard, archive modules in SW shell | +5 (`tests/v18-project-archive-audio.test.mjs`) |
| **v1.8-Verify** | (docs commit) | Full verification: 289/289 unit, 118/118 browser, 0 console errors; every v1.8 feature covered by a browser check | +11 browser checks vs v1.7 |

### Root causes fixed in v1.8-Fix
- **Project archive**: export wrote 16-bit WAV and only a partial session (master volume, master DSP, automation), and import verified the file without loading audio or tracks. New `project-archive-session.js` saves 32-bit float audio plus the full session state (tracks, inserts, automation, sidechain routes, clip-fade originals and BPM) and restores it transactionally, rolling back if anything fails. Legacy archives with a zero bits-per-sample field are still readable.
- **Sidechain**: `supportsSidechain` / `sidechainInput` were created on the fallback base instead of on `DspInsert`, so worklet-backed `specproc` / `mbsidechain` inserts had no sidechain input.
- **Dynamic EQ leak**: EQ inserts had no `dispose()`, so removing one left its dynamic-EQ AudioWorklet running. EQ inserts now stop and disconnect that worklet and drop registry references.
- **Stereo field**: the kernel had no `meter`, so the DSP worklet's meter message threw; it now reports `grDb: 0`, and the worklet also guards a missing meter.
- **Offline cache**: the three archive modules were added to the service-worker shell.

### Limitations
- Album sequencer writes a Red Book CUE sheet, not a DDP image.
- `.aethermix` stores WAV audio only (no FLAC).
- Clip fades are applied from the clip-edit panel, not by dragging handles on the timeline canvas.

---

# AetherMix Pro — v1.7 Build Progress (2026-12-31)

- **Baseline**: `068b066` (v1.6.0: 248 unit tests, 101/101 browser checks, 0 console errors)
- **Final v1.7 Status**: **266/266 unit tests PASS**, **107/107 browser checks PASS**, **0 console errors**
- **Net New Code (v1.7)**: **+2,474 code/test insertions** (+docs) across 20+ files
- **Line Totals**: Core **20,084** lines | Full app **33,427** lines | All code + tests + tools **40,703** lines

| Milestone | Commit | Summary | Unit Tests Added |
|---|---|---|---|
| **v1.7-M1** | `a3a7b85` | Live AudioWorklet Linear-Phase Kaiser FIR EQ insert (`linphaseeq`, #20) integrated with PDC (#89) | +3 (`tests/v17-linear-phase-eq.test.mjs`) |
| **v1.7-M2** | `7369435` | Real-time ring-buffered STFT Spectral Ducking & Resonance Suppression AudioWorklet (`specproc`, #91/#93) | +3 (`tests/v17-realtime-stft.test.mjs`) |
| **v1.7-M3** | `5552fc7` | Interactive EQ overlay upgrades: Peak-Hold trace, Pre-EQ ghost spectrum, configurable tilt & dynamic GR badges | +4 (`tests/v17-eq-overlay.test.mjs`) |
| **v1.7-M4** | `a9027a8` | Multi-track stem batch ZIP export (store-mode PKZIP + manifest) & loudness-matched A/B reference auditioning | +3 (`tests/v17-stem-ref.test.mjs`) |
| **v1.7-M5** | `956ef84` | WebMIDI hardware controller CC mapping with one-click MIDI Learn & virtual CC simulator | +3 (`tests/v17-midi-cc.test.mjs`) |
| **v1.7-M6** | `3ae3427` | Continuous Master A/B Snapshot Morphing & Genre-Target Mix-Bus Calibration Assistant | +2 (`tests/v17-preset-morph.test.mjs`) |
| **v1.7-Verify** | `d550e54` | Browser-check coverage for all 6 v1.7 milestones (107/107 PASS, 0 console errors) | +6 browser checks |

---

# AetherMix Pro — v1.6 Build Progress (2026-12-31)

- **Baseline**: `b5d1a97` (v1.5.0: 228 unit tests, 95/95 browser checks, 0 console errors)
- **Final v1.6 Status**: **248/248 unit tests PASS**, **101/101 browser checks PASS**, **0 console errors**
- **Net New Code (v1.6)**: **+3,125 insertions** across 23 files
- **Line Totals**: Core **18,913** lines | Full app **31,606** lines | All code + tests + tools **38,233** lines

| Milestone | Commit | Summary | Unit Tests Added |
|---|---|---|---|
| **v1.6-M1** | `e4ef5a6` | LR4 all-pass phase compensation (#57) & parallel `mix` wired into live multiband path | +3 (`tests/v16-multiband-phasecomp.test.mjs`) |
| **v1.6-M2** | `ef32605` | Live STFT spectral ducking (#91) controls, sidechain source selection & reduction curve | +3 (`tests/v16-spectral-ducking.test.mjs`) |
| **v1.6-M3** | `73f0db9` | Automatic PDC (#89) across tracks, buses & master + BP-2 sub-sample alignment & null test | +3 (`tests/v16-pdc.test.mjs`) |
| **v1.6-M4** | `b21236d` | STFT Wiener de-noise & live Track Repair UI (BP-1: de-clip, de-click, de-noise) | +4 (`tests/v16-track-repair.test.mjs`) |
| **v1.6-M5** | `74de0b3` | Phase-vocoder clip time-stretch & pitch-shift (#63) with exact-step cubic Hermite resampling & UI | +3 (`tests/v16-time-pitch.test.mjs`) |
| **v1.6-M6** | `072c9c3` | Delivery Spec PASS/FAIL audit, BP-4 Signal Priority Hierarchy audit, Master A/B, Shortcuts overlay, Timeline Markers & Zoom | +4 (`tests/v16-studio-ux.test.mjs`) |
| **v1.6-Verify** | `5da6685` | Browser-check coverage for all 6 v1.6 milestones & audit click-handler fix (101/101 PASS, 0 console errors) | +6 browser checks |

---

# Progress — AetherMix Pro

## v1.3 — Automation lanes (branch v13-automation)

### Added
- `src/automation.js`: pure automation model (AutomationLane, AutomationStore), linear / exponential / hold interpolation, schedule building from any offset, parameter descriptors with display mapping, serialization, recording thinning (Ramer–Douglas–Peucker) and punch-in/out merge.
- `src/automation-engine.js`: AutomationEngine that wraps play/pause/stop/seek, schedules lanes sample-accurately on AudioParams, handles loop wraps with lookahead, implements Write / Touch / Latch recording, and applies automation to offline mix and stem renders.
- `src/automation-ui.js` + `src/automation.css`: automation timeline panel with per-track and master rows, lane show/hide, breakpoint editing (add, drag, multi-drag, delete, shift and box multi-select, segment curves, snap, hover readout), mode selector, undo/redo integration and control-follow during playback.
- Track mute now has its own post-fader gain node so it can be automated independently of volume.
- `tests/automation.test.mjs`: 15 unit tests. `tools/browser-check.mjs`: 7 new checks (37 total).
- `docs/screenshot-automation.png`.

# AetherMix Pro: Progress

## Current status: v1.3 interactive & dynamic EQ complete (EQ branch)

## Current status: v1.3 — Pristine Spec Conformance branch (`v13-pristine`) complete

Built on top of v1.2 (8,335 app lines) without disrupting parallel v1.3 feature branches:
- Added pure DSP & Golden Curves modules (`src/pristine-dsp.js`, `src/golden-curves.js`), bringing app code to **8,795 lines** across 20 files.
- Added 5 tiered Pristine oracle test files (`tests/pristine/*.test.mjs`, 35 tests: 25 active passing + 10 PENDING other branches), bringing total tests to **77** (67 pass, 0 fail, 10 skipped).
- Added `docs/PRISTINE_SPEC.md`, `docs/PRISTINE_AUDIT.md`, `ledger.jsonl`, and `STATE.md`.
- Fixed 4 real DSP conformance bugs in existing code (`analysis.js`, `effects.js`, `exporter.js`, `fx-extra.js`) and hooked Golden Curves into `assistant.js`, all marked `// v1.3 PRISTINE`.
- Passed the 3× Correct Gate (3 consecutive full `node --test` runs) and `tools/browser-check.mjs` (30/30 checks, 0 console errors).

---

## v1.3 analysis stream (branch v13-analysis)

Adds the Analysis Lab: spectrogram, whole-file analysis, masking detection, smart & mastering assistant,
multi-reference averaging and reference persistence. App code is now **12,108 lines** (v1.2: 8,335), i.e. **3,773 new app lines**.
69/69 `node --test` tests pass (27 new), 42/42 browser checks pass (12 new), 0 console errors.

| File | Lines |
|---|---:|
| src/analysis/analysis-panel.js | 858 |
| src/analysis/smart-assistant.js | 522 |
| src/analysis/dsp-core.js | 466 |
| src/analysis/spectrogram.js | 402 |
| src/analysis/offline-analysis.js | 326 |
| src/analysis/reference-plus.js | 309 |
| src/analysis/masking.js | 291 |
| src/analysis/rhythm.js | 221 |
| src/analysis/worker-client.js | 152 |
| src/analysis/apply-actions.js | 107 |
| src/analysis/analysis-worker.js | 65 |
| src/analysis/analysis.css | 47 |
| src/panels.js (shared, +7) | 585 |
| tests/v13-analysis.test.mjs | 359 |
| tools/browser-check.mjs (+70) | 327 |

### Limitations
- Track analysis uses post-insert stems without aux sends; float stems above 0 dBFS (e.g. hot reverb inserts) are reported as clipping.
- Tempo estimation can still choose half/double tempo for music with strong subdivisions.
- Masking uses a simplified spreading model, not a full Zwicker/MPEG psychoacoustic model.
- Reference persistence uses a separate IndexedDB database keyed by session id; deleting browser data removes it.


## Current status: v1.2 (pass 3) complete

The app is **8,335 lines** across 18 HTML, CSS and JS files, up from 5,740 in v1.1 (and 2,558 in v1.0).
With tests (628 lines), browser-check tool (257 lines) and docs, the repository totals ~9,480 lines.

### Line counts per file

| File | Lines | Category | Notes |
|---|---:|---|---|
| src/audio-engine.js | 1,063 | App | Reorderable track inserts, Aux buses, monitor bus, stems & advanced export |
| src/ui.js | 1,015 | App | Track insert racks, aux bus controls, loudness graph, vectorscope, export UI |
| src/metering.js | 754 | App | EBU Tech 3342 LRA, LoudnessHistoryGraph, StereoVectorscope, BS.1770-4 |
| src/effects.js | 601 | App | ParametricEQ, Saturator, LR4 Multiband, StereoImager, TruePeakLimiter |
| src/panels.js | 578 | App | IndexedDB sessions UI, autosave + reload restore, history, presets, AI, ref |
| src/presets.js | 532 | App | Factory/user presets, session serialization including inserts & aux buses |
| src/fx-extra.js | 402 | App | New: StereoDelay (sync, ping-pong, LP filter), ConvolutionReverb (IR), AuxReturnBus |
| src/assistant.js | 368 | App | Rule-based AI mastering assistant |
| src/analysis.js | 363 | App | DOM-free FFT, 1/3-octave bands, tilt, crest, correlation, LR4 math |
| src/styles.css | 363 | App | Dark theme + v1.2 insert rack, vectorscope, correlation & toolbar styles |
| index.html | 362 | App | v1.2 UI shell: sessions/export toolbar, aux buses, LRA, graph, vectorscope |
| src/history.js | 348 | App | Undo/redo with gesture coalescing and transactions |
| src/exporter.js | 334 | App | New: loudness normalization, TP verify, 16/24/32-bit float WAV, noise-shaped dither, MediaRecorder |
| src/reference.js | 314 | App | Reference matching + B-mode routed through monitor bus |
| src/storage.js | 313 | App | New: IndexedDB session + audio + history serialization & autosave |
| src/worklets/meter-processor.js | 248 | App | Audio-thread BS.1770-4 + EBU Tech 3342 LRA meter |
| src/worklets/limiter-processor.js | 196 | App | 3 ms lookahead brickwall limiter |
| src/worklet-host.js | 181 | App | Worklet wrappers and fallback |
| **App total (18 files)** | **8,335** | | |
| tests/v12-features.test.mjs | 261 | Tests | New: LRA, storage serialization, noise-shaped dither, 32-bit float WAV, normalization, delay sync |
| tests/history-presets.test.mjs | 97 | Tests | |
| tests/analysis-assistant-reference.test.mjs | 84 | Tests | |
| tests/lufs-truepeak.test.mjs | 68 | Tests | |
| tests/wav.test.mjs | 62 | Tests | |
| tests/helpers.mjs | 29 | Tests | |
| tests/lr4-crossover.test.mjs | 27 | Tests | |
| **Tests total (7 files)** | **628** | | |
| tools/browser-check.mjs | 257 | Tools | Headless Chrome smoke test (30 checks) |

## Features added in v1.2 (pass 3)

1. **IndexedDB Session Persistence & Autosave (`src/storage.js`)**:
   - Full session records store mixer/master/insert/aux state, track Float32 PCM audio, and serialized snapshot undo/redo history.
   - Named sessions list (Save / Open / Delete) + debounced automatic autosave with automatic restore across page reloads.
2. **Advanced Metering & Visualizers (`src/metering.js`, `src/worklets/meter-processor.js`)**:
   - EBU Tech 3342 Loudness Range (LRA) computed both live (in the audio-thread worklet and analyser fallback) and offline.
   - Loudness-over-time graph plotting Momentary & Short-Term LUFS against a configurable target line.
   - Stereo Field Goniometer (Lissajous vectorscope) + Pearson stereo correlation meter (-1 to +1).
3. **Reference B-Mode Metering Routing**:
   - Added `monitorBus` / `mixMonitorGain` ahead of the spectrum analyser, L/R splitters, and worklet meter so switching to Reference (B) routes all meters, spectrum, loudness graph, and vectorscope to the reference signal.
4. **Per-Track Reorderable Inserts & Send/Return Aux Buses (`src/fx-extra.js`, `src/audio-engine.js`)**:
   - Per-track insert chains supporting EQ, Compressor, Saturator, Stereo/Ping-Pong Delay, and Convolution Reverb; reorderable via drag-and-drop or up/down buttons, with inline parameter drawers and undo/redo support.
   - Shared Aux 1 (Convolution Reverb with generated stereo IR) and Aux 2 (Tempo-Synced Stereo/Ping-Pong Delay) return buses with per-track post-fader sends, mirrored identically in offline renders.
5. **Advanced Export Engine (`src/exporter.js`)**:
   - Loudness normalization to a target LUFS with 4x oversampled True Peak ceiling verification and automatic trim protection.
   - Dither options: TPDF, 2nd-order high-pass Noise-Shaped dither, or None.
   - 16-bit PCM, 24-bit PCM, and 32-bit IEEE Float WAV export.
   - Compressed audio export via `MediaRecorder` (WebM/Opus or OGG/Opus) with graceful feature detection.
   - Stems export (one WAV per track, rendered through each track's insert chain and optional sends).

## Verification

- `node --check` passes on every JS/MJS file (18 app + 7 tests + 1 tool).
- `node --test`: **42 of 42** unit tests pass.
- HTTP serving: all 19 served assets return HTTP 200.
- Headless Chrome (`tools/browser-check.mjs`): **30 of 30** functional checks pass (including full reload autosave + undo history restoration), with **0 console errors**.
- `docs/screenshot.png` refreshed and visually inspected.

## Known limitations

- Compressed export via `MediaRecorder` encodes in real time (browser API constraint; Web Audio `OfflineAudioContext` cannot directly feed `MediaStreamAudioDestinationNode`).
- Very large multi-track sessions (e.g. >30 minutes of uncompressed stereo Float32 PCM) are bounded by the browser's IndexedDB storage quota.
- The AI mastering assistant remains rule-based (spectral/loudness heuristics rather than a neural model).
- Reference track audio itself is not persisted in IndexedDB sessions (only mix tracks and settings are).

## Next priorities

1. Drag-to-reorder tracks in the mixer and track color/name inline editing + bus grouping / VCA faders.
2. Automation lanes (volume, pan, EQ, send levels) with breakpoint editing on the waveform/timeline.
3. Interactive EQ curve dragging (drag band nodes directly on the EQ canvas, scroll to adjust Q) and dynamic EQ mode.
4. Custom user impulse response (IR) file upload for Convolution Reverb and WAV/FLAC export worker offloading so the UI stays 60fps during long renders.

## v1.3: Interactive & Dynamic EQ

- Interactive Pro-Q style EQ on the master EQ and on per-track EQ inserts: draggable nodes, wheel or Alt+drag for Q, Shift for fine control, double-click to add, right-click or Delete to remove, hover readout, and pointer/touch support.
- Band types: bell, low/high shelf, low/high cut at 12/24/48 dB/oct, notch and band-pass, plus per-band bypass and solo audition.
- Dynamic EQ bands with threshold, ratio, attack, release and signed range, processed in an AudioWorklet with a ScriptProcessor fallback, and drawn live on the curve.
- Undo/redo, presets/sessions (older sessions still load) and offline export all include the new EQ state and processing.
- Verification: 53/53 `node --test` tests, 41/41 browser checks, 0 console errors.

### Known limitations (v1.3 EQ)
- The ScriptProcessor fallback adds one buffer (1024 samples) of latency and runs on the main thread.
- Dynamic mode applies to bell and shelf bands only.
- Solo auditions a band-pass around the band frequency; shelves and cuts use a wider band-pass.
- Spectrum shown behind the master curve is the post-master monitor spectrum.

## v1.3 Integrated Release (All 6 Feature Streams Merged on master)

- **Integrated branches**: `v13-automation` (base), `v13-eq`, `v13-pristine`, `v13-analysis`, `v13-dsp`, `v13-mixer`, `v13-platform`.
- **Integration fixes**:
  - Bridged automation lanes to the upgraded dynamic EQ AudioWorklet via `a-rate` AudioParams (`g0..g11`, `f0..f11`) and `eq.getAutomationParam()`, ensuring `eqRuntime.prepareContext(offline)` runs before `applyOfflineAutomation`. Added unit test in `tests/eq-v13.test.mjs`.
  - Fixed control-rate attack/release time-constant scaling (`sr / CTRL_INTERVAL`) in `EqDspCore._updateDynamics()`.
  - Fixed post-decimation Gibbs overshoot in `ClipperKernel` so the 4× oversampled master clipper strictly obeys `ceilingDb`.
- **Pristine Conformance**: 13 PASS, 18 FIXED (6 newly un-skipped during integration: Rules 1.2, 2.4, 3.2, 3.4, 3.5, 5.5), 4 PENDING (Rules 1.4, 4.3, 5.3, 6.3), 1 N/A.
- **Verification**: 166 pass / 0 fail / 4 skip (`node --test tests/*.test.mjs tests/pristine/*.test.mjs`); 77/77 headless Chrome browser checks, 0 console errors.
- **Codebase size**: 18,304 lines (`src/*.js`, `src/worklets/*.js`, `src/*.css`, `index.html`); 24,723 lines including `src/dsp/*`, `src/analysis/*`, and `sw.js`.

### v1.4 Milestone 1 — Rule 1.4 Long-Term Room Resonance Detector (2026-12-31)
- Added `src/analysis/resonance-detector.js` and `tests/resonance-detector.test.mjs`; un-skipped Rule 1.4 oracle in `tests/pristine/tier1-2-corrective-tonal.test.mjs`.
- Unit tests: **171 PASS / 0 FAIL / 3 SKIP**.

### v1.4 Milestone 2 — Rule 4.3 / Algo #6 & #35 ADAA2 Saturator & Crossover Sweep (2026-12-31)
- Added `tanhF1`, `tanhF2`, `adaa2Tanh`, `Adaa2Saturator`, and `measureSaturationCrossoverSweep` in `src/pristine-dsp.js` + `tests/adaa2-saturation.test.mjs`; un-skipped Rule 4.3 oracle.
- Unit tests: **177 PASS / 0 FAIL / 2 SKIP**.

### v1.4 Milestone 3 — Rule 5.3 / Algo #47, #48 & #98 FDN Algorithmic Reverb (2026-12-31)
- Added `src/dsp/fdn-reverb.js` and `tests/fdn-reverb.test.mjs`; un-skipped Rule 5.3 oracle in `tests/pristine/tier5-6-spatial-mastering.test.mjs`.
- Unit tests: **182 PASS / 0 FAIL / 1 SKIP**.

### v1.4 Milestone 4 — Rule 6.3 / Algo #73 & #94 Multiband Selectable Sidechain (2026-12-31)
- Added `src/dsp/multiband-sidechain.js` and `tests/multiband-sidechain.test.mjs`; un-skipped final Pristine oracle (Rule 6.3).
- Unit tests: **186 PASS / 0 FAIL / 0 SKIP** (all 4 previously skipped Pristine oracles now GREEN!).

### v1.4 Milestone 5 — Closed-Loop Mastering Assistant (CL-1/CL-2/CL-3) (2026-12-31)
- Added `src/analysis/closed-loop-master.js`, `src/analysis/closed-loop-ui.js`, and `tests/closed-loop-master.test.mjs`; mounted **Closed-Loop Master** tab inside Analysis Lab.
- Unit tests: **192 PASS / 0 FAIL / 0 SKIP**.

### v1.4 Milestone 6 — Core Algorithms Pack (#17, #18, #20, #23, #40, #95, #96) (2026-12-31)
- Added `src/dsp/algorithms-v14.js` and `tests/algorithms-v14.test.mjs`.
- Unit tests: **198 PASS / 0 FAIL / 0 SKIP**.

### v1.4 Milestone 7 — STFT/ISTFT, Dynamic Resonance, Upward Expander & BWF/iXML (#62, #79, #93, #97) (2026-12-31)
- Added `src/dsp/spectral-delivery-v14.js` and `tests/spectral-delivery-v14.test.mjs`.
- Unit tests: **202 PASS / 0 FAIL / 0 SKIP**.

### v1.5 Milestone 1 — Live Wiring of v1.4 Kernels & BWF/iXML Export (2026-12-31)
- Wired `fdnreverb`, `mbsidechain`, `tptsvf` (+ Linear-Phase FIR), `tilteq`, and `expander` into AudioWorklet, fallbacks, Master DSP Rack, track inserts, presets/undo, and offline render.
- Added BWF/iXML WAV export checkbox and metadata embedding.
- Unit tests: **206 PASS / 0 FAIL / 0 SKIP**; Browser checks: **80/80 PASS, 0 console errors**.

### v1.5 Milestone 2 — Algo #33 ADAA2 Wavefolder & Algo #43 Chorus/Flanger (2026-12-31)
- Added `src/dsp/modulation-wavefolder.js` + `tests/wavefolder-chorus.test.mjs`; wired `wavefolder` and `chorus` into live AudioWorklet inserts & UI.
- Unit tests: **210 PASS / 0 FAIL / 0 SKIP**.

### v1.5 Milestone 3 — Algo #55 Haas, #56 Phase Rotation, #57 LR4 All-Pass Comp & #91 STFT Spectral Ducking (2026-12-31)
- Added RBJ `allpass` to `Biquad` in `src/dsp/kernels.js`, created `src/dsp/spatial-spectral-v15.js` + `tests/spatial-spectral-v15.test.mjs`; wired `haas` and `phaserot` as live AudioWorklet inserts.
- Unit tests: **215 PASS / 0 FAIL / 0 SKIP**.

- **2026-12-31 (v1.5 Milestone 4)**: Implemented & wired #44 Schroeder reverb, #45 Moorer reverb, #89 host latency reporting/compensation, #100 universal bypass null-test (all 18 live AudioWorklet processors), and BP-2 0.1-sample fractional delay alignment. Suite: **220 pass / 0 fail / 0 skip**.

### v1.5 Milestone 5 — Repair, Time-Stretch, Session Restore Fix & Final Verification (2026-12-31)
- Added BP-1 de-click, de-clip and STFT identity verification and #63 phase-vocoder time-stretch as offline utilities.
- Fixed duplicate insert IDs after restoring sessions, which froze the browser when another DSP insert was added.
- Added matching UI controls for all 11 v1.5 inserts, individual browser checks for those controls, master-rack control checks and browser-check timeouts.
- Unit tests: **228 PASS / 0 FAIL / 0 SKIP**; browser checks: **95/95 PASS, 0 console errors**.
- Roadmap: **138 DONE / 0 PARTIAL / 0 PENDING / 5 N/A** (143 items).
- App lines: **18627** core; **29347** full.
