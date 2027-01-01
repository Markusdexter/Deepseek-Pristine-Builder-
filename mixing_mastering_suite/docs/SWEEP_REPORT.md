# Sweep Report (v0.3.0)

Full debug and redundancy sweep of src/mixing_mastering/, __main__, scripts/ and tests/.

## Original failure (batch 3 stage 1)

- Symptom: true-peak readings about 12 dB too high (e.g. 11.04 dBTP where <= -0.95 was expected); 17 tests failed.
- Root cause: the new design_true_peak_fir multiplied the Kaiser FIR by the oversampling factor, but scipy.signal.resample_poly already multiplies any user-supplied window by up. The gain was applied twice: x4 (+12.04 dB) at 4x and x8 (+18.06 dB) at 8x.
- Fix: removed the extra scaling (commit bf5494a). 997 Hz at -0.1 dBFS now reads -0.0999 dBTP at 4x and 8x.
- Other stage-1 defects fixed in the same commit: oversampled clipper post-guard hard clip re-introduced aliasing (replaced by constant-gain trim); new tests called APIs that do not exist (remove_dc, tuple unpacking of SOS-returning design_biquad, FilterType.PEAKING, ClipperConfig.mode, AudioBuffer.duration_s); EBU -23 LUFS stereo generator used 10^((-23+0.691)/20) although a stereo 997 Hz sine reads its peak level in LUFS (now 10^(-23/20)); gated sequence too short (edge blocks biased it by -0.41 LU, now 20 s tone); T11 step started at 1 instead of 0; T16 compared different curves; Spotify loud-master rule triggered at -13.9999 LUFS (0.05 LU tolerance added).

## Real errors found and fixed

| # | Where | Problem | Fix |
|---|---|---|---|
| 1 | gui.py render worker | except Exception as exc, then a deferred root.after lambda used exc; Python deletes exc at the end of the except block, so the error dialog raised NameError (ruff F821) | Capture str(exc) before scheduling; callbacks rewritten as named functions |
| 2 | dynamics.py TruePeakLimiter | Final sample-peak guard was a hard clip, which can create harmonics and inter-sample overs | Constant-gain trim when the sample peak exceeds the ceiling |
| 3 | types.py AudioBuffer | NaN/inf samples were accepted; loudness then reported -70 LUFS and NaN fields, and processors propagated NaN | Reject non-finite samples with DSPConfigError |
| 4 | filters.py LinkwitzRileyCrossover | Default crossovers (6-8 kHz) are above Nyquist at 8 kHz, so multiband compressor, stereo imager and the mastering chain raised DSPConfigError | Crossovers at/above 0.45*fs are smoothly mapped into [0.45*fs, 0.49*fs), keeping order; adapt_to_nyquist=False restores strict errors |
| 5 | testsignals.py, scripts/benchmark_dsp.py | Sample counts computed with truncating int() | Use round() |
| 6 | mypy | 9 type errors: indexing db_to_linear union result (3), Tk callbacks returning None inside tuples (5), list vs tuple rect (1) | np.asarray(...), named callbacks, tuple rect |
| 7 | ruff | 17 unused imports, unused variables (exc in gui, anchor_lufs in evolution), imports not at top (tests, __init__), ambiguous name l | Removed/cleaned |

## Redundancy

| Item | Action |
|---|---|
| io.apply_tpdf_dither duplicated the TPDF generation and first-order shaping loop of dither.apply_dither | apply_tpdf_dither is now a thin wrapper delegating to apply_dither (same TPDF definition, variance LSB^2/6) |
| dB conversions | Already centralised in types.db_to_linear / linear_to_db; no local copies found |
| STFT | spectral_repair.py still uses scipy.signal.stft/istft, while stft.py is the new COLA framework; left as is to avoid changing repair output in this sweep (follow-up) |
| Dead code | Unused anchor_lufs computation removed; vulture (min confidence 80) reported nothing else |

## Maths checks

| Item | Result |
|---|---|
| K-weighting | Bilinear-transform design at 48 kHz reproduces the BS.1770-4 table coefficients to 1e-15; other rates use the same prototype. No change needed |
| True peak | Kaiser polyphase 4x/8x interpolator, sample peak included as lower bound, never clamped at 0 dBTP (verified by B3 test) |
| Gating / LRA | Absolute -70 LUFS gate, relative -10 LU gate; LRA uses -20 LU relative gate and 10th/95th percentiles per EBU Tech 3342. Chunked measurement matches whole-file (T19) |
| TPDF | Two uniforms in [-0.5, 0.5] LSB, variance LSB^2/6. Correct |
| Time constants | exp(-1/(tau*fs)), exact one-pole definition; T11 confirms 63.2 % at tau |
| COLA | Periodic Hann, hop N/4, WOLA sum-of-w^2 normalisation; deviation < 1e-6 |

## Hidden caps and clamps

- No React/web code exists in the suite, and no 3600 s duration cap or other duration/length cap was found.
- TruePeakLimiter hard clip: replaced (error 2).
- OversampledClipper post-downsampling hard clip: replaced earlier by constant-gain trim.
- Export clipping in save_audio is controlled by the explicit parameter clip_to_full_scale=True, documented; kept.
- Explicit, documented caps kept: match_eq max_gain_db, reference match EQ boost/cut limits, closed-loop max_gain_db and max_iter, evolution search ranges, stereo width range [0, 2.5] (validated, raises), mixer pan [-1, 1].
- No silent truncation of audio length was found: the signal audit checks that all 27 processors preserve length.

## Performance

- No output-changing optimisation was made. Existing hot loops (envelope smoothing, dither error feedback) already have optional Numba paths; metering uses cumulative sums for block loudness. Follow-up: vectorise per-channel resample_poly calls and the STFT frame loops with sliding_window_view.

## Signal audit

tests/test_signal_audit.py runs 27 processors through stereo, mono, 6-channel, empty, single-sample, short, DC, silence, 8 kHz and 192 kHz inputs, plus determinism, bypass bit-identity, NaN rejection and input-mutation checks (332 tests). All pass.

## Tool status

- ruff check src tests scripts: all checks passed.
- mypy --ignore-missing-imports src: no issues found.
