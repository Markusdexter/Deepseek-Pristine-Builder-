# AetherMix Pro — Master Doc-Driven Build Roadmap

**Generated**: 2026-12-31  
**Baseline Commit**: `ac3ea37` (v1.3 integrated master: 166 pass / 0 fail / 4 skip unit tests; 77/77 browser checks, 0 console errors; 18,304 core app lines / 24,599 total `src/`+`index.html` lines)  
**Guiding Sources** (`/workspace/aethermix-refs/repo` @ `7493739`):
- `LOCKED IN LAW RULES.md` (Tiers 0–7 + 1–100 Algorithms in Build Order)
- `100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md`
- `golden-curves.json`
- `text 7.txt` & `text 8.txt` (`headroom` closed-loop mastering assistant, `oXygen` level-invariant reference assistant, `master_me`, `audio-forge`)
- `universal_ai_daw_deepmind_audio_research_blueprint.md`
- `ELITE_v2.md`, `State.md.md`, `FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md`, `Lifehacks Deep Laws Rules.md`

Status Legend:
- **DONE** — Implemented and verified by automated unit/browser tests (file + test cited)
- **PARTIAL** — Core exists or partially wired; missing required oracle, mode, or full integration
- **PENDING** — Not yet implemented; queued in build order
- **N/A** — Not applicable to a pure-JS browser Web Audio suite (reason cited)

---

## Part 1 — LOCKED IN LAW RULES (Tiers 0–7 + Numerical Hygiene)

### Tier 0 — Signal Integrity
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **0.1** | Internal format 32-bit float; nominal −18 dBFS; bus peak ≤ −6 dBFS; +12 dBFS recovery | **DONE** | `src/exporter.js`, `tests/pristine/tier0-signal-integrity.test.mjs` |
| **0.2** | DC blocker before nonlinear stages; pole radius `R` (never `DCBlocker(sr)`) | **DONE** | `src/pristine-dsp.js` (`DCBlocker`), `src/effects.js` (`Saturator`), `tests/pristine/tier0-signal-integrity.test.mjs` |
| **0.3** | No clipping before intentional clipper; 4× oversampled clipping reduces aliasing | **DONE** | `src/pristine-dsp.js` (`oversample4xSaturate`), `src/dsp/kernels.js` (`Oversampler`), `tests/pristine/tier0-signal-integrity.test.mjs` |
| **0.4** | Mono-sum check on every bus (energy loss `20 log10 cos(φ/2)`, phase warning) | **DONE** | `src/pristine-dsp.js` (`monoSumCheck`), `src/analysis.js`, `tests/pristine/tier0-signal-integrity.test.mjs` |

### Tier 1 — Corrective
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **1.1** | HPF sources without sub (20–30 Hz kick/bass, 60–100 Hz vocals); ≥ 6 dB 5–20 Hz cut | **DONE** | `src/effects.js`, `src/eq-dsp.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **1.2** | Fix polarity and phase before EQ (per-track polarity invert) | **DONE** | `src/groups.js`, `src/mixer.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **1.3** | Narrow cuts before broad boosts (`Q_cut > Q_boost`, bounded boosts) | **DONE** | `src/assistant.js`, `src/analysis/smart-assistant.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **1.4** | Long-term 10–30 s room resonance detector (frequency + Q vs synthetic sine) | **DONE** | `src/analysis/resonance-detector.js`, `tests/resonance-detector.test.mjs`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |

### Tier 2 — Tonal (EQ)
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **2.1** | Corrective EQ before compressor; tone-shaping EQ after only if intentional | **DONE** | `src/audio-engine.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **2.2** | RBJ biquads for musical EQ; LR4 for crossovers (±0.1 dB flat sum) | **DONE** | `src/eq-dsp.js`, `src/dsp/kernels.js` (`LR4Crossover`), `tests/lr4-crossover.test.mjs`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **2.3** | Clamp `fc <= 0.49 * sr` before `w0` calculation | **DONE** | `src/analysis.js`, `src/eq-dsp.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| **2.4** | Dynamic EQ for intermittent conflicts; static EQ for continuous | **DONE** | `src/dynamic-eq.js`, `src/worklets/dynamic-eq-processor.js`, `tests/eq-v13.test.mjs`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |

### Tier 3 — Dynamic (Compression / Limiting)
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **3.1** | Attack/release are true τ (63% / 37% points) | **DONE** | `src/pristine-dsp.js` (`tauToCoeff`), `src/dsp/kernels.js`, `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **3.2** | Sidechain HPF at 100–200 Hz on kick→bass / glue compressor | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`), `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **3.3** | Lookahead limiter aiming correction (no overshoot after lookahead window) | **DONE** | `src/worklets/limiter-processor.js`, `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **3.4** | Parallel compression vs upward compression (peak preservation + RMS lift) | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`), `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **3.5** | Soft knee continuity before hard knee for musical material | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`), `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |

### Tier 4 — Harmonic (Saturation / Nonlinearity)
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **4.1** | ADAA1 antiderivative anti-aliasing above 2× drive (≥ 12 dB alias reduction) | **DONE** | `src/pristine-dsp.js` (`adaa1Tanh`), `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **4.2** | 4× / 8× oversampled saturation with polyphase FIR (≥ 6 dB / +3 dB improvement) | **DONE** | `src/pristine-dsp.js` (`oversample4xSaturate`), `src/dsp/kernels.js` (`Oversampler`), `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |
| **4.3** | ADAA1 vs ADAA2 vs trivial saturator amplitude crossover sweep (−60 to 0 dBFS) | **DONE** | `src/pristine-dsp.js` (`tanhF2`, `adaa2Tanh`, `Adaa2Saturator`, `measureSaturationCrossoverSweep`), `tests/adaa2-saturation.test.mjs`, `tests/pristine/tier3-4-dynamics-harmonic.test.mjs` |

### Tier 5 — Spatial (Delay / Reverb / Width)
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **5.1** | Early reflections (< 80 ms) before late reverb (> 100 ms); diffusion controlled by `g` | **DONE** | `src/fx-extra.js`, `src/ir-library.js`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **5.2** | Pre-delay ≥ 20 ms on reverb sends to preserve dry transient | **DONE** | `src/fx-extra.js` (`ConvolutionReverb`), `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **5.3** | FDN algorithmic reverb with smooth decay modulation (no zipper noise) | **DONE** | `src/dsp/fdn-reverb.js`, `tests/fdn-reverb.test.mjs`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **5.4** | StereoImager M/S width clamps side gain ≤ 2.0 (+6 dB max) | **DONE** | `src/effects.js` (`StereoImager`), `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **5.5** | Master bass-mono below 100–120 Hz (≥ 18 dB Side suppression at 60 Hz) | **DONE** | `src/dsp/processors.js` (`MidSideKernel`), `tests/pristine/tier5-6-spatial-mastering.test.mjs` |

### Tier 6 — Mastering Chain & Metering
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **6.1** | Master chain order: EQ → Multiband/DSP → Saturation → Limiter → Meter | **DONE** | `src/audio-engine.js`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **6.2** | LR4 multiband crossover flat sum within ±0.1 dB (20 Hz–20 kHz) | **DONE** | `src/effects.js`, `src/dsp/kernels.js`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **6.3** | Multiband compressor selectable sidechain source (`WIDE` / `BAND` / `EXT`) | **DONE** | `src/dsp/multiband-sidechain.js`, `tests/multiband-sidechain.test.mjs`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |
| **6.4** | 4× True Peak meter (−0.1 dBFS 997 Hz sine & intersample peak detection) | **DONE** | `src/metering.js` (`computeTruePeak4x`), `tests/lufs-truepeak.test.mjs`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |

### Tier 7 — Delivery, Golden Curves & Numerical Hygiene
| ID | Rule | Status | Evidence / Notes |
|---|---|---|---|
| **7.1** | TPDF dither last; noise shaping legal only at `sr >= 44100` | **DONE** | `src/exporter.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| **7.2** | True-peak ceiling −1.0 dBTP; never exceed | **DONE** | `src/exporter.js`, `src/worklets/limiter-processor.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| **7.3** | Integrated loudness target −14 LUFS (±1 LUFS) with BS.1770 gating | **DONE** | `src/metering.js`, `src/exporter.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| **7.4** | Dither after all processing, immediately before quantization | **DONE** | `src/exporter.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| **GC** | 24-band Bark psychoacoustic golden curves (`Modern_Electronic`, `Audiophile_Acoustic`) | **DONE** | `src/golden-curves.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| **N.1** | Kahan compensated summation for long accumulations | **DONE** | `src/pristine-dsp.js` (`kahanSum`), `tests/pristine/tier7-delivery-golden.test.mjs` |

