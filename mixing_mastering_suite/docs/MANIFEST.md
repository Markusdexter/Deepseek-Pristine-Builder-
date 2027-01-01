# Manifest

Every file in the suite with its purpose and line count (v0.4.0). Line counts are wc -l.

## Package modules

| File | Lines | Purpose |
|---|---:|---|
| src/mixing_mastering/__init__.py | 348 | Professional modular Python audio mixing and mastering suite. |
| src/mixing_mastering/__main__.py | 10 | Module entry point for python -m mixing_mastering. |
| src/mixing_mastering/analysis.py | 183 | Spectral, dynamic, and stereo field analysis for mixing and mastering diagnostics. |
| src/mixing_mastering/assistant.py | 282 | Rule-based AI-assisted mastering advisor that generates diagnostics and concrete DSP configs. |
| src/mixing_mastering/batch.py | 281 | Album & batch mastering engine with multiprocessing, album loudness preservation, and CSV/JSON reports. |
| src/mixing_mastering/chain.py | 388 | Mastering chain orchestration, serializable pipeline config, and processing reports. |
| src/mixing_mastering/cli.py | 375 | Command-line interface for the mixing & mastering suite. |
| src/mixing_mastering/closed_loop.py | 247 | Closed-loop mastering controller (B25). |
| src/mixing_mastering/contract.py | 241 | Oracle and contract verification harness for DSP modules (B1: T1-T20 catalogue). |
| src/mixing_mastering/declip.py | 218 | Consistent iterative STFT de-clipping (B9). |
| src/mixing_mastering/delivery.py | 299 | Streaming, broadcast, and physical delivery targets and compliance reports (B4). |
| src/mixing_mastering/dither.py | 205 | High-order psychoacoustic noise-shaped TPDF dithering for 16-bit and 24-bit PCM export. |
| src/mixing_mastering/dynamic_eq.py | 342 | Dynamic Equalizer (envelope-driven bell/shelf bands) and Split-Band / Wideband De-Esser. |
| src/mixing_mastering/dynamics.py | 565 | Dynamics processors: Compressor, Multiband Compressor, Expander/Gate, and True-Peak Limiter. |
| src/mixing_mastering/effects.py | 366 | Audio effects: Freeverb/Schroeder algorithmic reverb, stereo/ping-pong delay, and harmonic saturation. |
| src/mixing_mastering/eq.py | 245 | Parametric multi-band equalizer with minimum-phase IIR and linear-phase FIR modes. |
| src/mixing_mastering/evolution.py | 400 | Evolutionary mastering preset search, persistent TasteMemory, and multitrack mixing assistant. |
| src/mixing_mastering/filters.py | 270 | Biquad filter design (RBJ Audio EQ Cookbook), SOS utilities, and Linkwitz-Riley crossovers. |
| src/mixing_mastering/gui.py | 198 | Optional Tkinter desktop GUI for interactive metering, AI suggestions, and mastering export. |
| src/mixing_mastering/io.py | 223 | Audio file I/O, polyphase resampling, channel conversion, and TPDF dithering. |
| src/mixing_mastering/isp_limiter.py | 280 | ISP-safe lookahead true-peak limiter (B24). |
| src/mixing_mastering/match_eq.py | 184 | Minimum-phase matching EQ (B13). |
| src/mixing_mastering/metering.py | 528 | ITU-R BS.1770-4 / EBU R128 loudness metering, true-peak detection, and spectrum analysis. |
| src/mixing_mastering/mixer.py | 700 | Multitrack mixing engine: automation, pan laws, inserts, aux buses, submix groups, and stem export. |
| src/mixing_mastering/modulation.py | 304 | Studio modulation & spatial effects: Stereo Chorus, Flanger, Allpass Phaser, and Auto-Panner. |
| src/mixing_mastering/plots.py | 250 | Visual mastering and mixing reports using Matplotlib (headless Agg backend with graceful fallback). |
| src/mixing_mastering/presets.py | 714 | Genre-specific mastering presets, target acoustic profiles, and JSON persistence. |
| src/mixing_mastering/pro_tools.py | 335 | Additional pro mixing & mastering DSP tools: Transient Shaper, Oversampled Clipper, |
| src/mixing_mastering/reference.py | 234 | Reference track matching: smoothed spectral EQ curve, stereo width, and LUFS loudness matching. |
| src/mixing_mastering/spectral_repair.py | 312 | Spectral repair & restoration: STFT Wiener denoiser, dynamic resonance suppressor, de-clicker, and de-hummer. |
| src/mixing_mastering/stereo.py | 440 | Stereo imaging, Mid/Side processing, mono-bass, correlation-capped width, phase correlation, and Haas guard. |
| src/mixing_mastering/stft.py | 190 | STFT / WOLA framework for spectral repair (B8). |
| src/mixing_mastering/testsignals.py | 443 | Seeded deterministic test signal pack and SHA-256 manifest utilities (B5). |
| src/mixing_mastering/types.py | 203 | Core audio data structures and exception hierarchy for the mixing & mastering suite. |
| Subtotal | 10803 | |

