# AetherMix Pro — Pristine DSP & Engineering Specification (v1.3)

**Contract Status**: ACTIVE SPECIFICATION (distilled from `Markusdexter/Deepseek-Pristine-Builder-` reference corpus: `LOCKED IN LAW RULES.md`, `State.md.md`, `golden-curves.json`, `100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md`, `universal_ai_daw_deepmind_audio_research_blueprint.md`, `Lifehacks Deep Laws Rules.md`, `godmode-master-compendium.md`, `ELITE_v2.md`, `FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md`, `spectrath-axioms-verification.md`, `Information.md`, `Relevant Information.md`, `text 7.txt`, `text 8.txt`).

Every feature branch (`v13-eq`, `v13-automation`, `v13-mixer`, `v13-dsp`, `v13-analysis`, `v13-platform`, `v13-pristine`) and the final v1.3 merge **must** conform to this specification.

---

## 1. Hierarchical Tiered DSP Rules (Non-Negotiable, Cumulative)

Tiers are strictly dependency-ordered: **a Tier N rule may never be violated to satisfy a Tier N+1 goal**. Gates are cumulative — Tier 3 cannot pass while Tier 0 or Tier 1 is red.

### Tier 0 — Signal Integrity (Foundation)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **0.1** | Internal format is 32-bit float; nominal level −18 dBFS; bus peak ≤ −6 dBFS before master. | 32-bit float provides ~1500 dB dynamic range; clipping inside float chains is recoverable via gain reduction, whereas fixed-point clipping is permanent. | Inject +12 dBFS sine into float chain, attenuate −12 dB; assert no samples clipped to ±1.0 before attenuation and bit-exact/near-exact (< −120 dBFS residual) recovery. | `src/exporter.js`, `src/audio-engine.js`, `src/pristine-dsp.js` |
| **0.2** | DC blocker before any nonlinear stage; **never** `DCBlocker(sr)`. | Difference equation `y[n] = x[n] - x[n-1] + R * y[n-1]` takes pole radius `R ∈ (0, 1)` (e.g. `0.995`), NOT sample rate. `R = 48000` places a pole outside the unit circle → instant blowup. | Call `DCBlocker(48000)` on 1 kHz sine → assert NaN/Inf within 1 s. Call `DCBlocker(0.995)` on DC+sine → assert DC offset < −60 dB after 2 s. Assert `Saturator` inserts a DC-blocking HPF before its waveshaper. | `src/pristine-dsp.js`, `src/effects.js` (`Saturator`) |
| **0.3** | No unintentional clipping before the intentional clipper/limiter; oversample nonlinearities. | Hard clipping generates infinite harmonics that alias back below Nyquist and cannot be filtered out later. | Compare aliased energy of a clipped 5 kHz sine at 1× vs 4× oversampling; assert 4× aliased energy is strictly lower (≥ 6 dB). | `src/pristine-dsp.js`, `src/effects.js` (`Saturator`), `src/worklets/limiter-processor.js` |
| **0.4** | Mono-sum check on every stereo bus. | `L + R` cancels out-of-phase content; energy loss is `20·log10(cos(φ/2))`. | Compute mono-sum energy loss for in-phase (≈ 0 dB loss), 90° (−3 dB), and inverted (−∞ dB) stereo pairs; assert meter/helper flags phase cancellation when correlation `ρ ≤ 0`. | `src/pristine-dsp.js`, `src/analysis.js` (`stereoCorrelation`), `src/metering.js` (`StereoVectorscope`) |

