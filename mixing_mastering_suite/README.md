# Mixing & Mastering Suite (v0.2.0)

A modular, production-ready Python audio mixing, restoration, and mastering suite built on pure **NumPy**, **SciPy**, and **soundfile** DSP (with optional guarded support for **matplotlib**, **numba**, **librosa**, **pedalboard**, and **tkinter**).

Follows the canonical studio signal-chain invariant: **Repair -> Colour -> Dynamics -> Limiting -> Dither** (with ITU-R BS.1770-4 metering strictly in parallel).

## Architecture

```text
src/mixing_mastering/
├── types.py           # AudioBuffer (float64 channel-first), dB utilities, exceptions
├── io.py              # WAV/FLAC/AIFF/OGG I/O, polyphase resampling, dither export
├── dither.py          # High-order psychoacoustic noise-shaped dithering (TPDF, 1st-order, Lipshitz 5th, Wannamaker 9th, Shibata)
├── filters.py         # RBJ Audio EQ Cookbook biquads, SOS cascades, phase-coherent LR4 crossovers
├── eq.py              # Parametric multi-band EQ (minimum-phase IIR + linear-phase FIR, M/S & L/R routing)
├── dynamic_eq.py      # Envelope-driven multi-band DynamicEQ (compress/expand) + Split-Band/Wideband DeEsser
├── dynamics.py        # Compressor (with block/Numba acceleration), MultibandCompressor, ExpanderGate, 4x TruePeakLimiter
├── pro_tools.py       # TransientShaper, OversampledClipper (5 curves), MultibandSaturator, M/S/Tilt/Pultec EQ helpers, A/B & Delta
├── spectral_repair.py # DeHummer (50/60 Hz notch bank), DeClicker, COLA STFT Wiener SpectralDeNoiser, ResonanceSuppressor
├── modulation.py      # StereoChorus, StereoFlanger, StereoPhaser, tempo-synced AutoPanner
├── stereo.py          # M/S encode/decode, stereo width, LR4 mono-bass, MultibandStereoImager, correlation, Haas
├── effects.py         # Freeverb/Schroeder AlgorithmicReverb, Stereo/Ping-Pong Delay (BPM sync), HarmonicExciter
├── metering.py        # ITU-R BS.1770-4 / EBU R128 (LUFS, LRA, 4x True Peak, timeline, goniometer, COLA check)
├── analysis.py        # 7-band spectral balance, centroid, rolloff, tilt, stereo & technical diagnostics
├── assistant.py       # Rule-based AI-assisted mastering advisor + MasteringChainConfig synthesis
├── evolution.py       # Evolutionary preset search tournament, persistent TasteMemory, multitrack mixing assistant
├── reference.py       # Reference track matching (linear-phase & minimum-phase cepstral FIR EQ, width, LUFS)
├── presets.py         # 15 genre presets (pop, rock, edm, hiphop, jazz, classical, lofi, podcast, streaming_neutral, metal, rnb, country, ambient, dnb, acoustic)
├── chain.py           # End-to-end MasteringChain orchestration & canonical stage order validation
├── mixer.py           # Multitrack MixerEngine (breakpoint automation, 4 pan laws, inserts, aux buses, submix groups, stem export, JSON sessions)
├── batch.py           # Multiprocessing album/batch mastering with album-wide relative loudness preservation + CSV/JSON reports
├── plots.py           # Matplotlib headless PNG visual reports (before/after spectrum, loudness timeline, goniometer, EQ, 2x2 dashboard)
├── cli.py             # argparse CLI (master, analyze, meter, match, suggest, presets, batch, mix, evolve, plot, gui)
└── gui.py             # Optional Tkinter desktop GUI (graceful headless fallback)
```

## CLI Usage

```bash
# List all 15 built-in genre presets
mixing-mastering presets list

# Master a single track with Wannamaker 9-tap psychoacoustic noise-shaped dither
mixing-mastering master mix.wav master.wav --preset pop --target-lufs -14.0 --dither wannamaker_9th

# Render a multitrack folder of stems (or MixSession JSON) + export stems
mixing-mastering mix stems_dir/ mixed_master.wav --stems-dir rendered_stems/ --master-preset rock

# Run multitrack frequency-masking & balance assistant
mixing-mastering mix stems_dir/ unused.wav --suggest-only --genre rock

# Batch/album master a directory preserving inter-track relative loudness
mixing-mastering batch album_in/ album_out/ --preset streaming_neutral --album-mode album_peak_lufs --workers 2

# Reference match using causal minimum-phase FIR (zero pre-ringing on drums)
mixing-mastering match mix.wav ref.wav matched.wav --phase-mode minimum

# Run evolutionary preset search with persistent TasteMemory
mixing-mastering evolve mix.wav --genre pop --taste-memory taste.json --export-config evolved.json

# Generate visual PNG reports
mixing-mastering plot master.wav loudness.png --kind loudness
mixing-mastering plot master.wav gonio.png --kind goniometer
mixing-mastering plot mix.wav spec_compare.png --kind spectrum_compare --compare master.wav
```

## Running Tests & Benchmarks

```bash
venv/bin/pytest
venv/bin/python scripts/benchmark_dsp.py
```
