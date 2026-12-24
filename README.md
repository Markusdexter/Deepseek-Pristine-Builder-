# AetherMix Pro

A browser-based multi-track mixing and mastering suite built on the Web Audio API.
It's written in pure ES-module JavaScript, HTML and CSS, with no build step and no dependencies.

## Run

ES modules and AudioWorklets must be served over HTTP. Opening `index.html` directly from disk (`file://`) will not load them.

```bash
cd aethermix-pro
python3 -m http.server 8080
# open http://localhost:8080/
```

Click **Demo Session** to load three synthesized stems, or drop WAV, MP3, FLAC or OGG files anywhere on the page.

## Test

```bash
node --test                                   # DOM-free DSP unit tests
for f in src/*.js src/worklets/*.js tools/*.mjs; do node --check "$f"; done

# Scripted headless-Chrome smoke test (needs google-chrome and a server on :8765)
python3 -m http.server 8765 &
node tools/browser-check.mjs http://localhost:8765/ docs/screenshot.png
```

## Features

**Mixing**
- Multi-track mixer with per-track 3-band EQ, compressor, pan, fader, mute and solo, plus a peak meter on each track.
- Transport controls: play, pause, stop, loop, and click-to-seek on the waveform.

**Master chain**
- 6-band parametric EQ with a live response curve.
- Saturator with 4x oversampling.
- 3-band Linkwitz-Riley (LR4) multiband compressor with adjustable crossovers, per-band solo and bypass, and gain-reduction meters.
- Mid/side stereo imager.
- True-peak limiter. When AudioWorklet is available this is a 3 ms lookahead brickwall limiter that estimates inter-sample peaks at 4x. Otherwise the app falls back to the DynamicsCompressor-based limiter.

**Metering and analysis**
- ITU-R BS.1770-4 loudness: momentary, short-term and gated integrated LUFS.
- 4x oversampled true peak.
- Live metering runs on the audio thread in an AudioWorklet. If worklets aren't available, it falls back to polling an AnalyserNode.
- Log-frequency spectrum analyzer with peak hold, plus a waveform view.
- Offline "BS.1770 Scan" of the rendered mix.

**Workflow (added in v1.1)**
- Undo/redo for parameter, track and chain changes, using snapshot history with gesture coalescing so one slider drag is one step. Use the toolbar buttons, Ctrl/Cmd+Z, or Ctrl/Cmd+Shift+Z / Ctrl+Y.
- Presets:
  - 11 factory mastering presets: Init, Pop, EDM, Hip-Hop, Rock, Acoustic, Podcast, Lo-Fi, Jazz/Classical, R&B and Streaming -14.
  - User presets saved to localStorage.
  - JSON import and export for presets and full sessions.
- AI mastering assistant:
  - Renders the mix offline and measures band energies, spectral tilt, crest factor, LUFS, true peak and stereo correlation.
  - Compares the results against genre targets (Pop, EDM, Hip-Hop, Rock, Acoustic, Podcast, Lo-Fi, Streaming).
  - Shows suggestion cards, each with an **Apply** button that goes through undo history.
- Reference matching:
  - Load a reference track and overlay loudness-normalised, 1/3-octave smoothed spectra of the mix and the reference, plus their difference curve.
  - **Match EQ** derives settings for the master EQ, scaled by a match-amount control.
  - A level-matched **A/B** toggle switches monitoring between the mix and the reference.
- Offline WAV export at 16-bit or 24-bit with TPDF dither, rendered with OfflineAudioContext.

## Project layout

```
index.html                     UI shell
src/styles.css                 Dark theme
src/ui.js                      Core UI controller (transport, mixer, master chain, meters)
src/panels.js                  Wires history, presets, assistant and reference into the UI
src/audio-engine.js            AudioEngine, Track, transport, demo stems, offline render, WAV encoder
src/effects.js                 ParametricEQ, Saturator, MultibandCompressor, StereoImager, TruePeakLimiter
src/metering.js                LUFSMeter (BS.1770-4), computeTruePeak4x, SpectrumAnalyzer, waveform
src/analysis.js                DOM-free FFT, 1/3-octave bands, tilt, crest, correlation, LR4 response math
src/history.js                 HistoryManager (snapshot + command undo/redo), keyboard and gesture bindings
src/presets.js                 PresetManager, factory presets, session capture/apply
src/assistant.js               Mix analysis, genre targets, suggestion generation and actions
src/reference.js               ReferenceMatcher: spectra overlay, match EQ, level-matched A/B
src/worklet-host.js            Worklet loading, WorkletLookaheadLimiter, WorkletMeter, limiter swap/fallback
src/worklets/limiter-processor.js   Lookahead brickwall limiter (audio thread)
src/worklets/meter-processor.js     Live K-weighted LUFS and true peak (audio thread)
tests/*.test.mjs               Node unit tests
tools/browser-check.mjs        Headless Chrome smoke test over the DevTools protocol
```

## Known limitations

- Session JSON stores track settings, not audio. After a reload you need to re-import the audio files, and imported track settings are matched by track name.
- Undo history lives in memory only.
- The reference A/B toggle mutes the master output while the reference plays. The spectrum and meters still show the mix.
- The assistant and reference matching analyse the rendered master output, so their suggestions describe the processed result.
- AudioWorklets need a secure context (HTTPS or localhost). When they aren't available, the app falls back to the v1.0 DSP.