### Tier 1 — Corrective (Before Creative Processing)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **1.1** | HPF every source that does not need sub: 20–30 Hz on kick/bass/master, 60–100 Hz on vocals. | Sub-20 Hz energy is inaudible on most systems but consumes headroom and skews dynamics/meters. | Measure RMS in 5–20 Hz band before/after 30 Hz HPF; assert ≥ 6 dB reduction with < 1 dB change at 100 Hz+. | `src/effects.js` (`ParametricEQ` Band 0), `src/analysis.js` |
| **1.2** | Fix polarity and phase before EQ. | Minimum-phase EQ cannot fix phase cancellation between correlated sources. | Null test: invert polarity of one of two identical/correlated tracks, sum, assert null (< −100 dBFS); restore polarity and assert +6 dB coherent sum. | `src/audio-engine.js` (`Track` polarity invert — *v13-mixer*), `src/pristine-dsp.js` |
| **1.3** | Narrow cuts before broad boosts. | Minimum-phase cuts are cleaner than boosts; boosts amplify noise and ringing. | Assert in assistant/preset EQ actions that corrective cuts have narrower Q than boosts (`Q_cut > Q_boost`) and single-band boosts stay bounded (≤ 3 dB in conservative/mastering mode, or explicitly capped). | `src/assistant.js`, `src/presets.js`, `src/reference.js` |
| **1.4** | Resonance detection via long-term averaged spectrum (10–30 s), not a single FFT frame. | Single FFT frames are dominated by stochastic variance; long-term Welch/averaged power spectra expose narrow room modes. | Inject a known narrowband sine resonance into pink noise; assert long-term detector identifies its frequency within ±1 bin and Q estimate. | `src/analysis.js` (`averagePowerSpectrum`), *v13-analysis* |

### Tier 2 — Tonal (EQ)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **2.1** | Corrective EQ before compressor; tone-shaping EQ after only if intentional. | Pre-comp EQ prevents unwanted low-end peaks from triggering compressor gain reduction. | Compare `EQ→Comp` vs `Comp→EQ` on 100 Hz + 1 kHz bursts; assert gain-reduction timing/depth differs as predicted. | `src/audio-engine.js` (track inserts & master chain) |
| **2.2** | Use RBJ biquads for musical EQ; use LR4 (cascaded Butterworth) for crossovers. | RBJ bilinear-transform biquads are cheap and stable; LR4 is −6 dB at `fc` per band and sums magnitude-flat. | Sweep `fc` 20 Hz–20 kHz; assert finite RBJ response and LR4 crossover band sum flat within ±0.1 dB. | `src/analysis.js` (`biquadCoefficients`, `lr4SumResponseDb`), `src/effects.js` (`ParametricEQ`, `MultibandCompressor`) |
| **2.3** | Clamp `fc ≤ 0.49·sr` **before** computing `w0 = 2π·fc/sr`. | As `fc → 0.5·sr`, `tan(π·fc/sr) → ∞` and coefficients blow up. At 48 kHz, `0.49·sr = 23520 Hz`. | Call `biquadCoefficients("lowpass", 30000, Math.SQRT1_2, 48000)`; assert all coefficients finite and `|H(23520)| = −3.01 dB ± 0.1 dB`. | `src/analysis.js` (`biquadCoefficients`), `src/effects.js` (`ParametricEQ`) |
| **2.4** | Dynamic EQ for intermittent conflicts; static EQ only for continuous tonal errors. | Dynamic EQ attenuates only when band detector exceeds threshold, preserving timbre during quiet passages. | Feed an intermittent 200 Hz sine burst; assert dynamic EQ applies GR only during bursts while static EQ attenuates continuously. | *v13-eq* (Dynamic EQ bands) |

### Tier 3 — Dynamic (Compression / Limiting)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **3.1** | Attack/release are exponential time constants `τ` (63.2% / 36.8% points): `a = 1 - exp(-1/(τ·sr))`, never `1/(τ·sr)`. | Linear approximation `1/(τ·sr)` has ~50% error for fast attacks (e.g. 1 ms at 48 kHz). | Step input into `OnePoleSmoother(τ, sr)`; measure value at `t = τ`; assert `63.2% ± 0.5%`. | `src/pristine-dsp.js`, `src/worklets/limiter-processor.js`, *v13-dsp* |
| **3.2** | Sidechain HPF at 100–200 Hz on kick→bass / bus compressors. | Sub-bass energy dominates wideband detectors and causes pumping. | Feed kick + bass; assert bass GR in 60–120 Hz is ≥ 3 dB less with sidechain HPF enabled than without. | *v13-dsp* (Sidechain HPF / Bus Compressor) |
| **3.3** | Lookahead limiter must prevent overshoot after the lookahead window. | Forward sliding-minimum or aiming-corrected envelope guarantees gain is in place when the delayed transient arrives. | Feed 0 dBFS / +6 dBFS step into lookahead limiter with −1 dBTP ceiling; assert zero samples exceed ceiling after lookahead window. | `src/worklets/limiter-processor.js`, `src/effects.js` (`TruePeakLimiter`) |
| **3.4** | Parallel compression for upward punch without transient loss; upward compression for transparent quiet-lift. | `out = dry + k·compressed` clamps loud hits in the wet path while raising body; upward compression boosts only below threshold. | Compare transient peak and RMS on percussive signal; assert parallel preserves peak while raising RMS. | *v13-dsp* |
| **3.5** | Soft knee before hard knee for musical material. | Hard knee creates a first-derivative discontinuity in gain slope at threshold; soft knee interpolates smoothly over knee width. | Sweep input level across threshold in 0.5 dB steps; assert continuous gain slope (no abrupt derivative jump). | *v13-dsp* |

