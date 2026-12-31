# AetherMix Pro — Build State

- **Branch**: master (packaged on push-v16)
- **Version**: v1.6.0
- **Last Checkpoint**: v1.6 complete (M1–M6 + browser verification 5da6685)
- **Ledger Tail**: PR-0027
- **Updated**: 2026-12-31T15:10:00+01:00

## Final Verification Status
- **Unit Tests** (node --test tests/*.test.mjs tests/pristine/*.test.mjs): **248 PASS / 0 FAIL / 0 SKIP**
- **Browser Smoke Check** (tools/browser-check.mjs): **101/101 PASS**, **0 console errors**
- **App Line Counts**:
  - Core (`src/*.js src/worklets/*.js styles.css index.html`): **18,913 lines**
  - Full app (all `src/**/*.js`, `styles.css`, `index.html`): **31,606 lines**
  - Full repo code + tests + tools: **38,233 lines**
- **Roadmap Summary** (`docs/ROADMAP.md`): **146 DONE / 0 PARTIAL / 5 PENDING / 5 N/A** (156 items); 35/35 Pristine rules DONE
- **Bundle**: `/workspace/aethermix-pro-v16-bundle.tar.gz` (wrapping `/workspace/aethermix-pro-v16.bundle` from branch `push-v16`)

## Current v1.6 Features
- **Live AudioWorklet DSP Processors**: 18 registered in `DSP_INSERT_TYPES` + live LR4 all-pass phase compensation (#57) & parallel mix on multiband sidechain.
- **Automatic PDC (#89) & BP-2 Alignment**: Real-time & offline bus delay compensation + fractional-sample phase alignment UI (`#pdcPanel`).
- **STFT Spectral Ducking (#91)**: Sidechain-selectable non-destructive spectral ducking UI with live reduction curve (`#spectralDuckingPanel`).
- **Track Restoration (BP-1) & Phase-Vocoder Time/Pitch (#63)**: Non-destructive De-Clip, De-Click, STFT Wiener De-Noise, Time-Stretch (0.5x–2.0x) & Pitch-Shift (-12..+12 st) (`#trackToolsPanel`).
- **Delivery Spec PASS/FAIL Audit & BP-4 Signal Priority Hierarchy Audit**: 6 delivery profiles + 8-stage causal chain validator (`#deliveryAuditPanel`).
- **Studio UX**: Master A/B Snapshot Compare + diff, Keyboard-Shortcut Overlay (`?`/`Esc`), Timeline Markers (`M`) & Zoom (`1x–16x`).
