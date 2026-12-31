# AURORA • Professional Mixing & Mastering Suite

Browser-native DAW mixer and mastering rack built with the Web Audio API.

This implementation follows the **Non-Negotiable Signal Priority Hierarchy** from `universal_ai_daw_deepmind_audio_research_blueprint.md`:

```
[0] Input Gain Staging & DC Offset Removal
[1] Subtractive Spectral Repair & Masking
[2] Phase & Stereo Alignment (Anti-Comb)
[3] Subtractive & Resonant Tonal EQ
[4] Controlled Harmonic Saturation (Anti-IMD)
[5] Dynamic Range Control (Anti-Pumping)
[6] Mid/Side Spatial Width & Send Reverb
[7] Master Bus Glue & True-Peak Limiting
```

## Features
- Multi-track mixer with per-track processing
- Master chain respecting physical signal priority
- Real-time spectrum, waveform, VU meters, loudness approximation
- Genre presets calibrated for streaming / club / vocal / etc.
- Offline WAV export
- Fully client-side (no uploads)

## Files
- index.html — Application shell
- styles.css — DAW-style dense UI
- js/audio-engine.js — Core graph and priority-aware routing
- js/effects.js — DSP factories
- js/ui.js — Track strips and controls
- Additional advanced modules for analysis, automation, and visualization

Open index.html in a modern browser and drop audio files to begin.
