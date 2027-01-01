# Backlog: mixing and mastering suite

Derived from the user design files and commit 84f7dcb (see `docs/RESEARCH.md`). Line estimates are planning figures for implementation plus tests.

**Ordering rule.** Repair → colour → dynamics → limiting → dither, with metering in parallel. Dither runs only on bit-depth reduction, once, at export. Internally the audio stays 32-bit float.
Items are grouped by chain stage. Within a group, P0 comes before P1, and so on.

**Contract-test style** (from FlowDAW `test_contract.py`): every item ships tests that print measured vs expected values with a tolerance, plus a null test (bypass is sample-identical), a mutation test (a deliberately broken coefficient must fail), and a determinism test (same input and seed give identical output).

---

## P0 — Measurement and verification foundation (parallel to the chain)

### B1. Contract / oracle harness and test catalogue  (~450 lines)
- **Target:** `tests/contract/` helpers, `src/mixing_mastering/contract.py` (small, pure helpers only).
- **Source:** commit 84f7dcb `text 2.txt` T1–T20; `LOCKED IN LAW RULES.md` oracle set; FlowDAW contract.
- **API:**
  ```python
  @dataclass(frozen=True)
  class Check: name: str; measured: float; expected: float; tol: float; unit: str
  def check(name, measured, expected, tol, unit="") -> Check
  def null_residual_db(a, b) -> float
  def mutate_and_expect_failure(fn, mutation) -> bool
  ```
- **Tests to adapt:**
  - T1 null/bypass bit-identical.
  - T2 silence in gives silence out, RMS < −120 dBFS.
  - T3 DC offset removed.
  - T4 determinism.
  - T6 impulse response vs `scipy.signal`.
  - T7 log sweep within ±0.1 dB of the analytic response.
  - T8 −3.01 dB at cutoff.
  - T9 low-frequency stability.
  - T10 cutoff clamped below 0.49·fs.
  - T11 step response at 63.2 % after τ.
  - T12 sidechain HPF.
  - T13 ratio.
  - T14 lookahead, no overshoot.
  - T15 ADAA alias rejection ≥ 12 dB.
  - T16 THD+N with oversampling.
  - T17 EBU 3341 −23.0 ± 0.1 LUFS.
  - T18 true peak of a 997 Hz sine.
  - T19 chunk-size independence (offline equivalent of block size).
  - T20 sample-rate independence at 44.1/48/88.2/96 kHz.
- **Invariants:** the harness fails on at least one mutation per module; receipts list every check with measured values.

### B2. Loudness meter compliance audit  (~250 lines)
- **Target:** `metering.py` (tests only if the meter is already correct).
- **Algorithm:** K-weighting per BS.1770 (shelf +3.999 dB at ~1681.97 Hz, Q 0.707; RLB high-pass ~38.13 Hz, Q ~0.500), 400 ms blocks, 75 % overlap, absolute gate −70 LUFS, relative gate −10 LU. LRA per EBU 3342: 3 s short-term, −20 LU relative gate, P95 − P10.
- **Invariants:**
  - 997 Hz 0 dBFS sine on one channel reads −3.01 LKFS ± 0.1.
  - Stereo 997 Hz at −23 dBFS reads −23.0 ± 0.1 LUFS.
  - Gating ignores silence.
  - Chunked processing equals whole-file processing.
- **Note:** generate the EBU 3341 synthetic equivalents if the official WAV files are not available, and say so in the receipt.

### B3. True-peak meter verification and 8× option  (~300 lines)
- **Target:** `metering.py`.
- **Current:** `measure_true_peak_db` uses `scipy.signal.resample_poly`.
- **Algorithm:** polyphase FIR interpolator. 4× for the BS.1770 minimum, 8× for verification. Kaiser-windowed design (β ≈ 8–8.6, 24–32 taps per phase), as in the checkpoint.
- **Invariants:**
  - 997 Hz sine at −0.1 dBFS reads between −0.1 and 0.0 dBTP.
  - A fs/4 sine with 45° phase offset (sample peaks at −3 dB, inter-sample peak at 0 dB) is detected within 0.2 dB at 4×.
  - An fs/4 sine with phase giving the worst 4× under-read is reported, and the 8× reading is ≥ the 4× reading − 0.01 dB.
  - True peak ≥ sample peak − 0.01 dB always.
  - Never clamp the result at 0 dBTP (Pristine Master v5 bug).

