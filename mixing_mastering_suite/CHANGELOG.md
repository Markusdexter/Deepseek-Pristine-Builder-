# Changelog

All notable changes to the Mixing & Mastering Suite will be documented in this file.

## [0.4.0] - 2027-01-01

### Added
- B19 contract coverage for the LR4 multiband compressor: sum flatness within 0.1 dB, band isolation of at least 24 dB one octave from the crossover, and 1:1 reconstruction null against the all-pass sum.
- B21 `mono_below` (LR4 high-pass on Side, default 110 Hz) and `width` with a correlation floor that never lets output correlation fall below the set minimum.
- B22 Haas guard: `haas_widener` is off by default (`mix=0`), reports mono-sum loss, and blocks or limits settings that exceed `max_mono_loss_db`.
- Contract tests in `tests/test_b19_b21_b22.py` with measured-vs-expected values, plus null, mutation, and determinism checks.

## [0.3.0] - 2027-01-01

### Added
- Contract/oracle harness (contract.py), delivery targets and compliance report (delivery.py), seeded test signal pack with SHA-256 manifest (testsignals.py, scripts/make_test_pack.py).
- 4x/8x Kaiser polyphase true-peak verification (verify_true_peak).
- ISP-safe lookahead true-peak limiter (isp_limiter.py, B24) and closed-loop master (closed_loop.py, B25).
- COLA-correct STFT/WOLA framework (stft.py, B8) and consistent iterative STFT de-clipping (declip.py, B9).
- Minimum-phase matching EQ (match_eq.py, B13).
- Cross-module signal audit tests (tests/test_signal_audit.py).
- docs/MANIFEST.md, docs/DSP_TAXONOMY.md, docs/SWEEP_REPORT.md.

### Fixed
- True-peak readings were +12.04 dB (4x) / +18.06 dB (8x) too high because the interpolation FIR was scaled twice.
- Oversampled clipper and true-peak limiter final hard-clip guards replaced by constant-gain trims.
- GUI render-error dialog crashed with NameError because it referenced a deleted exception variable.
- NaN/inf input is now rejected instead of propagating.
- Low sample rates (e.g. 8 kHz) no longer fail in multiband compressor, stereo imager and mastering chain.
- Truncating int() sample-count conversions replaced by round().
- io.apply_tpdf_dither now delegates to dither.apply_dither.
- Ruff and mypy clean.

## [0.2.0] - 2026-12-25

### Added
- **Multitrack Mixing Engine (`mixer.py`)**: Breakpoint `AutomationEnvelope` (linear/smoothstep/hold) for fader & pan automation, 4 studio `PanLaw` curves (-3/-4.5/-6/0 dB), mute/solo-in-place, polarity invert, per-track `TrackInsertChain`, pre/post-fader `AuxSend` & `AuxBus` returns, `SubmixGroup` buses, master bus chain integration, stem export, and full JSON session persistence.
- **Dynamic EQ & De-Esser (`dynamic_eq.py`)**: Sidechain envelope-driven multi-band `DynamicEQ` (compress & expand modes, M/S & L/R routing) and split-band / wideband `DeEsser`.
- **Pro Mastering Tools (`pro_tools.py`)**: Dual-envelope `TransientShaper`, 4x `OversampledClipper` (hard/tanh/atan/cubic/quintic), LR4 `MultibandSaturator`, M/S/Tilt/Pultec EQ builders, `loudness_match_ab`, and `compute_delta_residual`.
- **Spectral Repair (`spectral_repair.py`)**: `DeHummer` (50/60 Hz harmonic notch bank), `DeClicker` (MAD outlier interpolation), COLA STFT Wiener `SpectralDeNoiser`, and narrowband `ResonanceSuppressor`.
- **Modulation Effects (`modulation.py`)**: `StereoChorus`, `StereoFlanger`, `StereoPhaser`, and tempo-synced `AutoPanner`.
- **High-Order Psychoacoustic Dither (`dither.py`, `io.py`)**: Lipshitz 5th-order, Wannamaker 9-tap F-weighted, and Shibata high-frequency noise-shaping error-feedback filters with optional Numba JIT.
- **Album Batch Mastering (`batch.py`)**: Multiprocessing directory mastering with `album_peak_lufs` and `album_average_lufs` relative-level preservation and CSV/JSON summary exports.
- **Visual Reports (`plots.py`)**: Matplotlib headless PNG plots for before/after spectrum, loudness timeline, stereo goniometer, EQ response, and 2x2 mastering dashboard.
- **Evolutionary Search & Mix Assistant (`evolution.py`)**: Persistent `TasteMemory`, deterministic evolutionary preset tournament, and multitrack frequency-masking `suggest_multitrack_mix`.
- **Minimum-Phase Reference Matching (`reference.py`)**: Real-cepstrum / Hilbert minimum-phase FIR factorization alongside linear-phase mode.
- **6 New Genre Presets (`presets.py`)**: `metal`, `rnb`, `country`, `ambient`, `dnb`, `acoustic` (15 total).
- **Performance & Contracts**: Block-accelerated + optional Numba JIT envelope smoothing (`dynamics.py`), `scripts/benchmark_dsp.py`, canonical `Repair -> Colour -> Dynamics -> Limiting -> Dither` chain order validation, and dedicated DSP contract invariant test suite (`tests/test_dsp_contracts.py`).
- **CLI Subcommands (`cli.py`)**: Added `batch`, `mix`, `evolve`, and `plot`.

## [0.1.0] - 2026-12-24
- Initial release with core DSP engine, ITU-R BS.1770-4 metering, 9 genre presets, reference matching, AI advisor, CLI, optional Tkinter GUI, and 34 unit tests.