---

## Part 2 — 1–100 Algorithms in Build Order (`LOCKED IN LAW RULES.md` Part B)

### 1–10 · Signal Foundations
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 1 | 32-bit float buffer with NaN/Inf guard (±4.0 internal clamp) | **DONE** | `src/dsp/kernels.js` (`sanitize`), `src/pristine-dsp.js` |
| 2 | Explicit sample-rate `sr` parameter (never global) | **DONE** | `src/pristine-dsp.js`, `src/dsp/kernels.js`, `src/eq-dsp.js` |
| 3 | Biquad Transposed Direct Form II (TDF-II) state (`z1, z2`) | **DONE** | `src/dsp/kernels.js` (`Biquad`), `src/eq-dsp.js` |
| 4 | Denormal guard (`1e-20` / flush threshold) | **DONE** | `src/dsp/kernels.js` (`flushDenormal`) |
| 5 | Soft clipper primitives `tanh(x)` & `x/(1+|x|)` | **DONE** | `src/dsp/kernels.js` (`tubeCurve`, `tapeCurve`, `algebraicCurve`) |
| 6 | Antiderivative functions/tables for ADAA (`F1`, `F2`) | **DONE** | `src/pristine-dsp.js` (`tanhF1`, `tanhF2`), `tests/adaa2-saturation.test.mjs` |
| 7 | Power-of-two ring buffer / delay line with bitmask index | **DONE** | `src/dsp/kernels.js` (`IntegerDelay`, `FractionalDelay`) |
| 8 | One-pole smoother `a = 1 - exp(-1/(τ·sr))` | **DONE** | `src/dsp/kernels.js` (`OnePoleSmoother`), `src/pristine-dsp.js` |
| 9 | dB ↔ linear helpers (`10^(dB/20)`, `20·log10(lin)`) | **DONE** | `src/dsp/kernels.js` (`dbToGain`, `gainToDb`), `src/mixer.js` |
| 10 | Oracle harness (node:test chain + spectral delta + null-test) | **DONE** | `tests/helpers.mjs`, `tests/pristine/*.test.mjs` |

### 11–20 · Filters and EQ
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 11 | RBJ biquad core (`a0=1` normalized) | **DONE** | `src/eq-dsp.js`, `src/dsp/kernels.js` |
| 12 | RBJ LPF | **DONE** | `src/eq-dsp.js`, `src/dsp/kernels.js` |
| 13 | RBJ HPF | **DONE** | `src/eq-dsp.js`, `src/dsp/kernels.js` |
| 14 | RBJ Peaking EQ | **DONE** | `src/eq-dsp.js`, `src/dsp/kernels.js` |
| 15 | RBJ Allpass filter | **DONE** | `src/dsp/kernels.js` (`Biquad.allpass`), `src/eq-dsp.js` |
| 16 | Clamp `fc <= 0.49 * sr` | **DONE** | `src/analysis.js`, `src/eq-dsp.js`, `tests/pristine/tier1-2-corrective-tonal.test.mjs` |
| 17 | Q → octave bandwidth conversion `2·asinh(1/(2Q))/ln(2)` | **DONE** | `src/dsp/algorithms-v14.js` (`qToBandwidthOctaves`, `bandwidthOctavesToQ`), `tests/algorithms-v14.test.mjs` |
| 18 | State-Variable Filter (TPT/ZDF SVF) for modulation-safe filtering | **DONE** | `src/dsp/algorithms-v14.js` (`TptSvf`), `tests/algorithms-v14.test.mjs` |
| 19 | LR4 crossover (2 cascaded Butterworth, flat sum) | **DONE** | `src/dsp/kernels.js` (`LR4Crossover`), `tests/lr4-crossover.test.mjs` |
| 20 | Linear-phase FIR filter (windowed-sinc / Kaiser) for mastering/EQ | **DONE** | `src/dsp/algorithms-v14.js` (`designLinearPhaseFir`, `LinearPhaseFir`), `tests/algorithms-v14.test.mjs` |