### B4. Delivery targets and compliance report  (~300 lines)
- **Target:** new `delivery.py`.
- **API:**
  ```python
  @dataclass(frozen=True)
  class DeliveryTarget: name: str; lufs: float | None; ceiling_dbtp: float; loud_ceiling_dbtp: float | None; source: str
  TARGETS = {"spotify": ..., "apple_music": ..., "youtube": ..., "ebu_r128": ..., "club_cd": ...}
  def compliance_report(buffer, target) -> ComplianceReport   # PASS/FAIL per rule, measured values
  ```
- **Values:**
  - Spotify: −14 LUFS, −1 dBTP, −2 dBTP if louder than −14 (official).
  - Apple Music: −16 LUFS (third-party convention), −1 dBTP.
  - YouTube: about −14 LUFS (measured, not published).
  - EBU R128: −23 LUFS, −1 dBTP.
  - Club/CD: −9 LUFS, −0.3 dBTP (convention).
- **Invariants:** a master at −14.0 LUFS / −1.2 dBTP passes Spotify; −10 LUFS / −1.5 dBTP fails the −2 dBTP loud rule; the report never modifies audio.

### B5. Test signal pack and manifests  (~250 lines)
- **Source:** blueprint line 145 ("Build a Reusable Test Stem Pack") and line 140 (versioned manifests).
- **Target:** `src/mixing_mastering/testsignals.py`, `scripts/make_test_pack.py`.
- **Content:** seeded signals: sine, log sweep, impulse, white/pink noise, percussive loop, harmonic sequence with resonances, evolving noise texture, clipped sine, sine plus clicks, 50/60 Hz hum, DC offset, polarity-flipped stereo, decorrelated stereo.
- **Invariants:** identical output for the same seed; a JSON manifest records parameters, sample rate and SHA-256.

---

## P1 — Repair stage

### B6. Repair-stage integration and DC blocker with pole radius  (~300 lines)
- **Target:** `chain.py` (by the chain owner), `spectral_repair.py` (in progress by the other worker).
- **Algorithm:** DC blocker y[n] = x[n] − x[n−1] + R·y[n−1], with R = 0.995 as a pole radius (checkpoint) or R = 1 − 2πfc/fs. De-click and de-hum first. Polarity/phase check before EQ.
- **Invariants:**
  - R = 0.995 removes DC to below −60 dB after 2 s.
  - Passing 48000 as R is rejected.
  - A 1 kHz sine loses < 0.05 dB.
  - Repair runs before any EQ or saturation (`validate_chain_order`).

### B7. Polarity and phase alignment (GCC-PHAT)  (~300 lines)
- **Source:** checkpoint order "polarity/phase"; workflow matrix GCC-PHAT; blueprint [2].
- **API:** `detect_polarity(buffer) -> PolarityReport`, `estimate_delay_samples(a, b, max_lag) -> int`, `align_channels(buffer)`.
- **Algorithm:** GCC-PHAT cross-correlation for inter-channel or multi-mic delay. Polarity from the sign of the correlation peak. Mono-sum level check.
- **Invariants:**
  - A known delay of 37 samples is recovered exactly.
  - An inverted right channel is flagged, and the mono sum gains > 6 dB after correction.
  - In-phase material is unchanged (null < −120 dBFS).

### B8. Spectral repair: STFT framework with COLA check  (~350 lines)
- **Target:** `spectral_repair.py`.
- **Algorithm:** periodic Hann, N = 2048/4096, hop N/4, WOLA with Σw² normalisation.
- **Invariants:**
  - Identity reconstruction error < −120 dBFS (away from edges).
  - COLA sum deviation < 1e-6 for hop N/4.
  - Parseval check on the FFT.

### B9. De-clipping (consistent iterative STFT)  (~350 lines)
- **Source:** 100-algorithm report; Záviška survey.
- **API:** `detect_clipping(buffer, threshold=None) -> ClipReport`, `declip(buffer, iterations=20) -> AudioBuffer`.
- **Algorithm:**
  1. Detect flat-topped runs at or near the peak.
  2. Iterate: STFT → soft threshold (sparsity) → ISTFT.
  3. Restore reliable samples exactly, and push clipped samples beyond the threshold with the original sign.
- **Invariants:**
  - Unclipped samples change by < −100 dBFS.
  - Restored clipped samples have |x| ≥ c.
  - On a hard-clipped sine, SDR improves by ≥ 6 dB over the clipped input.
  - Clean audio is returned unchanged.