### Tier 4 — Harmonic (Saturation / Nonlinearity)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **4.1** | Use ADAA (1st or 2nd order) for any nonlinear waveshaper above 2× drive: `y[n] = (F1(x[n]) - F1(x[n-1])) / (x[n] - x[n-1])` with midpoint fallback `|Δx| < ε`. | Evaluating the antiderivative applies a continuous-time boxcar anti-alias filter across the nonlinearity. | Feed 5 kHz sine at drive 4 into `adaa1Tanh` vs naive `tanh`; assert aliased energy at 19–24 kHz is ≥ 12 dB lower with ADAA1. | `src/pristine-dsp.js`, *v13-dsp* |
| **4.2** | Oversample saturation 4× (or 8× for true-peak-critical) with anti-alias / anti-image FIR filtering. | 4× at 48 kHz raises effective Nyquist to 96 kHz, keeping low-order harmonics out of the audio band. | Measure aliased energy / THD+N of 5 kHz saturated sine at 1× vs 4×; assert 4× improves aliasing by ≥ 6 dB. | `src/pristine-dsp.js`, `src/effects.js` (`Saturator` `oversample="4x"`) |
| **4.3** | Document ADAA1 vs ADAA2 vs trivial saturator amplitude crossover. | ADAA difference quotients amplify numerical noise at very low amplitudes (−60 dBFS). | Sweep −60 to 0 dBFS; log alias-to-signal ratio per mode and document crossover point. | *v13-dsp* |

### Tier 5 — Spatial (Delay / Reverb / Stereo Width)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **5.1** | Early reflections before late reverb tail; deterministic stereo decorrelation. | Early reflections (< 80 ms) establish room size; late diffuse density builds after 100 ms; identical L/R IRs collapse to mono. | Inspect generated reverb IR: assert early reflections arrive < 80 ms, late tail persists > 100 ms, and L/R channels are decorrelated (`|ρ| < 0.3`). | `src/fx-extra.js` (`generateImpulseResponse`, `ConvolutionReverb`) |
| **5.2** | Pre-delay ≥ 20 ms on reverb sends by default to preserve transients. | Direct transient must arrive before the first reflection to avoid smearing attacks. | Assert `ConvolutionReverb` default `predelay >= 0.020` s (20 ms). | `src/fx-extra.js` (`ConvolutionReverb`) |
| **5.3** | Use FDN (orthogonal Hadamard feedback matrix) for smoothly modulatable decay; convolution for static rooms. | FDN parameters are smoothly k-rate modulatable without zipper noise; convolution is optimal for static IRs. | Modulate FDN decay smoothly; assert no clicks/zipper spikes. | *v13-dsp* (FDN Reverb) / `src/fx-extra.js` |
| **5.4** | M/S width: `M=(L+R)/2, S=(L-R)/2, L=M+S, R=M-S`; never allow side gain `G > 2` (+6 dB) without phase check. | `G > 2` on hard-panned content inverts the opposite channel (`R = M - G·S < 0`). | Hard-pan sine left (`L=x, R=0`), apply `G = 2.0` (max clamp); assert right channel is not inverted beyond `-L/2` and `StereoImager.setWidth(3.0)` clamps to `2.0`. | `src/effects.js` (`StereoImager`) |
| **5.5** | Mono the bass below 100–120 Hz on the master bus (HPF on Side channel). | Long low-frequency wavelengths cause severe phase cancellation on mono playback systems. | Feed stereo 60 Hz signal with 90° phase offset; assert mono-sum level in 40–100 Hz is within 1 dB of louder channel after bass-mono. | *v13-dsp* (Master Imager Bass-Mono) |

