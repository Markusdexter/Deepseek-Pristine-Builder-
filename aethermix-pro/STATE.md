# AetherMix Pro — Build State

- **Branch**: master (packaged on push-v18)
- **Version**: v1.8.0
- **Last Checkpoint**: v1.8 complete (QA + M1–M9 + browser-check fixes ad9a080, verified)
- **Ledger Tail**: PR-0035
- **Updated**: 2027-01-01T16:55:00+01:00

## Final Verification Status
- **Unit Tests** (node --test tests/*.test.mjs tests/pristine/*.test.mjs): **289 PASS / 0 FAIL / 0 SKIP**
- **Browser Smoke Check** (tools/browser-check.mjs): **118/118 PASS**, **0 console errors**
- **App Line Counts**:
  - Core (`src/*.js src/worklets/*.js src/*.css index.html`): **22,109 lines**
  - Full app (all `src/**/*.js`, `src/**/*.css`, `index.html`): **35,595 lines**
  - Full repo code + tests + tools: **44,026 lines**
- **Roadmap Summary** (`docs/ROADMAP.md`): **162 DONE / 0 PARTIAL / 0 PENDING / 5 N/A** (167 items); 35/35 Pristine rules DONE
- **Bundle**: `/workspace/aethermix-pro-v18-bundle.tar.gz` (wrapping `/workspace/aethermix-pro-v18.bundle` from branch `push-v18`)

## Current v1.8 Features
- **QA**: removed/replaced AudioWorklet inserts (including dynamic-EQ worklets) are disposed.
- **Sidechain Router (V18-1)**: external sidechain keys into live `specproc` & `mbsidechain`.
- **Album Sequencer (V18-2)**: gaps, equal-power crossfades, Red Book CUE, LUFS balancing.
- **Crossfeed (V18-3)**, **Console Bus (V18-6)**, **Sub Enhancer (V18-7)**, **Stereo Field (V18-9)**: live AudioWorklet inserts.
- **Clip Fades & Beat Grid (V18-4)**: non-destructive fades, crossfades, BPM snapping.
- **`.aethermix` Archive (V18-5)**: CRC-32 verified single-file project export/import with full session restore and rollback.
- **Mastering QC Report (V18-8)**: DC, clips, 6-platform diagnostics.

## Known Limitations
- Album sequencer writes a CUE sheet, not a DDP image.
- `.aethermix` stores WAV audio only (no FLAC).
- Clip fades are applied from the clip-edit panel, not by dragging timeline handles.
