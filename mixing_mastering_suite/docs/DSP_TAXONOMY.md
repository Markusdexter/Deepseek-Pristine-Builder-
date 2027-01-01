# DSP Taxonomy

Every DSP algorithm in the suite, grouped by chain stage, with its mathematical
reference and the test that verifies it. Test names are pytest node ids.

## Repair

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| DC offset removal (per-channel mean subtraction) | types.py `AudioBuffer.remove_dc_offset` | Mean removal | tests/test_contract_t1_t20.py::test_t3_dc_offset_removed |
| De-hummer (harmonic notch bank, 50/60 Hz) | spectral_repair.py `DeHummer` | RBJ notch biquads, Audio EQ Cookbook | tests/test_spectral_repair_and_modulation.py |
| De-clicker (MAD outlier detection + interpolation) | spectral_repair.py `DeClicker` | Median absolute deviation threshold | tests/test_spectral_repair_and_modulation.py |
| Wiener spectral de-noiser | spectral_repair.py `SpectralDeNoiser` | Wiener gain G = max(1 - N/P, floor), COLA STFT | tests/test_spectral_repair_and_modulation.py |
| Resonance suppressor | spectral_repair.py `ResonanceSuppressor` | Spectral peak vs. smoothed envelope | tests/test_spectral_repair_and_modulation.py |
| STFT / WOLA framework | stft.py `STFTFramework` | Periodic Hann, hop N/4, sum-of-w^2 normalisation, Parseval | tests/test_stft_declip.py::test_periodic_hann_cola_hop_quarter, ::test_identity_reconstruction_below_minus_120_db, ::test_parseval |
| De-clipping | declip.py `declip` | Consistent iterative STFT hard-threshold sparsity (Zaviska survey) | tests/test_stft_declip.py::test_declip_restores_clipped_sine_and_harmonics, ::test_declip_clean_audio_unchanged |
| Expander / gate | dynamics.py `ExpanderGate` | Downward expansion with hold and hysteresis | tests/test_eq_and_dynamics.py |

## Colour

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| RBJ biquads (LP/HP/BP/notch/allpass/peak/shelves) | filters.py `design_biquad` | RBJ Audio EQ Cookbook | tests/test_io_and_filters.py::test_rbj_biquad_responses, tests/test_contract_t1_t20.py::test_t6_impulse_response_vs_scipy, ::test_t7_t8_filter_frequency_response_and_cutoff |
| Parametric EQ (IIR and linear-phase FIR) | eq.py `ParametricEQ` | Cascaded RBJ SOS / FIR design | tests/test_eq_and_dynamics.py |
| LR4 Linkwitz-Riley crossover | filters.py `LinkwitzRileyCrossover` | LR4 = squared Butterworth, allpass-compensated sum | tests/test_io_and_filters.py, tests/test_dsp_contracts.py |
| Dynamic EQ and de-esser | dynamic_eq.py | Envelope-driven band gain, split-band detection | tests/test_dynamic_eq_and_pro_tools.py |
| Harmonic saturation / exciter | effects.py `HarmonicExciter` | Waveshaping curves | tests/test_stereo_and_effects.py |
| Oversampled clipper | pro_tools.py `OversampledClipper` | Polyphase oversampling, hard/tanh/atan/cubic/quintic curves | tests/test_dynamic_eq_and_pro_tools.py, tests/test_contract_t1_t20.py::test_t16_oversampled_clipper_thd_control |
| Multiband saturator | pro_tools.py `MultibandSaturator` | LR4 bands + waveshaping | tests/test_dynamic_eq_and_pro_tools.py |
| Transient shaper | pro_tools.py `TransientShaper` | Fast/slow envelope difference | tests/test_dynamic_eq_and_pro_tools.py |
| Modulation (chorus, flanger, phaser, auto-pan) | modulation.py | Modulated fractional delay, allpass cascade | tests/test_spectral_repair_and_modulation.py |
| Reverb and delay | effects.py `AlgorithmicReverb`, `StereoDelay` | Schroeder/Freeverb comb + allpass | tests/test_stereo_and_effects.py |
| Reference matching EQ | reference.py `match_reference` | Smoothed spectral ratio, linear/minimum-phase FIR | tests/test_dither_batch_plots_evolution.py::test_minimum_phase_reference_matching |
| Minimum-phase matching EQ | match_eq.py `match_eq` | Loudness-matched 1/3-octave ratio, real-cepstrum minimum phase | tests/test_match_eq.py |

## Dynamics

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| Compressor | dynamics.py `Compressor` | One-pole attack/release, soft knee | tests/test_eq_and_dynamics.py, tests/test_contract_t1_t20.py::test_t11_t13_t14_dynamics_step_ratio_and_lookahead |
| Multiband compressor | dynamics.py `MultibandCompressor` | LR4 split, per-band compression, all-pass reconstruction at 1:1 | tests/test_eq_and_dynamics.py, tests/test_b19_b21_b22.py::test_b19_lr4_sum_flat_isolation_and_unity_ratio_null |

