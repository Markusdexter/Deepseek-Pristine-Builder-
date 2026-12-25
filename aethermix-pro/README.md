# AetherMix Pro

Browser-based multi-track mixing and mastering suite using the Web Audio API.

## Status
- Goal: 2500+ lines of modular, industry-leading code
- Incorporating signal hierarchy, BS.1770-inspired metering, parametric EQ, dynamics, spectrum analysis from project blueprints and algorithms docs
- Continuous improvement in progress

## Structure
- index.html — Main UI (dark theme, professional)
- src/ — Modular JS: engine, effects, metering, ui helpers

## Features (building)
- Multi-track add/remove, volume, pan, mute/solo
- Master chain: Parametric EQ, Multiband/Dynamics, True Peak Limiter, Stereo Imager
- Spectrum analyzer + waveform
- LUFS / true-peak metering (approximations + K-weighting concepts)
- Offline export via OfflineAudioContext
- Presets, analysis-based suggestions

Built following the Universal AI DAW blueprint and algorithms/math implementation order in this repo.