### B10. De-noise refinements  (~300 lines)
- **Target:** `spectral_repair.py` (Wiener de-noise exists).
- **Algorithm:** decision-directed a-priori SNR (α = 0.98), over-subtraction α 1–2 with floor β 0.02–0.1, gain floor ≥ −18 dB, temporal smoothing of gains to avoid musical noise.
- **Invariants:**
  - Stationary noise reduced ≥ 10 dB.
  - Tonal content loss < 1 dB.
  - No gain below the floor.
  - Bypass is identical.

### B11. Codec-artefact / tonal-peak detector  (~250 lines)
- **Source:** SPECTRATH axioms.
- **API:** `detect_tonal_artifacts(buffer, fmin=5000, fmax=18000) -> list[Peak]`.
- **Algorithm:** temporal-median log spectrum, local background ±25 bins, threshold median + α·1.4826·MAD with α ≈ 5, restricted to 5–18 kHz.
- **Invariants:**
  - An injected −40 dBFS tone at 11 kHz in noise is found.
  - Clean pink noise gives no detections in 95 % of runs.
  - Low-frequency musical tones are not flagged.

### B12. Spectral inpainting for dropouts  (~250 lines)
- **API:** `inpaint_dropouts(buffer, mask) -> AudioBuffer`.
- **Algorithm:** interpolate magnitude across missing frames (linear or AR per bin) and advance phase with the estimated instantaneous frequency.
- **Invariants:** a 20 ms dropout in a sustained tone is filled with level error < 1 dB; unmasked regions are unchanged.

---

## P1 — Colour stage

### B13. Minimum-phase matching EQ  (~350 lines)
- **Target:** `reference.py` / `eq.py` (`design_minimum_phase_fir` exists).
- **API:** `match_eq(source, reference, max_gain_db=6.0, smoothing_oct=1/3, phase="minimum") -> MatchEQ`.
- **Algorithm:**
  1. Loudness-match both to within ±0.1 LUFS.
  2. Take the smoothed log-magnitude ratio (1/3-octave), capped at ±6 dB.
  3. Build a minimum-phase FIR by real-cepstrum liftering, or a linear-phase FIR as an option.
- **Invariants:**
  - Matching a signal to itself gives a flat response within 0.1 dB.
  - A known +4 dB shelf is recovered within 0.5 dB.
  - The minimum-phase FIR has all zeros inside the unit circle (checked on the roots or by cepstrum causality).
  - Gain never exceeds the cap.

### B14. Genre / reference target curves  (~200 lines)
- **Source:** `golden-curves.json` (Modern_Electronic −9 LUFS / crest 6.8; Audiophile_Acoustic −14 / 11.5; 24 Bark bands).
- **API:** `load_target_curves(path) -> dict[str, TargetCurve]`, `tonal_distance(buffer, curve) -> float`.
- **Invariants:** JSON round-trip; curves normalised so the distance to themselves is 0; corrections capped at ±3 dB when used as a corridor.

### B15. Tilt EQ and pink-corridor corrective EQ  (~250 lines)
- **API:** `measure_tilt(buffer) -> float` (dB/oct regression), `tilt_eq(buffer, target_slope)`, `corridor_eq(buffer, corridor_db=3.0)`.
- **Invariants:** tilt of pink noise ≈ −3 dB/oct ± 0.3; corrections never exceed the corridor; rollback if the distance does not improve.

### B16. ADAA saturation audit and 4× path  (~300 lines)
- **Target:** `effects.py`, `pro_tools.py`.
- **Algorithm:** first-order ADAA for tanh with the ill-conditioned fallback, half-sample delay compensation, optional 4× oversampling with half-band filters.
- **Invariants:**
  - 5 kHz sine, drive 4: alias energy at 19–24 kHz ≥ 12 dB lower than naive tanh.
  - Small-signal gain is unity for the tanh(gx)/g form.
  - Latency reported and compensated.

### B17. Oversampling utility (half-band polyphase)  (~250 lines)
- **API:** `upsample(x, factor)`, `downsample(x, factor)`, `oversampled(fn, factor)`.
- **Invariants:** round-trip error < −100 dBFS in the passband; imaging and aliasing rejection ≥ 90 dB; latency known.

---

## P1 — Dynamics stage

### B18. Sidechain high-pass and crest-aware release  (~250 lines)
- **Source:** blueprint lines 95–97 (sidechain HPF 90–120 Hz).
- **API:** compressor option `sidechain_hpf_hz: float | None = 100.0`, `release_mode="crest"`.
- **Invariants:**
  - A 50 Hz tone causes less gain reduction than the same level at 1 kHz when the HPF is on.
  - Release floor τ ≥ 2000/f_low ms (2 cycles) to limit low-frequency distortion.
  - Attack/release measured at 63.2 %.