### 21–30 · Dynamics
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 21 | Peak detector | **DONE** | `src/dsp/kernels.js` (`EnvelopeFollower`) |
| 22 | RMS detector | **DONE** | `src/dsp/kernels.js` (`EnvelopeFollower`) |
| 23 | Peak + RMS hybrid combo detector | **DONE** | `src/dsp/algorithms-v14.js` (`PeakRmsComboDetector`), `tests/algorithms-v14.test.mjs` |
| 24 | τ ↔ coefficient `exp(-1/(τ·sr))` | **DONE** | `src/pristine-dsp.js` (`tauToCoeff`), `src/dsp/kernels.js` |
| 25 | Gain computer with hard & soft knee | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`), `src/dynamic-eq.js` |
| 26 | Asymmetric attack/release ballistics | **DONE** | `src/dsp/kernels.js`, `src/dsp/processors.js` |
| 27 | Lookahead limiter with aiming correction | **DONE** | `src/worklets/limiter-processor.js` |
| 28 | Sidechain HPF (100–200 Hz) | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`) |
| 29 | Parallel compression (dry + compressed mix) | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`) |
| 30 | Upward compression (below-threshold quiet lift) | **DONE** | `src/dsp/processors.js` (`GlueCompressorKernel`) |

### 31–40 · Saturation and Nonlinearity
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 31 | Hard clip (only at 4×+ oversampling or final ceiling) | **DONE** | `src/dsp/processors.js` (`ClipperKernel`) |
| 32 | Soft clip `tanh(g·x)/tanh(g)` & algebraic | **DONE** | `src/dsp/kernels.js`, `src/dsp/processors.js` |
| 33 | Wavefolder (`sin(π·x)` / triangle fold with ADAA) | **DONE** | `src/dsp/modulation-wavefolder.js` (`wavefoldSinAdaa2`, `WavefolderKernel`), live insert `wavefolder`, `tests/wavefolder-chorus.test.mjs` |
| 34 | ADAA1 first-order antiderivative anti-aliasing | **DONE** | `src/pristine-dsp.js` (`adaa1Tanh`) |
| 35 | ADAA2 second-order antiderivative anti-aliasing + crossover | **DONE** | `src/pristine-dsp.js` (`adaa2Tanh`, `Adaa2Saturator`, `measureSaturationCrossoverSweep`), `tests/adaa2-saturation.test.mjs` |
| 36 | 4× / 8× polyphase FIR oversampling (Kaiser β 8) | **DONE** | `src/dsp/kernels.js` (`Oversampler`), `src/pristine-dsp.js` |
| 37 | Anti-alias pre-filter + anti-image post-filter around nonlinearity | **DONE** | `src/dsp/kernels.js` (`Oversampler`), `src/pristine-dsp.js` |
| 38 | Drive compensation (unity small-signal gain `1/g`) | **DONE** | `src/dsp/processors.js` (`TapeKernel`, `ClipperKernel`), `src/pristine-dsp.js` |
| 39 | Even/odd harmonic balance (asymmetric tube vs symmetric tape) | **DONE** | `src/dsp/kernels.js` (`tubeCurve`, `tapeCurve`), `src/effects.js` |
| 40 | Optional −90 dBFS pink thermal noise floor after saturation | **DONE** | `src/dsp/algorithms-v14.js` (`addThermalNoiseFloor`), `tests/algorithms-v14.test.mjs` |

### 41–50 · Time-Based (Delay, Chorus, Reverb)
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 41 | Fractional delay line (linear & cubic Hermite interpolation) | **DONE** | `src/dsp/kernels.js` (`FractionalDelay`) |
| 42 | Feedback delay with one-pole loop LPF | **DONE** | `src/fx-extra.js` (`StereoDelay`) |
| 43 | Chorus / Flanger modulated delay | **DONE** | `src/dsp/modulation-wavefolder.js` (`ChorusFlangerKernel`), live insert `chorus`, `tests/wavefolder-chorus.test.mjs` |
| 44 | Schroeder reverb (4 parallel combs + 2 series allpasses) | **DONE** | `SchroederReverbKernel` + live `schroeder` AudioWorklet insert (`src/dsp/reverbs-alignment-v15.js`, `tests/reverbs-alignment-v15.test.mjs`) |
| 45 | Moorer reverb (early reflections + damped combs) | **DONE** | `MoorerReverbKernel` (pre-delay >= 20 ms, ER < 80 ms, 6 HF-damped combs) + live `moorer` AudioWorklet insert (`src/dsp/reverbs-alignment-v15.js`) |
| 46 | Freeverb (8 combs + 4 allpasses per channel) | **N/A** | Superseded by FDN (#47) + Convolution (#49) per spec recommendation |
| 47 | FDN algorithmic reverb (Hadamard feedback matrix, smooth decay) | **DONE** | `src/dsp/fdn-reverb.js` (`FdnReverbKernel`, `hadamard8`), `tests/fdn-reverb.test.mjs` |
| 48 | Allpass diffusion control (`g = MAXALLPASS * Diffusion/100`) | **DONE** | `src/dsp/fdn-reverb.js` (`MAX_ALLPASS_G`, 4-stage Schroeder allpass diffusers) |
| 49 | Partitioned convolution (Web Audio `ConvolverNode` + IR library) | **DONE** | `src/fx-extra.js` (`ConvolutionReverb`), `src/ir-library.js`, `src/ir-manager.js` |
| 50 | Reverb pre-delay (≥ 20 ms default) | **DONE** | `src/fx-extra.js`, `tests/pristine/tier5-6-spatial-mastering.test.mjs` |

### 51–60 · Spatial, Phase, Mid/Side
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 51 | M/S encode/decode identity | **DONE** | `src/effects.js`, `src/dsp/processors.js` (`MidSideKernel`) |
| 52 | Stereo width control (clamped ≤ 2.0) | **DONE** | `src/effects.js`, `src/dsp/processors.js` |
| 53 | Bass mono (HPF Side at 100–120 Hz) | **DONE** | `src/dsp/processors.js` (`MidSideKernel`) |
| 54 | Stereo correlation meter | **DONE** | `src/analysis.js`, `src/metering.js` |
| 55 | Haas widening (5–30 ms channel delay with comb warning) | **DONE** | `src/dsp/spatial-spectral-v15.js` (`HaasWidenerKernel`), live insert `haas`, `tests/spatial-spectral-v15.test.mjs` |
| 56 | All-pass phase rotation (200–800 Hz) | **DONE** | `src/dsp/spatial-spectral-v15.js` (`AllpassPhaseRotatorKernel`), live insert `phaserot`, `tests/spatial-spectral-v15.test.mjs` |
| 57 | LR4 all-pass phase compensation on bypass/parallel path | **DONE** | `src/dsp/spatial-spectral-v15.js` (`Lr4PhaseCompensatedBlender`), `tests/spatial-spectral-v15.test.mjs` |
| 58 | Stereo decorrelated reverb IRs | **DONE** | `src/ir-library.js`, `src/fx-extra.js` |
| 59 | Documented pan law (−3 dB constant power / −4.5 dB option) | **DONE** | `StereoPannerNode` equal-power (−3 dB center) in `src/audio-engine.js` |
| 60 | Phase meter / Lissajous goniometer | **DONE** | `src/analysis/analysis-panel.js`, `src/panels.js` |

### 61–70 · Analysis and Measurement (Truth Layer)
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 61 | FFT with Hann window, 50% overlap (display) | **DONE** | `src/analysis/dsp-core.js`, `src/analysis/spectrogram.js` |
| 62 | STFT + overlap-add ISTFT (2048–4096 frame, Hann, <-120 dB COLA error) | **DONE** | `src/dsp/spectral-delivery-v14.js` (`stftForward`, `stftInverse`), `tests/spectral-delivery-v14.test.mjs` |
| 63 | Phase vocoder / Griffin-Lim time-stretch | **DONE** | `phaseVocoderTimeStretch` (STFT + Laroche-Dolson identity phase-locking, `src/dsp/repair-vocoder-v15.js`, `tests/repair-vocoder-v15.test.mjs`) |
| 64 | 4× oversampled true-peak meter (Kaiser β 8) | **DONE** | `src/metering.js` (`computeTruePeak4x`), `tests/lufs-truepeak.test.mjs` |
| 65 | BS.1770-4 integrated LUFS (400 ms, 75% overlap, −70/−10 LU gates) | **DONE** | `src/metering.js` (`computeLufs`), `tests/lufs-truepeak.test.mjs` |
| 66 | Short-term LUFS (3 s window) & Momentary (400 ms) | **DONE** | `src/metering.js`, `src/worklets/meter-processor.js` |
| 67 | Crest factor (`20 log10(peak/RMS)`) | **DONE** | `src/analysis.js`, `src/analysis/offline-analysis.js` |
| 68 | PLR (Peak-to-Loudness Ratio = `truePeak - LUFS`) | **DONE** | `src/analysis/offline-analysis.js`, `src/analysis/smart-assistant.js` |
| 69 | Spectral centroid | **DONE** | `src/analysis/offline-analysis.js`, `src/analysis.js` |
| 70 | Per-band correlation vs frequency | **DONE** | `src/analysis/offline-analysis.js`, `src/analysis/masking.js` |

### 71–80 · Mastering and Delivery
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 71 | Mastering chain order (gain → EQ → multiband → saturation → limiter → meter) | **DONE** | `src/audio-engine.js`, `src/dsp/dsp-host.js` |
| 72 | Multiband LR4 crossover + per-band threshold/ratio | **DONE** | `src/effects.js` (`MultibandCompressor`) |
| 73 | Multiband selectable sidechain source (`WIDE` / `BAND` / `EXT`) | **DONE** | `src/dsp/multiband-sidechain.js` (`MultibandSidechainKernel`, `SIDECHAIN_SOURCES`), `tests/multiband-sidechain.test.mjs` |
| 74 | Limiter ceiling −1.0 dBTP + platform targets (−14 LUFS Spotify, etc.) | **DONE** | `src/worklets/limiter-processor.js`, `src/analysis/smart-assistant.js` |
| 75 | Triangular PDF (TPDF) dither at export | **DONE** | `src/exporter.js`, `src/export-worker.js` |
| 76 | Noise-shaped dither (15–20 kHz, ≥ 44.1 kHz only) | **DONE** | `src/exporter.js`, `tests/pristine/tier7-delivery-golden.test.mjs` |
| 77 | 24-bit / 32-bit float / dithered 16-bit WAV export | **DONE** | `src/exporter.js`, `tests/wav.test.mjs` |
| 78 | High-quality Kaiser polyphase FIR resampling (≥ 64 taps/phase) | **DONE** | `src/resample.js`, `tests/platform-export.test.mjs` |
| 79 | BWF / iXML metadata chunk with LUFS & True Peak in exported WAV | **DONE** | `src/dsp/spectral-delivery-v14.js` (`appendBwfAndIxmlChunks`, `readWavLoudnessMetadata`), `tests/spectral-delivery-v14.test.mjs` |
| 80 | Level-invariant A/B loudness matching (LUFS-matched comparison) | **DONE** | `src/reference.js`, `src/analysis/reference-plus.js`, `tests/analysis-assistant-reference.test.mjs` |

### 81–90 · Performance and Architecture
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 81 | Block processing (128-sample Web Audio render quanta) | **DONE** | `src/worklets/*.js`, `src/dsp/processors.js` |
| 82 | Native C++ / WASM SIMD 4-wide vectorization | **N/A** | Pure ES-module browser Web Audio suite (no build step/native toolchain); Web Audio native nodes use browser C++ SIMD |
| 83 | Lock-free / zero-alloc audio callback & worker messaging | **DONE** | `src/worklets/*.js`, `src/analysis/analysis-worker.js`, `src/export-worker.js` |
| 84 | Denormal flush in all recursive states | **DONE** | `src/dsp/kernels.js`, `src/worklets/*.js` |
| 85 | Partitioned convolution for long IRs | **DONE** | Browser native `ConvolverNode` + `src/ir-library.js` |
| 86 | Coefficient caching (recompute only on parameter change) | **DONE** | `src/dsp/kernels.js`, `src/eq-dsp.js` |
| 87 | Full state serialization for preset recall & deterministic replay | **DONE** | `src/presets.js`, `src/storage.js`, `tests/history-presets.test.mjs` |
| 88 | Deterministic PRNG (no `Math.random()` in DSP) | **DONE** | `src/export-worker.js` (`mulberry32`), `src/ir-library.js` |
| 89 | Latency reporting & compensation metadata | **DONE** | `computeChainLatencySamples`, `LatencyCompensator`, & `MasterDspRack.getTotalLatencySamples()` (`src/dsp/reverbs-alignment-v15.js`, `src/dsp/dsp-host.js`) |
| 90 | Offline render parity (same DSP path as real-time) | **DONE** | `src/audio-engine.js`, `src/dsp/dsp-host.js` (`createOfflineMasterDsp`), `tests/v12-features.test.mjs` |

### 91–100 · Advanced / Secret / Experimental
| # | Algorithm | Status | Evidence / Notes |
|---:|---|---|---|
| 91 | Spectral ducking (STFT per-bin sidechain dynamic EQ) | **DONE** | `src/dsp/spatial-spectral-v15.js` (`spectralDucking`), `tests/spatial-spectral-v15.test.mjs` |
| 92 | Transient shaper (fast vs slow envelope, separate attack/sustain) | **DONE** | `src/dsp/processors.js` (`TransientShaperKernel`), `tests/dsp-kernels.test.mjs` |
| 93 | Upward expansion (soft-knee noise gate below threshold) | **DONE** | `src/dsp/spectral-delivery-v14.js` (`UpwardExpanderKernel`), `tests/spectral-delivery-v14.test.mjs` |
| 94 | Multiband upward compression | **DONE** | `src/dsp/multiband-sidechain.js` (`mode: "upward"`), `tests/multiband-sidechain.test.mjs` |
| 95 | Pink-noise mixing reference (Paul Kellet generator + LUFS/peak gate) | **DONE** | `src/dsp/algorithms-v14.js` (`PinkNoiseGenerator`, `checkPinkNoiseCalibrationGate`), `tests/algorithms-v14.test.mjs` |
| 96 | Tilt EQ (1 kHz pivot shelf pair, one-knob tonal balance) | **DONE** | `src/dsp/algorithms-v14.js` (`TiltEqKernel`), `tests/algorithms-v14.test.mjs` |
| 97 | Dynamic resonance suppression (STFT narrow-peak auto-notch) | **DONE** | `src/dsp/spectral-delivery-v14.js` (`suppressDynamicResonances`), `tests/spectral-delivery-v14.test.mjs` |
| 98 | Synthesized IRs from offline FDN → convolution | **DONE** | `src/dsp/fdn-reverb.js` (`synthesizeFdnImpulseResponse`), `tests/fdn-reverb.test.mjs` |
| 99 | Neural amp / compressor model insert | **N/A** | Spec explicitly requires deterministic chain first; neural inference models exceed zero-dependency pure-JS scope |
| 100 | Null-test everything (sample-identical bypass + zero-CPU off) | **DONE** | Universal latency-aligned sample-identical bypass null-test across all 18 `DSP_INSERT_TYPES` (`tests/reverbs-alignment-v15.test.mjs`) |

---

## Part 3 — Closed-Loop Mastering Assistant, Blueprint & Process Specs

| ID | Source | Item | Status | Evidence / Notes |
|---|---|---|---|---|
| **CL-1** | `text 8.txt` (`headroom`), `PRISTINE_SPEC §6` | Closed-loop mastering assistant: measure multi-dimensional physics (LUFS, true peak, LRA, crest, PLR, 24-band Bark / 7-band spectral balance, stereo correlation, bass mono) | **DONE** | `src/analysis/closed-loop-master.js` (`measureMasterState`), `tests/closed-loop-master.test.mjs` |
| **CL-2** | `text 8.txt` (`headroom`), `text 7.txt` (`oXygen`) | Bounded specialist routing (EQ, Dynamics, Stereo, Loudness): route largest error to 1 bounded edit, re-render offline from source, re-measure, stop inside tolerance | **DONE** | `src/analysis/closed-loop-master.js` (`runClosedLoopMaster`, `renderMasterChainOffline`), `tests/closed-loop-master.test.mjs` |
| **CL-3** | `text 7.txt` (`oXygen`), `golden-curves.json` | Level-invariant reference comparison & Golden Curve target modes (`Modern_Electronic`, `Audiophile_Acoustic`, streaming presets, custom reference) | **DONE** | `src/analysis/closed-loop-master.js` (`buildTargetFromReference`, `MASTERING_TARGETS`), `src/analysis/closed-loop-ui.js` |
| **BP-1** | `universal_ai_daw_blueprint.md` | STFT/ISTFT Hann 75% overlap identity (<-120 dBFS error) & spectral repair (de-click / de-clip) | **DONE** | `verifyStftIdentity` (< -120 dBFS), `deClick` (> 25 dB SNR), & `deClip` (C1 cubic Hermite, `src/dsp/repair-vocoder-v15.js`) |
| **BP-2** | `universal_ai_daw_blueprint.md` | Cross-correlation & fractional delay alignment (0.1 sample accuracy) | **DONE** | `estimateSubsampleDelay` + 4-pt Lagrange `alignBufferFractionalDelay` (< 0.1 sample accuracy, `src/dsp/reverbs-alignment-v15.js`) |
| **BP-3** | `universal_ai_daw_blueprint.md` | Neural vocoder / VQ-VAE / Diffusion / Transformer audio synthesis | **N/A** | Requires GPU/PyTorch ML runtime; outside pure-JS browser mixing/mastering suite |
| **EL-1** | `ELITE_v2.md`, `State.md.md` | Red-first tests, 3× Correct Gate, `ledger.jsonl` evidence log, `STATE.md` checkpointing | **DONE** | Active in `ledger.jsonl`, `STATE.md`, `tests/pristine/*.test.mjs` |
| **FL-1** | `FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md` | Browser OS Vault / Agent Envelope / Cloud-off-by-default security protocol | **N/A** | Pertains to Flow Browser OS shell, not AetherMix Pro Web Audio DSP |

---

---

## Part 4 — v1.6 Integration, Delivery Audit & Studio UX (Plus v1.7 Next Targets)

| ID | Source Doc | Description | Status | Evidence |
|---|---|---|---|---|
| **V16-1** | Algo #57, v1.6 Plan | Wire LR4 all-pass phase compensation (#57) & parallel mix into live multiband path | **DONE** | `src/dsp/multiband-sidechain.js`, `src/dsp/dsp-ui.js`, `tests/v16-multiband-phasecomp.test.mjs` |
| **V16-2** | Algo #91, v1.6 Plan | Live STFT spectral ducking (#91) controls with sidechain source selection & reduction curve | **DONE** | `src/dsp/spatial-spectral-v15.js`, `src/dsp/spectral-ducking-ui.js`, `tests/v16-spectral-ducking.test.mjs` |
| **V16-3** | Algo #89, BP-2 | Automatic Plugin Delay Compensation (PDC) across tracks, buses & master + BP-2 sub-sample alignment & null test | **DONE** | `src/pdc.js`, `src/pdc-ui.js`, `src/audio-engine.js`, `src/groups.js`, `tests/v16-pdc.test.mjs` |
| **V16-4** | BP-1, `universal_ai_daw_blueprint.md` | Track Repair (BP-1): De-Clip (C1 Hermite), De-Click (MAD), STFT Wiener De-Noise & non-destructive UI | **DONE** | `src/dsp/repair-vocoder-v15.js`, `src/dsp/track-tools-ui.js`, `tests/v16-track-repair.test.mjs` |
| **V16-5** | Algo #63, Laroche-Dolson 1999 | Phase-Vocoder Clip Time-Stretch & Pitch-Shift (#63) with exact-step cubic Hermite resampling & UI | **DONE** | `src/dsp/repair-vocoder-v15.js`, `src/dsp/track-tools-ui.js`, `tests/v16-time-pitch.test.mjs` |
| **V16-6** | `text 8.txt` (`audio-forge`/`Phantom`) | Delivery Spec Compliance PASS/FAIL Audit (Spotify, Apple Music, YouTube, Broadcast EBU R128, Club, Vinyl) | **DONE** | `src/analysis/delivery-audit.js`, `src/v16-studio-ux.js`, `tests/v16-studio-ux.test.mjs` |
| **V16-7** | `universal_ai_daw_blueprint.md §3` | Signal Priority Hierarchy Audit (BP-4): 8-stage causal order validation & reorder suggestion | **DONE** | `src/analysis/delivery-audit.js`, `src/v16-studio-ux.js`, `tests/v16-studio-ux.test.mjs` |
| **V16-8** | v1.6 UX Polish | Master A/B Snapshot Compare + parameter diff, Keyboard-Shortcut Overlay (`?`/`Esc`), Timeline Markers (`M`) & Zoom (`1x–16x`) | **DONE** | `src/v16-studio-ux-core.js`, `src/v16-studio-ux.js`, `tests/v16-studio-ux.test.mjs` |
| **V17-1** | Algo #20, #89 | Live AudioWorklet Linear-Phase Kaiser FIR EQ insert (`linphaseeq`, #20) integrated directly with Automatic PDC | **DONE** | `src/dsp/linear-phase-eq-v17.js`, `tests/v17-linear-phase-eq.test.mjs` |
| **V17-2** | `text 7.txt` (`oXygen`) | Interactive multi-band Dynamic EQ canvas overlay upgrades (Peak-Hold, Pre-EQ ghost spectrum, configurable tilt, live GR badges) | **DONE** | `src/eq-overlay-helpers.js`, `src/eq-interactive.js`, `tests/v17-eq-overlay.test.mjs` |
| **V17-3** | Algo #91, #93 | Real-time ring-buffered STFT Spectral Ducking & Dynamic Resonance Suppression (`specproc`, #91/#93) in AudioWorklet | **DONE** | `src/dsp/realtime-stft-v17.js`, `tests/v17-realtime-stft.test.mjs` |
| **V17-4** | `text 8.txt` (`audio-forge`) | Multi-track stem batch ZIP export (store-mode PKZIP + manifest) & loudness-matched A/B reference auditioning | **DONE** | `src/stem-batch-export.js`, `src/stem-ref-ui.js`, `tests/v17-stem-ref.test.mjs` |
| **V17-5** | DAW Ergonomics | WebMIDI hardware controller CC mapping with one-click MIDI Learn & virtual CC simulator | **DONE** | `src/midi-cc.js`, `src/midi-ui.js`, `tests/v17-midi-cc.test.mjs` |
| **V17-6** | `text 7.txt` / `text 8.txt` | Continuous Master A/B Snapshot Morphing & Genre-Target Mix-Bus Calibration Assistant | **DONE** | `src/preset-morph.js`, `src/preset-morph-ui.js`, `tests/v17-preset-morph.test.mjs` |
| **V18-1** | DAW Mixing | External-sidechain stereo bus routing for live AudioWorklet `specproc` & `mbsidechain` | **DONE** | `src/sidechain-router.js`, `src/sidechain-ui.js`, `src/dsp/dsp-host.js` (sidechainInput on the insert), `tests/v18-external-sidechain.test.mjs`; browser check V18-1 |
| **V18-2** | Mastering Delivery | DDP / Cue-sheet album sequencing & multi-track gap/fade mastering compiler | **DONE** | `src/album-sequencer.js`, `src/album-sequencer-ui.js` (gaps, equal-power crossfades, Red Book CUE, LUFS balancing); DDP image writing not included (CUE sheet only); `tests/v18-album-sequencer.test.mjs`; browser check V18-2 |
| **V18-3** | Spatial Audio | Binaural HRTF stereo-to-headphones monitoring simulator with crossfeed & room target | **DONE** | `src/dsp/crossfeed-v18.js` (Bauer/Linkwitz crossfeed presets), `tests/v18-crossfeed.test.mjs`; browser check M3/M6/M7/M9 |
| **V18-4** | Audio Editing | Non-destructive clip fades, crossfades & beat-grid snap editing on timeline canvas | **DONE** | `src/clip-editing.js`, `src/clip-editing-ui.js` (panel-driven fades with exact revert, beat-grid snap); `tests/v18-clip-editing.test.mjs`; browser check V18-4 |
| **V18-5** | Collaboration | Portable single-file `.aethermix` project bundle export/import (JSON + embedded FLAC/WAV stems) | **DONE** | `src/project-archive.js`, `src/project-archive-session.js`, `src/project-archive-ui.js` (CRC-32, 32-bit float WAV stems, full session incl. automation, sidechain routes & clip-fade originals, rollback on failure, legacy v1.8 archives readable); WAV only, no FLAC; `tests/v18-project-archive*.test.mjs`; browser archive UI check |
| **V18-6** | Analog Modelling | Analog console / transformer saturation & crosstalk AudioWorklet insert (`consolebus`) | **DONE** | `src/dsp/console-bus-v18.js`, `tests/v18-console-bus.test.mjs`; browser check M3/M6/M7/M9 |
| **V18-7** | Low End | Sub-harmonic bass & psychoacoustic enhancer AudioWorklet insert (`subsynth`) | **DONE** | `src/dsp/sub-enhancer-v18.js`, `tests/v18-sub-enhancer.test.mjs`; browser check M3/M6/M7/M9 |
| **V18-8** | Mastering QC | Mastering QC & mix diagnostics report (DC offset, clips, 6-platform matrix) | **DONE** | `src/qc-report.js`, `src/qc-report-ui.js`, `tests/v18-qc-report.test.mjs`; browser check V18-8 |
| **V18-9** | Spatial / Mid-Side | Stereo field & mid/side mastering processor AudioWorklet insert (`stereofield`) | **DONE** | `src/dsp/stereo-field-v18.js`, `tests/v18-stereo-field.test.mjs`; browser check M3/M6/M7/M9 |
| **V18-QA** | Quality Pass | Dispose removed/replaced AudioWorklet inserts (incl. dynamic-EQ worklet) to stop audio-thread leaks; zero horizontal overflow | **DONE** | `src/audio-engine.js`, `src/dynamic-eq.js`, `src/worklets/dynamic-eq-processor.js`, `tests/v18-qa-leaks.test.mjs`; browser QA checks |
| **V19-1** | Mastering Delivery | Red Book DDP 2.00 image export (DDPID, DDPMS, DDPPQ, 44.1kHz sector-aligned IMAGE.DAT + CHECKSUM.TXT ZIP) alongside CUE sheet | **DONE** | `src/album-sequencer.js`, `src/album-sequencer-ui.js`, `tests/v19-ddp-export.test.mjs`; browser check V19-1 |
| **V19-2** | Collaboration / Codec | Pure-JS RFC 9639 FLAC encoder/decoder (16/24-bit, CRC-8/16, MD5, mid-side, Rice2) & optional FLAC stems in `.aethermix` archives | **DONE** | `src/flac-codec.js`, `src/project-archive.js`, `src/project-archive-session.js`, `src/project-archive-ui.js`, `tests/v19-flac-codec.test.mjs`; browser check V19-2 |
| **V19-3** | Audio Editing | Draggable fade-in/out handles on timeline canvas overlay with curve preview & keyboard arrow control | **DONE** | `src/clip-editing.js`, `src/clip-editing-ui.js`, `tests/v19-timeline-fades.test.mjs`; browser check V19-3 |
| **V19-4** | Quality Pass | v1.8 QA: ARIA regions/live status across all 5 panels & full undo/redo for archive import and sidechain routes | **DONE** | `src/sidechain-router.js`, `src/sidechain-ui.js`, `src/project-archive-session.js`, `tests/v19-v18-qa-undo.test.mjs`; browser check V19-4 |
| **V19-5a** | `godmode-master-compendium.md §2.2` | Chebyshev Polynomial Harmonic Synthesis (`chebyshaper`, T1..T5 with exact ADAA1 antiderivatives & DC blocker) AudioWorklet insert | **DONE** | `src/dsp/cheby-hilbert-v19.js`, `src/dsp/processors.js`, `tests/v19-cheby-hilbert.test.mjs`; browser check V19-5 |
| **V19-5b** | `godmode-master-compendium.md §2.2` | Hilbert Transform Mono-Safe Stereo Widener (`hilbertwide`, 2x4th-order APF quadrature, zero mono cancellation) AudioWorklet insert | **DONE** | `src/dsp/cheby-hilbert-v19.js`, `src/dsp/processors.js`, `tests/v19-cheby-hilbert.test.mjs`; browser check V19-5 |
| **V20-0** | v1.8-fixed Patch Audit | Port verified v1.8-fixed patches: XSS track-name escaping, Closed-Loop live apply, 32-bit float BWF metadata & real export time, real rendered-master delivery audit, stem ZIP bit-depth/normalization WAV headers (kept master's superior v1.9 archive restore) | **DONE** | `src/ui.js`, `src/automation-ui.js`, `src/clip-editing-ui.js`, `src/sidechain-ui.js`, `src/closed-loop-live.js`, `src/dsp/closed-loop-stream.js`, `src/worklets/closed-loop-processor.js`, `src/exporter.js`, `src/analysis/delivery-audit.js`, `src/stem-batch-export.js`, `tests/closed-loop-apply.test.mjs`, `tests/bwf-export-formats.test.mjs`, `tests/v16-delivery-measurements.test.mjs`, `tests/v17-stem-export-regression.test.mjs` |
| **V20-1** | `godmode-master-compendium.md §2.3` | 24-Band Bark Psychoacoustic Analysis with Schroeder Spreading Function & Bricasti-style Sub-80 Hz parallel engine (`sub80bus`) | **DONE** | `src/analysis/bark-psychoacoustics.js`, `src/dsp/processors.js`, `tests/v20-bark-sub80.test.mjs`; browser check V20-1 |
| **V20-2** | `godmode-master-compendium.md §2.4` | Evolutionary CMA-ES Parameter Optimizer for closed-loop mastering | **DONE** | `src/analysis/cmaes-master.js`, `tests/v20-cmaes-master.test.mjs`; browser check V20-2 |
| **V20-3** | `godmode-master-compendium.md §2.4` | Portable 4-Layer `.fmx` Optimization Snapshot export/import (< 15 KB JSON + CRC-32) | **DONE** | `src/fmx-snapshot.js`, `tests/v20-fmx-snapshot.test.mjs`; browser check V20-3 |
| **V20-4** | `spectrath-axioms-verification.md` | Comb & Harmonic Notch Filterbank (`harmnotch`) + Median-MAD narrowband spur detector | **DONE** | `src/dsp/harmonic-notch-v20.js`, `src/dsp/processors.js`, `tests/v20-harmonic-notch.test.mjs`; browser check V20-4 |
| **V20-5** | `godmode-master-compendium.md §5.1` | Headless Audio QA Assertion Helper (`assertNoClipping`, `assertPeak`, `assertFrequency`, `assertLufs`, `assertPhaseCorrelation`, `runAudioQaSuite`) | **DONE** | `src/audio-assert.js`, `tests/v20-audio-assert.test.mjs`; browser check V20-5 |
| **V20-6** | Codec Upgrade | Levinson-Durbin LPC encoding (order 8, 12-bit QLP) in pure-JS RFC 9639 FLAC encoder | **DONE** | `src/flac-codec.js`, `tests/v20-flac-lpc.test.mjs`; browser check V20-6 |
| **V21-1** | Studio UI / Psychoacoustics | Interactive 24-Band Bark Masking Analyzer & CMA-ES Mastering Panel with `.fmx` Snapshot Import/Export UI | **DONE** | `src/analysis/bark-cmaes-ui-core.js`, `src/analysis/bark-cmaes-ui.js`, `tests/v21-bark-cmaes-ui.test.mjs`; browser check V21-1 |
| **V21-2** | AudioWorklet DSP | Automatic Harmonic Spur Auto-Notch Scan Button for `harmnotch` + Live Resonance Suppressor (`specproc` #93) UI wiring | **DONE** | `src/dsp/harmonic-notch-v20.js`, `src/dsp/dsp-ui.js`, `src/dsp/resonance-notch-ui.js`, `tests/v21-auto-notch-resonance.test.mjs`; browser check V21-2 |
| **V21-3** | Codec / Export | Multi-order Adaptive FLAC LPC (orders 4/8/12) + Partitioned Rice2 Coding & Streaming FLAC Export (`encodeFlacStream`) | **DONE** | `src/flac-codec.js`, `tests/v21-flac-adaptive.test.mjs`; browser check V21-3 |
| **V21-4** | Mastering Workflow | Reference-Track Bark Spectral Matching & Loudness-Normalized Blind A/B Test Mode | **DONE** | `src/analysis/bark-ref-match.js`, `src/analysis/bark-ref-match-ui.js`, `tests/v21-bark-ref-blind-ab.test.mjs`; browser check V21-4 |
| **V21-5** | QA / CI | Headless Golden-Audio Regression Suite powered by `src/audio-assert.js` covering all 28 AudioWorklet kernels & export formats | **DONE** | `tests/v21-golden-audio-regression.test.mjs` |
| **V22-1** | Mastering / Spatial | True-Peak Multi-Stem Bus Limiter (`stembuslim`) & Stem-to-Master Headroom Budget Visualizer | **DONE** | `src/dsp/stem-bus-limiter-v22.js`, `src/dsp/headroom-budget-ui.js`, `tests/v22-stem-bus-limiter.test.mjs`; browser check V22-1 |
| **V22-2** | AudioWorklet DSP | Real-Time Dynamic Phase-Alignment & LR4 Sub-Bass Mono Crossover Visualizer on Master Bus | **DONE** | `src/analysis/phase-sub-visualizer.js`, `src/analysis/phase-sub-ui.js`, `tests/v22-phase-sub-visualizer.test.mjs`; browser check V22-2 |
| **V22-3** | Studio Ergonomics | Session Template Library & One-Click Genre Mastering Chain Presets (exported/imported via `.fmx`) | **DONE** | `src/session-templates.js`, `src/session-templates-ui.js`, `tests/v22-session-templates.test.mjs`; browser check V22-3 |
| **V22-4** | Codec / Delivery | Direct Streaming FLAC File Download UI & Automated Delivery Metadata Verifier (BWF + iXML + DDP + FLAC MD5) | **DONE** | `src/delivery-verifier.js`, `src/delivery-verifier-ui.js`, `tests/v22-delivery-verifier.test.mjs`; browser check V22-4 |
| **V22-5** | Analysis / AI | Automated Mix-Readiness Pre-Master Diagnostic Checklist (crest, mud, phase, clipping, tonal tilt, DC) with 1-click fixes | **DONE** | `src/analysis/mix-readiness.js`, `src/analysis/mix-readiness-ui.js`, `tests/v22-mix-readiness.test.mjs`; browser check V22-5 |
| **V22-6** | Reference / QA | Real-Time Dual-Buffer Blind A/B Transport Switching in Reference Panel + Deterministic Live Dynamic EQ Browser Check | **DONE** | `src/analysis/bark-ref-match.js`, `src/analysis/bark-ref-match-ui.js`, `tests/v22-blind-ab-transport.test.mjs`, `tools/browser-check.mjs`; browser check V22-6 |
| **V23-1** | Mastering / Spatial | Mid-Side Dynamic EQ & 24 dB/oct LR4 Band-Split Stereo Imager (`msdynimager`) with Live Goniometer Overlay | **DONE** | `src/dsp/ms-dyn-imager-v23.js`, `src/dsp/ms-imager-ui.js`, `tests/v23-ms-dyn-imager.test.mjs`; browser check V23-1 |
| **V23-2** | AudioWorklet DSP | Zero-Latency / Low-Latency Live Monitoring Mode Toggle (auto-bypass high-latency FIR/STFT inserts with exact restore) | **DONE** | `src/low-latency-mode.js`, `src/low-latency-ui.js`, `tests/v23-low-latency-mode.test.mjs`; browser check V23-2 |
| **V23-3** | Delivery / Mastering | Multi-Platform Batch Master Renderer (Spotify -14, Apple -16, Club -8.5, EBU -23 WAV/FLAC ZIP with exact BS.1770 & 4x TP ceilings) | **DONE** | `src/multi-platform-batch.js`, `src/multi-platform-batch-ui.js`, `tests/v23-multi-platform-batch.test.mjs`; browser check V23-3 |
| **V23-4** | Analysis / Psychoacoustics | Loudness-Normalized 3-Way A/B/C Master Chain Comparator with Integrated 24-Band Bark Spectral Diff | **DONE** | `src/analysis/abc-comparator.js`, `src/analysis/abc-comparator-ui.js`, `tests/v23-abc-comparator.test.mjs`; browser check V23-4 |
| **V23-5** | Ergonomics / Accessibility | Full Keyboard Studio Navigation (`Alt+0..3`, `Alt+[/]`) & Collapsible Rack Workspace Presets (Mix / Master / QC / All) | **DONE** | `src/workspace-presets.js`, `src/workspace-presets-ui.js`, `tests/v23-workspace-presets.test.mjs`; browser check V23-5 |
| **V23-6** | Concurrency / Long-Form | ES Module Web Worker offload for streaming FLAC & batch renders (progress + cancellation) + 36-bit > 1 hr (61-min) FLAC verification | **DONE** | `src/workers/export-worker.js`, `src/workers/export-worker-client.js`, `src/flac-codec.js`, `tests/v23-worker-longform-export.test.mjs`; browser check V23-3+M6 |
| **V24-1** | Codec / Streaming | Streaming Worker MD5 Finalization & Direct OPFS / File System Access API Chunked Disk Writer for Multi-Hour FLAC/WAV Exports | **PENDING** | Queued for v2.4 |
| **V24-2** | Mastering / Spatial | Dynamic Transient-Aware Limiter & Parallel Bus Saturation Matrix on Master Rack | **PENDING** | Queued for v2.4 |
| **V24-3** | Analysis / AI | Automated Track-Level Stem Separation Diagnostics & Vocal/Bass/Drum Balance Target Meter | **PENDING** | Queued for v2.4 |
| **V24-4** | Delivery / Compliance | Streaming Platform Codec Preview Simulator (AAC-LC / Opus / MP3 perceptual lossy auditioning with true-peak delta readout) | **PENDING** | Queued for v2.4 |
| **V24-5** | Collaboration / Versioning | Session Diff & Project Snapshot History Browser (compare `.fmx` / `.aethermix` revisions & cherry-pick track chains) | **DONE** | Shipped in v2.4 (`src/session-diff.js`, `src/session-diff-ui.js`) |
| **V24-6** | QA / Metering Audit | Full Codebase Boundary, Sample-Rate (8k–384k) & BS.1770/True-Peak Math Audit Sweep | **DONE** | Shipped in v2.4 (`docs/AUDIT-v2.4.md`, `tests/v24-audit-regressions.test.mjs`) |

### Next 5 Targets (Queued for v2.5)
| ID | Area | Feature | Status | Notes |
|---|---|---|---|---|
| **V25-1** | Mastering / Dynamics | True-Peak Lookahead Multiband Mastering Limiter (4-band LR4 linked/unlinked limiting + ISP guard) | **DONE** | Shipped in v2.5 (`src/dsp/multiband-limiter-v25.js`, `src/dsp/multiband-limiter-ui.js`, 31st kernel `mblimiter`) |
| **V25-2** | Delivery / Export | Streaming RF64 / W64 (> 4 GB) WAV Writer & Multi-Channel 5.1 Surround Export | **DONE** | Shipped in v2.5 (`src/rf64-wav.js`, `src/rf64-export-ui.js`, automatic RF64 fallback in `src/exporter.js`) |
| **V25-3** | Analysis / QA | Automated Mix-Bus Translation Simulator (Car, Phone, Club PA, Studio Nearfield, Earbuds IR/EQ profiles) | **DONE** | Shipped in v2.5 (`src/analysis/translation-sim.js`, `src/analysis/translation-sim-ui.js`) |
| **V25-4** | Mixing / Automation | Tempo-Synced LFO & Envelope Follower Modulation Matrix for Any Insert Parameter | **DONE** | Shipped in v2.5 (`src/dsp/modulation-matrix.js`, `src/dsp/modulation-matrix-ui.js`) |
| **V25-5** | Workflow / UX | Project Stems Auto-Coloring, Track Grouping Presets & Cue-Marker Export (CSV / Reaper / Pro Tools) | **DONE** | Shipped in v2.5 (`src/stem-organizer.js`, `src/stem-organizer-ui.js`) |
| **V25-6** | Performance / Engine | Hot-Path Performance Pass (FFT/Hann/Schroeder/Spectrum LUT caching, fused K-weight live meter, branchless TP4x interior) | **DONE** | Shipped in v2.5 (`src/analysis.js`, `src/analysis/bark-psychoacoustics.js`, `src/metering.js`, `tests/v25-perf-pass.test.mjs`) |

### Next 5 Targets (Queued for v2.6)
| ID | Area | Feature | Status | Notes |
|---|---|---|---|---|
| **V26-1** | Mastering / Spatial | Binaural 5.1 / 7.1.4 Virtual Room & Head-Tracked HRTF Monitor Renderer | **DONE** | Shipped in v2.6 (`src/dsp/binaural-hrtf-v26.js`, `src/dsp/binaural-hrtf-ui.js`) |
| **V26-2** | Delivery / Codec | Pure-JS Broadcast ADM BWF (`axml` / `chna`) Spatial Metadata Writer & Verifier | **DONE** | Shipped in v2.6 (`src/adm-bwf.js`, `src/adm-bwf-ui.js`) |
| **V26-3** | EQ / Analysis | Real-Time Dynamic De-Masking Auto-EQ (live 2-track Bark collision ducking between Vocal & Instrument buses) | **DONE** | Shipped in v2.6 (`src/dsp/demasking-autoeq.js`, `src/dsp/demasking-autoeq-ui.js`) |
| **V26-4** | Mixing / Workflow | Multi-Take Comping Lanes & Crossfaded Swipe-Comp Region Editor | **DONE** | Shipped in v2.6 (`src/comping-lanes.js`, `src/comping-lanes-ui.js`) |
| **V26-5** | QA / Automation | Headless CLI Batch Mastering Runner (Node script executing `.fmx` chains + multi-platform RF64/FLAC renders + QC JSON) | **DONE** | Shipped in v2.6 (`tools/aethermix-cli.mjs`, `tests/v26-cli-runner.test.mjs`) |
| **V26-6** | Performance / Engine | Hot-Path Performance Pass 2 (Packed N/2 Real-FFT Bark, branchless mirrored worklet TP ring, WeakMap waveform mipmap cache) | **DONE** | Shipped in v2.6 (`src/analysis/bark-psychoacoustics.js`, `src/worklets/meter-processor.js`, `src/metering.js`, `tests/v26-perf-pass2.test.mjs`) |

### Next 5 Targets (Queued for v2.7)
| ID | Area | Feature | Status | Notes |
|---|---|---|---|---|
| **V27-1** | Analysis / DSP | Polyphonic Chord & Key/Scale Progression Detector with Harmonic Mix-Clash Warnings | **PENDING** | Queued for v2.7 |
| **V27-2** | Repair / Mastering | Spectral De-Reverb & Room-Tail Suppressor (WPE/STFT late-reflection attenuation) | **PENDING** | Queued for v2.7 |
| **V27-3** | Mastering / Spatial | Loudness-Normalized Spatial Object Panner (3D Azimuth/Elevation trajectory automation -> ADM BWF) | **PENDING** | Queued for v2.7 |
| **V27-4** | Delivery / Codec | Pure-JS Broadcast Loudness Compliance Auto-Fixer (EBU R128 / ATSC A/85 / ARIB TR-B32 / OP-59) | **PENDING** | Queued for v2.7 |
| **V27-5** | Workflow / UX | Interactive Mix Notes, Time-Stamped Client Review Comments & Shareable JSON Review Pack | **PENDING** | Queued for v2.7 |

---

## Summary Counts

| Section | DONE | PARTIAL | PENDING | N/A | Total |
|---|---:|---:|---:|---:|---:|
| Part 1 — LOCKED IN LAW Rules (Tiers 0–7 + GC + N.1) | 35 | 0 | 0 | 0 | 35 |
| Part 2 — 1–100 Algorithms in Build Order | 97 | 0 | 0 | 3 | 100 |
| Part 3 — Closed-Loop Assistant, Blueprint & Process | 6 | 0 | 0 | 2 | 8 |
| Part 4 — v1.6–v2.3 Integration, AudioWorklet DSP & Studio UX | 54 | 0 | 5 | 0 | 59 |
| **Total Roadmap Items** | **192** | **0** | **5** | **5** | **202** |

## Historical Stage B Ordered Execution Queue (v1.4 Loop)

1. **Rule 1.4** — Long-term 10–30 s room resonance detector (peak frequency + Q estimation + un-skip oracle)
2. **Rule 4.3 / Algo #6 & #35** — ADAA2 saturator mode + ADAA1 vs ADAA2 vs trivial amplitude crossover sweep (un-skip oracle)
3. **Rule 5.3 / Algo #47 & #48** — FDN algorithmic reverb (Hadamard feedback matrix, smooth decay modulation without zipper noise, diffusion control, offline IR synthesis #98, un-skip oracle)
4. **Rule 6.3 / Algo #73** — Multiband compressor selectable sidechain source (`WIDE` / `BAND` / `EXT`, un-skip oracle)
5. **CL-1 / CL-2 / CL-3** — Closed-loop mastering assistant (`headroom` / `oXygen` architecture): multi-dimension measurement, bounded specialist routing (EQ / Dynamics / Stereo / Loudness), pure-JS offline master chain re-render & re-measure loop, level-invariant reference & Golden Curve targets, deterministic run cassette, and dark FabFilter/iZotope-style UI panel + browser check
6. **Algo #17, #18, #20, #23, #40, #95, #96** — Q↔BW helper, TPT/ZDF State-Variable Filter (SVF), Linear-Phase Kaiser FIR filter, Peak+RMS combo detector, Paul Kellet Pink Noise generator & mixing calibration gate, Tilt EQ (1 kHz pivot)
7. **Algo #62, #79, #91, #93, #97** — Hann 75% COLA STFT/ISTFT (<-120 dBFS reconstruction), BWF (`bext`) + `iXML` WAV metadata with LUFS/True Peak, Upward Expander, and Dynamic Resonance Suppression

## Next 5 Targets (v2.4 Queue)

1. **V24-1** — Streaming Worker MD5 Finalization & Direct OPFS / File System Access API Chunked Disk Writer for Multi-Hour FLAC/WAV Exports.
2. **V24-2** — Dynamic Transient-Aware Limiter & Parallel Bus Saturation Matrix on Master Rack.
3. **V24-3** — Automated Track-Level Stem Balance Target Meter (Vocal / Bass / Drum / Air spectral balance).
4. **V24-4** — Streaming Platform Codec Preview Simulator (perceptual lossy bandwidth/masking auditioning with true-peak delta readout).
5. **V24-5** — Session Diff & Project Snapshot History Browser (compare `.fmx` / `.aethermix` revisions & cherry-pick track chains).

## v2.8 Next Queue (PENDING)
| ID | Item | Status |
|---|---|---|
| V28-1 | Neural/DSP Vocal Pitch Correction & Scale-Locked Formant Auto-Tuner | DONE |
| V28-2 | Automatic Stem Separation / Harmonic-Percussive + Vocal-Center Extractor (HPSS + Mid-Side) | DONE |
| V28-3 | Loudness-Matched Vinyl & Cassette Mastering Pre-Emphasis + RIAA/Lathe Simulation | DONE |
| V28-4 | Multi-User Collaborative Session Merge & Conflict-Free Mix-Note Diffing | DONE |
| V28-5 | Automated Regression Benchmark Suite & Continuous DSP Audio-Quality Golden CI | DONE |

## v2.9 Next Queue (PENDING)
| ID | Item | Status |
|---|---|---|
| V29-1 | Real-Time Convolution Reverb & Custom IR Loader (Partitioned Uniform-Overlap FFT) | DONE |
| V29-2 | Multi-Band Transient Shaper & Envelope Designer (Attack/Sustain Split per Band) | DONE |
| V29-3 | Stem-Level Loudness & Dynamic Range Target Optimizer (Per-Stem LUFS/Crest Balancing) | DONE |
| V29-4 | Hardware MIDI Controller Mackie/HUI Bi-Directional Motor-Fader & LED Feedback Bridge | DONE |
| V29-5 | Interactive Audio Mastering Certificate & Printable HTML/SVG Delivery Spec Sheet | DONE |

## v3.0 Next Queue (PENDING)
| ID | Item | Status |
|---|---|---|
| V30-1 | Real-Time AudioWorklet Partitioned Convolution Reverb Insert Kernel (Zero-Latency First Block) | DONE |
| V30-2 | Dynamic Spectral De-Esser & Sibilance Split-Band Compressor (4–11 kHz Adaptive Ratio) | DONE |
| V30-3 | Full Session Project Export to OpenTimelineIO / DAWproject XML Interchange Format | DONE |
| V30-4 | Adaptive Loudness-Normalized Reference Playlist Manager & Genre Target Auto-Classifier | DONE |
| V30-5 | End-to-End Mastering Pipeline Presets & One-Click Release Bundle Generator (WAV+FLAC+ADM+Cert) | DONE |

## v3.1 Hardening Release (COMPLETED — 2027-01-01)
| ID | Milestone | Status |
|---|---|---|
| V31-1 | Real 4-Stem Chromium E2E User Journey & Release Bundle Meter/MD5 Verification (`tools/e2e-journey.mjs`) | DONE |
| V31-2 | Memory & Resource Leak Audit, DebugRegistry & Bounded LRU Track Cache (`src/debug-registry.js`, `tools/leak-audit.mjs`) | DONE |
| V31-3 | WCAG 2.1 AA Accessibility Audit & Hardening (79 -> 0 violations) (`src/a11y-hardening.js`, `tools/a11y-audit.mjs`) | DONE |
| V31-4 | 6-Parser Fuzzing Suite & FLAC STREAMINFO OOM Bomb Guard (`tests/v31-parser-fuzz.test.mjs`) | DONE |
| V31-5 | Cold-Load Performance & Dynamic Lazy-Loading of 59 Secondary Panels (-64% modules, -37% TTI) (`src/lazy-panels.js`, `tools/perf-audit.mjs`) | DONE |

## Proposed Next Queue — v3.2
| ID | Milestone | Status |
|---|---|---|
| V32-1 | Real-Time AudioWorklet Offload for Spectral De-Esser & Multiband Transient Shaper | PENDING |
| V32-2 | Multi-Track Offline Stem Bounce Worker Pool with Progress & Cancellation | PENDING |
| V32-3 | Monitor Room-EQ Calibration Import (REW / .cal Minimum & Linear-Phase Monitor Bus FIR) | PENDING |
| V32-4 | Deterministic Audio Regression Snapshot Suite for All 12 Core Insert Processors | PENDING |
| V32-5 | Offline-First PWA Asset Integrity & IndexedDB Quota Manager | PENDING |