### Tier 6 — Mastering (Master Bus)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **6.1** | Canonical mastering chain order: `gain staging → EQ → multiband → saturation → stereo imager → limiter → loudness meter`. | Each stage hands a cleaner, more controlled signal to the next; putting EQ/multiband after limiter breaks ceiling guarantees. | Inspect live and offline master graph wiring; assert EQ precedes Multiband, Limiter is the final dynamics stage before output gain/meter, and meter observes post-limiter output. | `src/audio-engine.js` |
| **6.2** | LR4 crossover for multiband; summed bands must be magnitude-flat within ±0.1 dB. | Two cascaded 2nd-order Butterworth filters give −6 dB at `fc` per band and sum to an all-pass with 0 dB magnitude. | Evaluate `lr4SumResponseDb` across 20 Hz–20 kHz; assert `max |dB| ≤ 0.1 dB`. | `src/analysis.js`, `src/effects.js` (`MultibandCompressor`) |
| **6.3** | Multiband compressor: per-band threshold/ratio and selectable sidechain source (`WIDE` / `BAND` / `EXT`). | Independent band detectors prevent sub-bass hits from ducking highs. | Inject 100 Hz burst only; assert only low band GR moves in `BAND` mode. | `src/effects.js`, *v13-dsp* |
| **6.4** | Measure 4× oversampled true peak before limiting/delivery. | Intersample peaks between 48 kHz samples can exceed 0 dBFS even when sample peaks are < 0 dBFS. | Feed 997 Hz sine at −0.1 dBFS into `computeTruePeak4x`; assert `-0.15 ≤ dbTP ≤ 0.0`. Feed 12 kHz π/4-shifted sine at 0 dBFS; assert `dbTP > samplePeakDb`. | `src/metering.js` (`computeTruePeak4x`), `src/worklets/limiter-processor.js` |

### Tier 7 — Delivery (Dither, Loudness, Export)
| ID | Rule | Physics / Math | Red-Test Oracle | AetherMix Modules |
|---|---|---|---|---|
| **7.1** | Dither last, triangular PDF (1 LSB p-p); **noise shaping ONLY legal at `sampleRate ≥ 44100 Hz`**. | TPDF decorrelates quantization distortion; 2nd-order HP noise shaping pushes noise to 15–20 kHz at ≥ 44.1 kHz, but dumps noise into the audible 7–11 kHz band at lower sample rates. | Quantize −80 dBFS sine to 16-bit with/without TPDF → assert distortion sidebands ≥ 10 dB lower with TPDF. Encode at 22050 Hz with `dither: "noise-shaped"` → assert fallback to TPDF (no HF noise-shaping boost). | `src/exporter.js` (`encodeWavArrayBuffer`) |
| **7.2** | True-peak ceiling ≤ −1.0 dBTP; never exceed on delivery. | Lossy streaming codecs (AAC/Opus) add intersample overshoot if ceiling is > −1.0 dBTP. | Run `normalizeAndVerifyBuffer` with `ceilingDb: -1.0` across 10 diverse test signals; assert `truePeakDb ≤ -0.95 dBTP` (within 0.05 dB tolerance, never > −1.0 dBTP after limiting). | `src/exporter.js` (`normalizeAndVerifyBuffer`), `src/worklets/limiter-processor.js` |
| **7.3** | Streaming integrated loudness target −14 ± 1 LUFS (ITU-R BS.1770-4 gated: 400 ms blocks, 75% overlap, −70 LUFS abs gate, −10 LU rel gate). | Platforms normalize to −14 LUFS; over-limiting destroys dynamics without loudness gain. | Measure 1 kHz −23 dBFS stereo sine → assert `-23.0 ± 0.15 LUFS`. Run `normalizeAndVerifyBuffer(..., { targetLUFS: -14, ceilingDb: -1 })` → assert `-14 ± 1 LUFS` and `TP ≤ -1.0 dBTP`. | `src/metering.js` (`LUFSMeter`), `src/exporter.js` |
| **7.4** | Dither strictly after all processing and normalization, immediately before PCM bit-depth reduction; never truncate 16-bit without dither by default. | Any post-dither gain or EQ re-quantizes the signal and destroys the TPDF noise floor. | Verify export pipeline order: offline render → loudness normalize & TP verify → `encodeWavArrayBuffer` (default `dither="tpdf"`, applied last inside PCM writer). | `src/exporter.js`, `src/audio-engine.js` |

---

## 2. Numerical Discipline & Architectural Axioms

From `Lifehacks Deep Laws Rules.md`, `100_Algorithms`, `universal_ai_daw_deepmind_audio_research_blueprint.md`, and `spectrath-axioms-verification.md`:

1. **Kahan Compensated Summation (N.1)**: Long RMS/LUFS accumulations (≥ 10⁶ samples) use Kahan summation or `Float64` accumulators so rounding error stays < 0.01%.
2. **Exact Exponential Smoothing (N.2)**: `a = 1 - exp(-1/(τ·sr))`, never `1/(τ·sr)`.
3. **Float64 Internal State, Float32 Audio Boundary (N.3)**: Compute biquad coefficients and filter state in JS `number` (IEEE-754 f64); cast only at `Float32Array` buffer boundaries.
4. **Denormal Guard (N.4)**: Add `1e-20` (or flush `|x| < 1e-20` to `0`) in recursive IIR/reverb/envelope loops to prevent subnormal CPU spikes.
5. **Determinism (N.5)**: DSP synthesis and IR generation use seeded PRNGs (e.g. LCG), never unseeded `Math.random()`, for reproducible tests.
6. **Separation of Concerns (A.1)**: Pure DSP modules (`src/pristine-dsp.js`, `src/golden-curves.js`, `src/analysis.js`, `src/exporter.js`) must import **zero** DOM, UI, or network symbols so they run identically in Node `node --test` and the browser.
7. **Resilient Degradation (A.2)**: AudioWorklets degrade cleanly to native Web Audio fallbacks when opened over `file://` (with an explicit status badge — never silent equivalence).
8. **Bypass Null-Test Identity (A.3 / Item 100)**: Every effect in `bypass = true` must pass input sample-identically (or latency-aligned identity for lookahead nodes).
9. **CPU-First Zero-Lag Defaults (A.4)**: All real-time audio runs inside `AudioWorklet` or native Web Audio nodes; heavy analysis and offline renders run only on demand or in bounded chunks.

---

## 3. Closed-Loop Mastering Assistant & Golden Curves Spec

From `text 7.txt`, `text 8.txt`, `godmode-master-compendium.md`, and `golden-curves.json`:

1. **Level-Invariant Reference Comparison**: Before computing tonal/EQ delta between mix and reference, normalize both curves over 100 Hz–8 kHz (`normalizeCurve`) so a volume difference is never mistaken for an EQ error (`src/reference.js`, `src/analysis.js`).
2. **24-Band Bark Psychoacoustic Targets (`golden-curves.json`)**:
   - Zwicker & Terhardt warping: `z(f) = 13·atan(0.00076·f) + 3.5·atan((f/7500)²)` (verified: `z(1000) ≈ 8.51 Bark`).
   - Built-in Golden Curve profiles (added alongside the existing 8 genre targets without breaking them):
     - `modern_electronic` (`Modern_Electronic`): `lufs: -9.0`, `crest: 6.8`, `overProcessedThresholdDb: -4.0`, 24-band `barkTarget`.
     - `audiophile_acoustic` (`Audiophile_Acoustic`): `lufs: -14.0`, `crest: 11.5`, `overProcessedThresholdDb: -6.0`, 24-band `barkTarget`.
3. **Closed-Loop Specialist Routing (target for v1.3 final integration)**:
   - Measure mix across loudness, true peak, crest factor, spectral/Bark balance, and stereo correlation.
   - Route the single largest error to one of four bounded specialists (**EQ**, **Dynamics**, **Stereo**, **Loudness**).
   - Apply one bounded edit, re-render offline from source, re-measure, and stop once all dimensions land within tolerance (or max iterations reached). Every step is scored against measured physics, never vibes.

---

## 4. Build-Order Dependency Graph (1–100 Summary)

Do not certify layer N+1 while layer N's oracles are red:
```
[0] 32-bit Float Buffer + Oracle Harness (node --test)
 ├── [1-10]  Math, DCBlocker, Kahan, Smoother, Denormal Guard, dB helpers
 │    ├── [11-20] RBJ Biquads (fc <= 0.49*sr) + LR4 Crossover
 │    │    ├── [21-30] Dynamics (Peak/RMS, τ ballistics, Lookahead, Sidechain HPF)
 │    │    ├── [31-40] Saturation (ADAA1/2, 4x Oversampling, Drive Comp)
 │    │    └── [41-50] Time-Based (Delay, Pre-delay >= 20ms, Reverb/FDN)
 │    └── [51-60] Spatial & Phase (M/S width <= 2x, Bass Mono, Correlation)
 ├── [61-70] Truth Layer (FFT/Hann, BS.1770-4 LUFS, LRA, 4x True Peak, Crest, Bark)
 ├── [71-80] Mastering & Delivery (Chain Order, -1 dBTP, -14 LUFS, TPDF/Noise-Shaped Dither)
 └── [81-100] Architecture & Proof (Worklets, Determinism, Bypass Null-Test, 3x Gate)
```

