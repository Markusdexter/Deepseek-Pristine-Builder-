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
node --test                                   # DOM-free DSP unit tests (69 tests)
for f in src/*.js src/analysis/*.js src/worklets/*.js tests/*.mjs tools/*.mjs; do node --check "$f"; done

# Scripted headless-Chrome smoke test (needs google-chrome and a server on :8765)
python3 -m http.server 8765 &
node tools/browser-check.mjs http://localhost:8765/ docs/screenshot.png
```

## Features

**Mixing & Routing**
- Multi-track mixer with per-track **reorderable insert chains** (drag-and-drop or up/down buttons) supporting 3-band EQ, Compressor, Saturator, Stereo/Ping-Pong Delay, and Convolution Reverb per track.
- **Shared Send / Return Aux Buses** for Convolution Reverb (generated algorithmic stereo IR with size, decay, predelay, damping) and Stereo/Ping-Pong Delay (tempo-synced or free time, feedback, lowpass filter).
- Per-track pan, fader, mute, solo, aux sends, and live peak meters.
- Transport controls: play, pause, stop, loop, and click-to-seek on the waveform.

**Master chain**
- 6-band parametric EQ with a live response curve.
- Saturator with 4x oversampling.
- 3-band Linkwitz-Riley (LR4) multiband compressor with adjustable crossovers, per-band solo and bypass, and gain-reduction meters.
- Mid/side stereo imager.
- True-peak limiter. When AudioWorklet is available this is a 3 ms lookahead brickwall limiter that estimates inter-sample peaks at 4x. Otherwise the app falls back to the DynamicsCompressor-based limiter.

**Metering and analysis**
- ITU-R BS.1770-4 loudness: momentary, short-term and gated integrated LUFS.
- **EBU Tech 3342 Loudness Range (LRA)** live (audio-thread worklet & analyser fallback) and offline.
- **Loudness-over-time graph** plotting momentary and short-term LUFS against a configurable target line.
- **Stereo Field & Correlation**: phosphor-style Lissajous goniometer (vectorscope) + Pearson correlation meter (-1 to +1).
- 4x oversampled true peak.
- Log-frequency spectrum analyzer with peak hold, plus a waveform view.
- Offline "BS.1770 Scan" of the rendered mix (integrated, short-term max, LRA, true peak).

**Workflow & Persistence**
- **IndexedDB Session Persistence (`src/storage.js`)**: save/open/delete full sessions including track PCM audio and undo history, plus automatic debounced autosave with restore on page load.
- Undo/redo for parameter, track, insert, and chain changes, using snapshot history with gesture coalescing. Shortcuts: Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z / Ctrl+Y.
- Presets: 11 factory mastering presets, user presets in localStorage, JSON import/export for presets and sessions.
- AI mastering assistant with genre targets and undoable one-click suggestion cards.
- Reference matching: overlaid 1/3-octave spectra, Match EQ, level-matched A/B monitoring where **B mode routes the spectrum, LUFS/LRA meters, loudness graph, and vectorscope directly to the reference signal**.

**Export**
- Offline render via `OfflineAudioContext` (including track inserts, aux send/return buses, and lookahead limiter).
- WAV export: **16-bit PCM**, **24-bit PCM**, or **32-bit IEEE Float**.
- Dither choices: **TPDF**, **2nd-order high-pass Noise-Shaped**, or **None**.
- **Loudness normalization** to a target LUFS with **4x oversampled True Peak ceiling verification** and automatic ceiling protection.
- **Compressed audio export** via `MediaRecorder` (WebM/Opus or OGG/Opus where supported, with graceful feature detection).
- **Stems export**: render and download one WAV file per track.


**Analysis Lab (v1.3, analysis stream)**
- Full-width **Analysis Lab** panel (built by `src/analysis/analysis-panel.js`, styled by `src/analysis/analysis.css`) with Spectrogram, Track Report, Masking, Smart Assistant and References views.
- **Spectrogram**: offline STFT colormap with logarithmic frequency (20 Hz - 20 kHz) for the master render and the reference, three colour maps (magma, viridis, ice), hover readout of time/frequency/level, and a live scrolling mode fed by the monitor bus (follows A/B).
- **Whole-file analysis** of every track (post-insert stem) and the master: BS.1770 loudness history, RMS, crest factor, PLR and PSR, spectral centroid/spread/rolloff/flatness/tilt, stereo width per Bark band, low-end mono check, sample clipping, 4x inter-sample-over detection, DC offset, and spectral-flux onset/tempo estimates.
- **Masking detection** between tracks on Bark (24) or ERB (40) critical bands with Schroeder-style spreading: pair matrix, conflict frequency ranges, suggested cuts on the masked track, and masking of each track by the rest of the mix.
- **Smart Assistant**: ranked, explained suggestions combining the above with genre curves and platform targets (Spotify -14, Apple Music -16, YouTube -14, EBU R128 -23, ATSC A/85 -24 LKFS), including auto gain staging to -18 dBFS RMS, track EQ cuts for masking, limiter ceiling and loudness moves. Every Apply is one undo step.
- **Mastering Assistant** mode proposes a full master chain (EQ, multiband, saturator, imager, limiter) from the genre target, the platform and the reference(s).
- **Reference upgrades**: multiple references, loudness-matched before power-domain averaging, plus a spectral / dynamics / stereo difference report. References (primary + extras) are saved with named sessions and the autosave in a separate IndexedDB database (`aethermix-pro-references-v13`).
- Heavy analysis runs in a module **Web Worker** (`src/analysis/analysis-worker.js`) with a main-thread fallback.

## Layout

```
index.html                         UI shell
src/
  audio-engine.js                  AudioContext, Track inserts, Aux buses, monitor bus, offline export
  effects.js                       ParametricEQ, Saturator, MultibandCompressor, StereoImager, TruePeakLimiter
  fx-extra.js                      StereoDelay (sync/ping-pong), ConvolutionReverb (generated IR), AuxReturnBus
  metering.js                      BS.1770-4 LUFS, EBU 3342 LRA, 4x true peak, LoudnessHistoryGraph, StereoVectorscope, Spectrum, Waveform
  exporter.js                      Loudness normalization, true-peak verification, 16/24/32-bit WAV, noise-shaped dither, MediaRecorder export
  storage.js                       IndexedDB session + audio + history persistence & autosave
  analysis.js                      DOM-free FFT, 1/3-octave bands, tilt, crest, correlation, LR4 math
  history.js                       Undo/redo with gesture coalescing and transactions
  presets.js                       Factory presets, localStorage user presets, session state
  assistant.js                     Rule-based AI mastering assistant
  reference.js                     Reference comparison, Match EQ, level-matched A/B routed through monitor bus
  worklet-host.js                  AudioWorklet loader, limiter/meter wrappers, fallback
  worklets/limiter-processor.js    3 ms lookahead brickwall limiter (AudioWorklet)
  worklets/meter-processor.js      Live BS.1770-4 & EBU 3342 LRA meter (AudioWorklet)
  ui.js                            Main UI controller, track insert racks, aux buses, export controls
  panels.js                        Wires history, presets, sessions/autosave, assistant and reference panels
  analysis/                        v1.3 Analysis Lab: DSP core, rhythm, whole-file analysis, spectrogram, masking, smart assistant, references, worker
  styles.css                       Dark theme
tests/                             Node unit tests (node --test)
tools/browser-check.mjs            Headless Chrome smoke test (42 checks)
docs/screenshot.png                Latest screenshot of the running app
docs/screenshot-analysis.png       Analysis Lab (spectrogram) screenshot
```

![AetherMix Pro screenshot](docs/screenshot.png)