### B19. Multiband compressor on LR4 crossovers  (~350 lines)
- **Status:** DONE in v0.4.0 (`dynamics.MultibandCompressor`, `tests/test_b19_b21_b22.py`).
- **Invariants:**
  - LR4 sum flat within 0.1 dB.
  - Band isolation at one octave from the crossover ≥ 24 dB.
  - With ratio 1:1 the output nulls against the all-pass-filtered input.

### B20. Transient shaper and de-esser placement check  (~200 lines)
- **Invariants:** transient attack boost raises crest factor; de-esser reduces 5–9 kHz sibilance by the set amount while leaving 1 kHz within 0.2 dB.

---

## P1 — Stereo

### B21. Mono-bass and correlation-capped width  (~300 lines)
- **Status:** DONE in v0.4.0 (`stereo.mono_below`, `stereo.width`, `tests/test_b19_b21_b22.py`).
- **API:** `mono_below(buffer, fc=110.0)`, `width(buffer, amount, min_correlation=0.0)`.
- **Algorithm:** LR4 high-pass on the side channel; width scaled back if correlation would drop below the floor.
- **Invariants:**
  - Side energy below fc/2 is attenuated ≥ 20 dB.
  - Mono sum unchanged by side-only processing.
  - Correlation never falls below the floor.
  - M/S round trip null ≤ −140 dBFS.

### B22. Haas widener guard  (~120 lines)
- **Status:** DONE in v0.4.0 (`stereo.haas_guard`, `stereo.haas_widener`, `tests/test_b19_b21_b22.py`).
- **Current:** `stereo.haas_widener` exists, which conflicts with the reject list.
- **Change:** off by default; report mono-sum loss; warn above a threshold. Settings that exceed the limit are blocked or mix-limited.
- **Invariants:** mono-loss reported; disabling it is bit-identical.

### B23. Collision-aware reverb ducking  (~250 lines)
- **Source:** `modular_reverb_collision_prototype.py` (fix the Bark exponent).
- **Invariants:** ducking only where dry and wet overlap; no ducking when one dominates by > 18 dB; gain in (0, 1].

---

## P0 — Limiting stage

### B24. ISP-safe lookahead true-peak limiter  (~450 lines)
- **Algorithm:**
  1. Detect on an oversampled (4×/8×) signal.
  2. Compute the required gain, smooth it with a sliding-minimum over the lookahead window (1–5 ms), then release with dual time constants (fast ~2 ms, slow ~120 ms).
  3. Delay the audio, not the gain.
  4. Iterate: re-measure true peak and trim if over the ceiling plus margin.
- **Invariants:**
  - Output true peak ≤ ceiling + 0.1 dB, measured at 8×.
  - A 0 dBFS step shows no overshoot after the lookahead window.
  - Latency equals the lookahead.
  - Below-ceiling material passes with gain 1.

### B25. Closed-loop master  (~400 lines)
- **Source:** `text 9.txt` line 135.
- **API:** `closed_loop_master(buffer, target, max_iter=6, tol_lu=0.5) -> (AudioBuffer, list[Iteration])`.
- **Algorithm:** measure integrated LUFS, true peak, LRA and mono-sum LUFS. Route the largest error (true peak over ceiling → limiter; LUFS error → gain). Re-render from the original source every time. Stop within tolerance or at max iterations.
- **Invariants:**
  - Converges within tolerance for the test pack, or reports why not.
  - No accumulation of processing across iterations.
  - Deterministic.
  - Every iteration logged with measured values.

---

## P0 — Dither and export

### B26. Dither and noise-shaping verification  (~250 lines)
- **Current:** TPDF plus several shapers exist.
- **Invariants:**
  - TPDF variance = LSB²/6 ± 5 %.
  - TPDF spans ±1 LSB.
  - With a −80 dBFS sine quantised to 16-bit, distortion sidebands are ≥ 10 dB lower with TPDF than without.
  - Noise-shaping NTF matches the coefficients; noise power gain reported.
  - Dither applied once, only when reducing bit depth; 32-bit float export is undithered and identical.
  - Seeded RNG.

### B27. WAV export audit  (~200 lines)
- **Invariants:**
  - 24-bit files are really 24-bit (3 bytes per sample), 16-bit are 16-bit.
  - RIFF chunk sizes match the data length.
  - Round trip of 32-bit float is exact.
  - No clipping on export beyond the ceiling.

---

## P2 — Analysis, assistance and workflow

