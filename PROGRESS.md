# AetherMix Pro: Progress

## Current status: v1.1 (pass 2) complete

The app is 5,740 lines across the HTML, CSS and JS files, up from 2,558 in v1.0.
With tests, the browser-check tool and docs, the repository totals about 6,450 lines.

### Line counts per file

| File | Lines | Notes |
|---|---:|---|
| index.html | 242 | v1.1 toolbar, assistant and reference panels, favicon |
| src/audio-engine.js | 717 | Worklet limiter/meter integration, offline worklet limiter, DOM-free WAV encoder, removed-track cache |
| src/ui.js | 616 | Exports, transport hooks, `syncUIFromEngine`, panel bootstrap |
| src/effects.js | 601 | Unchanged from v1.0 |
| src/presets.js | 506 | New: preset manager, factory presets, session serialization |
| src/metering.js | 459 | Unchanged from v1.0 |
| src/panels.js | 422 | New: wires history, presets, assistant and reference into the UI |
| src/assistant.js | 368 | New: AI mastering assistant |
| src/analysis.js | 363 | New: DOM-free analysis and LR4 math |
| src/history.js | 348 | New: undo/redo |
| src/reference.js | 313 | New: reference matching and A/B |
| src/worklets/meter-processor.js | 213 | New: audio-thread BS.1770 meter |
| src/worklets/limiter-processor.js | 196 | New: lookahead brickwall limiter |
| src/styles.css | 195 | Dark theme plus pass-2 styles |
| src/worklet-host.js | 181 | New: worklet wrappers and fallback |
| **App total** | **5,740** | |
| tests/history-presets.test.mjs | 97 | |
| tests/analysis-assistant-reference.test.mjs | 84 | |
| tests/lufs-truepeak.test.mjs | 68 | |
| tests/wav.test.mjs | 62 | |
| tests/helpers.mjs | 29 | |
| tests/lr4-crossover.test.mjs | 27 | |
| tools/browser-check.mjs | 180 | Headless Chrome smoke test |

## Features

**From v1.0**
- Multi-track mixer.
- Master chain: 6-band EQ, saturator, LR4 multiband compressor, M/S imager, and true-peak limiter.
- BS.1770-4 LUFS and true-peak metering.
- Spectrum and waveform views.
- Demo session.
- Offline WAV export at 16 or 24 bit.

**Added in v1.1**
- Undo/redo (snapshots plus commands, with coalesced slider gestures).
- Presets: 11 factory presets, user presets in localStorage, JSON import/export, session serialization.
- AI assistant with genre targets and suggestion cards that can be applied through history.
- Reference matching: overlaid spectra, Match EQ, level-matched A/B.
- Lookahead limiter worklet with fallback.
- Audio-thread meter worklet with fallback.
- Unit tests and a browser smoke test.

## Verification

- `node --check` passes on every JS file.
- `node --test`: 31 of 31 pass.
  - A full-scale mono 1 kHz sine reads -3.048 LUFS at 44.1 kHz and -3.047 LUFS at 48 kHz, both within 0.1 LU of -3.01.
  - On the inter-sample test signal, true peak reads about +0.05 dBTP against a sample peak of -3.01 dBFS.
  - WAV headers are correct for 16-bit and 24-bit files.
  - The LR4 bands sum to within 1 dB for all tested crossover pairs. The worst case is about 0.55 dB with crossovers at 400 Hz and 2 kHz; the default 250 Hz / 3.2 kHz pair stays within about 0.06 dB.
- Every served file returns HTTP 200.
- Headless Chrome: `tools/browser-check.mjs` clicks Demo Session and runs 21 functional checks, all passing, with 0 console errors.

## Known limitations

- Session JSON doesn't embed audio.
- Undo history isn't persisted.
- During reference B monitoring, the meters and spectrum still show the mix.
- The assistant is rule-based.

## Next steps

1. Save and restore sessions including audio, using IndexedDB.
2. Persist undo history and add autosave.
3. Add a loudness-history graph and a correlation/phase meter to the sidebar.
4. Route the reference through the spectrum and meters during B monitoring.
5. Add per-track insert reordering and drag-to-reorder tracks.
6. Export to MP3/OGG through MediaRecorder or a WASM encoder, and add loudness normalisation on export.
7. Add true-peak limiting on export with oversampled ceiling verification, and a dither/noise-shaping option.