---

## 5. Evidence Ledger, Checkpoints & Anti-Cheat Contract (Git-Adapted)

Adapted from `State.md.md` for `/workspace/aethermix-pro`:

1. **Evidence or It Did Not Happen**: Every claim (`PASS`, `FIXED`, `DONE`) cites a `file:line`, command, exit code, and output excerpt in `ledger.jsonl`.
2. **Oracle-First (Red → Fix → Green)**: For every failing rule, write the oracle test first, run it to capture the RED failure in `ledger.jsonl`, apply the minimal fix (marked `// v1.3 PRISTINE`), then re-run and log GREEN.
3. **Append-Only Ledger (`ledger.jsonl`)**: One JSON object per line (`entry_id`, `timestamp`, `step`, `status`, `claim`, `command`, `exit_code`, `summary`, `git_commit`). Never rewrite or delete prior lines.
4. **Stage Checkpoints (`STATE.md` + Git Commits)**: Commit after every working milestone and update `STATE.md` with current commit hash, ledger tail entry ID, test counts, and resume point.
5. **Anti-Cheat Forbidden Behaviours**:
   - **Never** weaken, skip, or edit a test threshold to make a failing rule go green.
   - **Never** report a test as passing without running it and capturing its exit code and output.
   - **Never** silently skip a rule — any unimplemented/other-branch rule is explicitly marked `PENDING` in `docs/PRISTINE_AUDIT.md` and `test.skip`ped with reason and target branch.
   - **Never** claim browser compatibility without running `tools/browser-check.mjs` with 0 console errors.
6. **3× Correct Handover Gate**: Before final merge/delivery, run the full test suite 3 consecutive times with zero code changes between runs; all 3 must pass with 0 failures.

---

## 6. Mandatory Merge Gate Checklist for Parallel v1.3 Branches

Before the integrator merges the 6 parallel branches into `master`, each branch must verify:
- **`v13-eq`**: Rule 2.3 (`fc ≤ 0.49·sr` clamp on all interactive/dynamic EQ bands), Rule 2.4 (dynamic EQ intermittent-burst oracle), Rule 1.3 (Q/gain bounds), Rule A.3 (bypass null-test).
- **`v13-automation`**: Rule N.2 (exponential smoothing on automated parameters — no zipper noise), Rule 0.1 (no NaN/Inf on lane evaluation), Rule A.3 (disabled lane = sample-identical).
- **`v13-mixer`**: Rule 0.1 (bus headroom & float32 integrity), Rule 0.4 (mono-sum check on subgroups/master), Rule 1.2 (track polarity flip null-test), Rule 2.1 (pre-comp EQ insert order preserved).
- **`v13-dsp`**: Rule 0.2 (DC blocker before every nonlinear stage, never `DCBlocker(sr)`), Rule 3.1 (`τ` ballistics), Rule 3.2 (sidechain HPF 100–200 Hz), Rule 3.3 (lookahead no overshoot), Rule 3.4/3.5 (parallel/upward & soft-knee continuity), Rule 4.1/4.2/4.3 (ADAA1/4× oversampling), Rule 5.3 (FDN smooth decay), Rule 5.5 (master bass-mono < 100–120 Hz), Rule 6.3 (multiband WIDE/BAND/EXT sidechain).
- **`v13-analysis`**: Rule 1.4 (long-term 10–30 s resonance detection), Rule 6.4 (4× true-peak accuracy), Rule 7.3 (BS.1770-4 LUFS ±0.15 LU), Golden Curves 24-band Bark compatibility, level-invariant reference compare.
- **`v13-platform`**: Rule 7.1 (TPDF dither last, noise shaping gated on `sr ≥ 44100`), Rule 7.2/7.3 (−1 dBTP & −14 LUFS normalization), Rule 7.4 (dither after all processing), Rule A.2 (resilient offline/worker degradation), 0 console errors in `tools/browser-check.mjs`.