## Tests

| File | Lines | Purpose |
|---|---:|---|
| tests/test_b19_b21_b22.py | 252 | B19/B21/B22 contract tests: LR4 multiband, mono-bass, capped width, Haas guard. |
| tests/test_chain_reference_cli.py | 155 | Tests for presets, AI-assisted suggestions, reference matching, mastering chain, and CLI. |
| tests/test_closed_loop.py | 74 | B25: closed-loop master. |
| tests/test_contract_t1_t20.py | 379 | Oracle & Contract Test Suite (B1: T1-T20, B2: EBU 3341/3342, B3: 4x/8x True Peak, B4: Delivery, B5: Test Pack). |
| tests/test_dither_batch_plots_evolution.py | 206 | Tests for high-order psychoacoustic dither, batch/album mastering, matplotlib plots, |
| tests/test_dsp_contracts.py | 128 | DSP Contract Invariant Tests: COLA unity gain, identity-at-zero, adversarial signal boundedness, |
| tests/test_dynamic_eq_and_pro_tools.py | 169 | Tests for DynamicEQ, DeEsser (split-band & wideband), TransientShaper, OversampledClipper, |
| tests/test_eq_and_dynamics.py | 135 | Tests for ParametricEQ (IIR & linear-phase FIR), Compressor, Multiband, Gate, and TruePeakLimiter. |
| tests/test_io_and_filters.py | 149 | Tests for core types, audio I/O, resampling, TPDF dither, RBJ biquads, and LR4 crossovers. |
| tests/test_isp_limiter.py | 97 | B24: ISP-safe lookahead true-peak limiter invariants. |
| tests/test_match_eq.py | 60 | B13: minimum-phase matching EQ. |
| tests/test_metering_and_analysis.py | 83 | Tests for ITU-R BS.1770-4 / EBU R128 loudness metering, true peak, and spectral analysis. |
| tests/test_mixer.py | 203 | Comprehensive tests for multitrack MixerEngine, automation, pan laws, aux sends, groups, and stem export. |
| tests/test_signal_audit.py | 164 | Signal audit: bypass/null, silence, DC, determinism, NaN rejection, boundaries. |
| tests/test_spectral_repair_and_modulation.py | 119 | Tests for spectral repair (DeHummer, DeClicker, SpectralDeNoiser, ResonanceSuppressor) |
| tests/test_stereo_and_effects.py | 128 | Tests for stereo M/S imaging, mono-bass, reverb, stereo/ping-pong delay, and saturation. |
| tests/test_stft_declip.py | 104 | B8: STFT framework with COLA check. |
| Subtotal | 2605 | |

## Scripts

| File | Lines | Purpose |
|---|---:|---|
| scripts/benchmark_dsp.py | 51 | Micro-benchmark comparing sample-accurate vs block-accelerated DSP envelope smoothing and chain throughput. |
| scripts/make_test_pack.py | 31 | Generate the reusable seeded test signal pack and SHA-256 manifest. |
| Subtotal | 82 | |

## Documentation

| File | Lines | Purpose |
|---|---:|---|
| docs/BACKLOG.md | 367 | Prioritised backlog B1-B35 derived from the design files. |
| docs/DSP_TAXONOMY.md | 81 | DSP algorithms by chain stage, maths reference and verifying test. |
| docs/MANIFEST.md | 100 | This manifest. |
| docs/RESEARCH.md | 337 | Research notes and corrections from the design files. |
| docs/ROADMAP.md | 10 | Roadmap. |
| docs/SWEEP_REPORT.md | 64 | Findings and fixes of the v0.3.0 debug and redundancy sweep. |
| Subtotal | 959 | |

## Other files

| File | Lines | Purpose |
|---|---:|---|
| .gitignore | 5 | Git ignore rules. |
| CHANGELOG.md | 52 | Release notes. |
| README.md | 72 | User documentation and usage. |
| demo_audio/master_report.json | 222 | Demo asset. |
| demo_audio/test_master.wav | 10728 | Demo asset. |
| demo_audio/test_mix.wav | 10484 | Demo asset. |
| pyproject.toml | 40 | Packaging metadata and pytest configuration. |
| Subtotal | 21603 | |