### B28. CQT and log-frequency analysis  (~300 lines)
- **Algorithm:** f_k = f_min·2^(k/b), window length N_k = Q·fs/f_k, Q = 1/(2^(1/b) − 1). NumPy only (librosa not installed).
- **Invariants:** a tone at f_k peaks in bin k; constant-Q bandwidth ratio within 5 %.

### B29. Masking and Bark analysis  (~300 lines)
- **Algorithm:** 24 Bark bands (Zwicker formula), spreading as an approximation, harsh/masked heuristics (> 4 dB above / < 3 dB below neighbours).
- **Invariants:** 1 kHz maps to about 8.5 Bark; band edges monotonic; labels match injected resonances.

### B30. Translation check  (~250 lines)
- **Source:** workstation environments (Phone, Laptop, Car, Club, Mono, LowVolume).
- **Algorithm:** band-limited playback simulations plus mono fold-down and low-level (equal-loudness) weighting; report loudness and tonal change per environment.
- **Invariants:** mono environment equals the mono sum; analysis only, no change to the master.

### B31. Delta / residual listen and latency compensation  (~200 lines)
- **Invariants:** delta = wet − latency-aligned dry; identical processing gives delta < −120 dBFS.

### B32. Evolutionary / taste search with guardrails  (~350 lines)
- **Current:** tournament and taste memory exist.
- **Add:** bounded parameter search, measured fitness (loudness error, true-peak violation, tonal distance, crest, correlation), seeded RNG, CRC32 preset checksum, guardrail rejection.
- **Invariants:** deterministic for a seed; guardrail violations never selected; taste biases but cannot override guardrails.

### B33. Optional stem separation bridge  (~250 lines)
- **API:** `separate_stems(buffer, model="htdemucs") -> dict[str, AudioBuffer]`.
- **Algorithm:** call Demucs (MIT) if installed; otherwise raise a clear error naming the extra.
- **Invariants:** sum of stems ≈ input within the model's reconstruction error; missing dependency handled cleanly.

### B34. Batch receipts and reports  (~250 lines)
- **Invariants:** every batch item writes a JSON receipt with stage order, measurements before and after, and compliance PASS/FAIL; receipts reproducible.

### B35. GUI metering and spectrogram panels  (~400 lines)
- **Invariants:** meters read the same values as the offline functions; UI never alters processing.

---

## Summary of estimates

| ID | Item | Lines |
| --- | --- | --- |
| B1 | Contract / oracle harness | 450 |
| B2 | Loudness meter compliance | 250 |
| B3 | True-peak verification / 8× | 300 |
| B4 | Delivery targets and compliance | 300 |
| B5 | Test signal pack and manifests | 250 |
| B6 | Repair integration, DC blocker | 300 |
| B7 | Polarity / phase alignment | 300 |
| B8 | STFT repair framework | 350 |
| B9 | De-clipping | 350 |
| B10 | De-noise refinements | 300 |
| B11 | Codec artefact detector | 250 |
| B12 | Spectral inpainting | 250 |
| B13 | Minimum-phase matching EQ | 350 |
| B14 | Genre target curves | 200 |
| B15 | Tilt / corridor EQ | 250 |
| B16 | ADAA saturation audit | 300 |
| B17 | Oversampling utility | 250 |
| B18 | Sidechain HPF, crest release | 250 |
| B19 | Multiband compressor | 350 |
| B20 | Transient / de-esser checks | 200 |
| B21 | Mono-bass, capped width | 300 |
| B22 | Haas guard | 120 |
| B23 | Collision-aware reverb ducking | 250 |
| B24 | ISP-safe limiter | 450 |
| B25 | Closed-loop master | 400 |
| B26 | Dither verification | 250 |
| B27 | WAV export audit | 200 |
| B28 | CQT | 300 |
| B29 | Masking / Bark analysis | 300 |
| B30 | Translation check | 250 |
| B31 | Delta listen | 200 |
| B32 | Evolutionary / taste search | 350 |
| B33 | Stem separation bridge | 250 |
| B34 | Batch receipts | 250 |
| B35 | GUI panels | 400 |
| **Total** | | **10,070** |

Items derived specifically from commit 84f7dcb: B1 (T1–T20 catalogue, oracle set), B5 (test stem pack, manifests), B6 and B7 (checkpoint order: repair, then polarity/phase, DC blocker pole radius), B3 (8× true peak with margin), B18 (sidechain HPF 90–120 Hz), B25 (closed-loop master, re-render from source), B10/B12 (soft masks and inpainting).