## Stereo

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| M/S encode/decode | stereo.py | Energy-preserving 1/sqrt(2) matrix | tests/test_stereo_and_effects.py, tests/test_dsp_contracts.py |
| Stereo width | stereo.py `apply_stereo_width`, `width` | Side scaling in M/S; `width` enforces a correlation floor | tests/test_stereo_and_effects.py, tests/test_b19_b21_b22.py::test_b21_mono_below_width_cap_null_mutation_determinism |
| Mono bass | stereo.py `mono_below`, `mono_below_freq` | LR4 high-pass on Side, Mid unchanged | tests/test_stereo_and_effects.py, tests/test_b19_b21_b22.py::test_b21_mono_below_width_cap_null_mutation_determinism |
| Multiband imager | stereo.py `MultibandStereoImager` | Per-band M/S width | tests/test_stereo_and_effects.py |
| Haas widener | stereo.py `haas_widener`, `haas_guard` | High-band micro-delay, off by default, mono-sum loss guard | tests/test_stereo_and_effects.py::test_multiband_stereo_imager_and_haas, tests/test_b19_b21_b22.py::test_b22_haas_off_by_default_reports_loss_and_guards |
| Phase correlation | stereo.py `phase_correlation` | Normalised L/R cross-correlation | tests/test_stereo_and_effects.py |
| Mixer pan laws | mixer.py | -3 / -4.5 / -6 / 0 dB pan laws | tests/test_mixer.py |

## Limiting

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| Lookahead true-peak limiter | dynamics.py `TruePeakLimiter` | Oversampled detection, sliding max, release; constant-gain final guard | tests/test_eq_and_dynamics.py::test_true_peak_limiter_respects_ceiling |
| ISP-safe lookahead limiter | isp_limiter.py `ISPSafeLimiter` | 4x/8x Kaiser polyphase detection, forward sliding minimum, dual release, iterative verification | tests/test_isp_limiter.py |
| Closed-loop master | closed_loop.py `closed_loop_master` | Largest-error routing, re-render from source | tests/test_closed_loop.py |

## Dither

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| TPDF dither | dither.py `apply_dither` (io.py `apply_tpdf_dither` delegates) | Sum of two uniform [-0.5, 0.5] LSB, variance LSB^2/6 | tests/test_io_and_filters.py::test_tpdf_dither_bounds, tests/test_dither_batch_plots_evolution.py |
| Noise shaping (1st order, Lipshitz 5th, Wannamaker 9th, Shibata) | dither.py | Error feedback, NTF(z) = 1 - sum c_k z^-k | tests/test_dither_batch_plots_evolution.py |

## Metering / analysis

| Algorithm | Module | Maths reference | Verified by |
|---|---|---|---|
| K-weighting | metering.py `design_k_weighting_sos` | ITU-R BS.1770-4 tables at 48 kHz; bilinear transform of the same prototype at other rates | tests/test_contract_t1_t20.py::test_b2_t17_ebu3341_and_ebu3342_conformance, ::test_t19_chunk_size_independence_and_t20_sample_rate_independence |
| Integrated LUFS, gating, LRA | metering.py `measure_loudness` | BS.1770 absolute -70 LUFS and relative -10 LU gates; EBU Tech 3342 LRA (-20 LU relative gate, 10th/95th percentiles) | tests/test_metering_and_analysis.py, tests/test_contract_t1_t20.py::test_b2_t17_ebu3341_and_ebu3342_conformance |
| True peak 4x/8x | metering.py `measure_true_peak_db` | Kaiser polyphase interpolation FIR (24 taps/phase, beta 8.6), never clamped at 0 dBTP | tests/test_contract_t1_t20.py::test_b3_t18_true_peak_4x_8x_and_no_zero_clamp |
| Delivery compliance | delivery.py `compliance_report` | Spotify -14 LUFS / -1 dBTP (-2 dBTP loud masters), EBU R128, labelled conventions | tests/test_contract_t1_t20.py::test_b4_delivery_targets_and_spotify_loud_rule |
| Spectrum / analysis | metering.py, analysis.py | Welch PSD, band energies | tests/test_metering_and_analysis.py |
| Contract harness | contract.py | Measured-vs-expected checks, null residual, mutation checks | tests/test_contract_t1_t20.py |
| Test signals | testsignals.py | Seeded generators, SHA-256 manifest | tests/test_contract_t1_t20.py::test_b5_test_signal_pack_determinism_and_manifest |
| Cross-module signal audit | all processors | Bypass, silence, DC, determinism, NaN rejection, boundaries | tests/test_signal_audit.py |
