# AetherMix Pro — Build State

- **Branch**: master (packaged on push-v17)
- **Version**: v1.7.0
- **Last Checkpoint**: v1.7 complete (M1–M6 + browser verification d550e54)
- **Ledger Tail**: PR-0034
- **Updated**: 2026-12-31T15:30:00+01:00

## Final Verification Status
- **Unit Tests** (node --test tests/*.test.mjs tests/pristine/*.test.mjs): **266 PASS / 0 FAIL / 0 SKIP**
- **Browser Smoke Check** (tools/browser-check.mjs): **107/107 PASS**, **0 console errors**
- **App Line Counts**:
  - Core (`src/*.js src/worklets/*.js index.html`): **20,084 lines**
  - Full app (all `src/**/*.js`, `src/**/*.css`, `index.html`): **33,427 lines**
  - Full repo code + tests + tools: **40,703 lines**
- **Roadmap Summary** (`docs/ROADMAP.md`): **152 DONE / 0 PARTIAL / 5 PENDING / 5 N/A** (162 items); 35/35 Pristine rules DONE
- **Bundle**: `/workspace/aethermix-pro-v17-bundle.tar.gz` (wrapping `/workspace/aethermix-pro-v17.bundle` from branch `push-v17`)

## Current v1.7 Features
- **Live AudioWorklet DSP Processors**: **20 registered** in `DSP_INSERT_TYPES` (added `linphaseeq` #20 Linear-Phase Kaiser FIR EQ and `specproc` #91/#93 Real-Time Ring-Buffered STFT Spectral Ducking & Resonance Suppression, both integrated with Automatic PDC).
- **Interactive EQ Overlay**: Peak-Hold spectrum trace, Pre-EQ ghost spectrum, configurable 0/3/4.5 dB/oct tilt, and live dynamic GR badges.
- **Stem Batch ZIP Export & Loudness-Matched A/B Reference**: Pure-JS PKZIP multi-track WAV stem export with BWF/iXML & manifest + ITU-R BS.1770 LUFS-matched reference auditioning.
- **WebMIDI Controller CC Mapping**: One-click MIDI Learn, channel/Omni routing, virtual CC simulator, and persistence.
- **Master Snapshot Morphing & Genre Calibration**: Continuous A↔B parameter morphing and headroom-safe genre calibration plans.
