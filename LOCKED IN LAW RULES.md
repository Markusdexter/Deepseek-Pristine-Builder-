© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

Pristine DSP Build Spec — Hierarchical Mixing/Mastering Rules + 1–100 Algorithm Build Order
 
Contract status: DESIGN SPEC, not DONE. Every rule below is a must-be-red-tested claim per §1.1 and §4 of your Pristine Builder Contract. I have not executed your app, so I cannot certify any of these as "working pristine". What I can give you is a dependency-ordered engineering spec with the math, the physics, the failure modes, and the oracle you must write before the code. 
 
PART A — Hierarchical Strict Rules (Tiered, Non-Negotiable)
 
The tiers are dependency-ordered: a Tier N rule may not be violated to satisfy a Tier N+1 goal. Gates are cumulative — you may not pass Tier 3 if Tier 1 is red.
 
Tier 0 — Signal Integrity (foundation; fails everything below if red)
# Rule Why (physics/math) Oracle (must fail before code)
0.1 Internal format is 32-bit float; nominal level −18 dBFS; bus peak ≤ −6 dBFS before master. 32-bit float has ~1500 dB theoretical dynamic range; clipping at 24-bit is unrecoverable, at 32-bit float it is recoverable by gain reduction. Inject +12 dBFS into a float chain, reduce 12 dB, assert no samples at ±1.0 before reduction and bit-exact recovery.
0.2 DC blocker before any nonlinear stage; never DCBlocker(sr). The DC blocker argument is the pole radius R, not sample rate. DCBlocker(48000) places a pole at 48000 → unstable. Call DCBlocker(48000) with a 1 kHz sine; assert NaN/Inf within 1 s. Call DCBlocker(0.995); assert DC offset < −60 dB after 2 s.
0.3 No clipping before the intentional clipper. Clip is a nonlinearity; its aliasing folds back and cannot be removed later. Compare spectra of a clipped sine at 1× vs 4× oversampled; assert aliased energy is lower at 4×.
0.4 Mono-sum check on every bus. L+R sum cancels out-of-phase content; energy loss = 20 log₁₀ cos(φ/2)
 
Tier 1 — Corrective (must happen before creative processing)
# Rule Why Oracle
1.1 HPF every source that does not need sub: 20–30 Hz on kick/bass, 60–100 Hz on vocals. Sub-20 Hz is inaudible on most systems but consumes headroom and triggers meters. Measure RMS in 5–20 Hz band before/after; assert ≥ 6 dB reduction with no audible 40+ Hz change.
1.2 Fix polarity and phase before EQ. EQ cannot fix cancellation; a polarity flip on one source at a crossover changes the sum. Null test: flip polarity, sum, assert gain (not null). Then flip back.
1.3 Narrow cuts before broad boosts. Minimum-phase EQ cuts are more transparent than boosts; boosts amplify noise and ringing. Assert Q_cut > Q_boost and total boost ≤ 3 dB per band in the preset.
1.4 Resonance detection via long-term spectrum, not one frame. A single FFT frame sees noise; a 10–30 s averaged spectrum exposes room modes. Log the detected mode frequency and Q; assert it matches a known test room sine.
 
Tier 2 — Tonal (EQ)
# Rule Why Oracle
2.1 Corrective EQ before compressor; tone-shaping EQ after only if intentional. Compressor reacts to peaks that corrective EQ would have removed; post-compressor EQ shapes an already-squashed signal. Two chains: EQ→Comp vs Comp→EQ. Feed a 100 Hz burst + 1 kHz burst; assert gain-reduction timing differs as predicted.
2.2 Use RBJ biquads for musical EQ; use LR4 for crossovers. RBJ is bilinear-transform derived, stable, cheap. LR4 = two cascaded Butterworth, −6 dB at fc, sums flat. Sweep fc 20 Hz–20 kHz; assert
2.3 Clamp fc at 0.49·sr before computing w₀. At fc → 0.5·sr, tan(π·fc/sr) → ∞; coefficients blow up. Set fc = 30000 at 48 kHz; assert coefficients finite and
2.4 Dynamic EQ when the conflict is intermittent; static EQ only when continuous. Dynamic EQ applies gain only when the detector band exceeds threshold; static EQ always applies it. Feed a 200 Hz sine that is intermittent; assert dynamic EQ gain reduction only during bursts and static EQ reduction always.
 
Tier 3 — Dynamic (compression/limiting)
# Rule Why Oracle
3.1 Attack/release are τ (63 % / 37 % points), not "fast/slow" labels. τ_R is the time to reach 1−0.63 = 0.37 of the final gain. A 10 ms attack means the gain has reached 63 % of its target at 10 ms. Step the input by 6 dB; measure gain at t = τ; assert 63 % ± 2 %.
3.2 Sidechain HPF at 100–200 Hz on the kick→bass compressor. Compressors are more responsive to low frequencies; without HPF the bass ducks every time the kick's sub hits, causing pumping. Feed kick + bass; assert bass gain reduction in 60–120 Hz is ≥ 3 dB less with sidechain HPF than without.
3.3 Lookahead limiter must correct the "aiming" value to avoid overshoot. An exponential attack that aims at the target overshoots because it never quite reaches it within the lookahead window; the correction term is required. Feed a 0 dBFS step; assert no sample exceeds ceiling after the lookahead window.
3.4 Parallel compression for upward effect; upward compression for transparent quiet-lift. Parallel blends a heavily compressed copy under the dry signal; loud hits are clamped so the compressed copy adds little → upward effect without transient loss. Upward compression raises only below-threshold material. Compare transient peak and RMS of parallel vs upward on a drum loop; assert parallel preserves peak and raises RMS more.
3.5 Soft knee before hard knee for musical material. Hard knee creates a discontinuity in gain slope at threshold; soft knee interpolates over a width. Sweep input level across threshold; assert gain slope is continuous (no step) in soft-knee mode.
 
Tier 4 — Harmonic (saturation/nonlinearity)
# Rule Why Oracle
4.1 Use ADAA (first or second order) for any nonlinear waveshaper above 2× drive. ADAA evaluates the antiderivative of f instead of f itself; this applies a moving-average anti-alias filter across the nonlinearity. Feed a 5 kHz sine at drive 4; assert aliased energy at 19–24 kHz is ≥ 12 dB lower with ADAA than without.
4.2 Oversample saturation 4× (or 8× for true-peak-critical) with polyphase FIR. 4× at 44.1/48 kHz gives ≥ 176.4 kHz effective rate; 8× with 64 taps/phase is used for true-peak estimation. Measure THD+N at 1 kHz with 1×/4×/8×; assert 4× improves by ≥ 6 dB, 8× by ≥ 3 dB more.
4.3 ADAA1 is better at high amplitude; ADAA2 at low amplitude; trivial saturator may win at low amplitude because ADAA adds noise. The ADAA correction term is a difference quotient; at low amplitude the quotient noise dominates. Sweep input −60 to 0 dBFS; log which mode has lower alias-to-signal ratio; assert the crossover point is documented.
 
Tier 5 — Spatial (delay/reverb/width)
# Rule Why Oracle
5.1 Early reflections before late reverb; diffusion controlled by the allpass coefficient g. Early reflections set the room size percept; late reverb sets the tail. Diffusion = MAXALLPASS × (Diffusion/100). Impulse response: assert early reflections arrive < 80 ms and late density builds after 100 ms.
5.2 Pre-delay ≥ 20 ms on reverb sends to preserve transient. The direct sound must arrive before the first reflection; otherwise the reverb smears the attack. Assert reverb IR has zero energy in the first 20 ms.
5.3 Use FDN for smoothly tunable decay; convolution for static rooms. FDN: N delays cross-coupled through an orthogonal (Hadamard) matrix; smoother, all params k-rate. Convolution wins on cost when params are static. Modulate decay in both; assert FDN has no zipper noise, convolution has none either but cannot modulate.
5.4 M/S width: L = ½(M+S), R = ½(M−S); never boost side > 2× without phase check. Side gain G > 2 (i.e. +6 dB) can cause L/R phase inversion on hard-panned content. Hard-pan a sine left; boost side +6 dB; assert right channel is not inverted relative to left.
5.5 Mono the bass below 100–120 Hz on the master. Low-frequency wavelengths are large; stereo bass causes phase cancellation on mono systems. Sum L+R; assert 40–100 Hz mono-sum level is within 1 dB of the louder channel.
 
Tier 6 — Mastering (bus)
# Rule Why Oracle
6.1 Mastering chain order: gain staging → EQ → multiband → saturation → limiter → loudness meter. Each stage fixes one thing and hands a cleaner signal to the next; reordering makes earlier stages react to problems later stages would have fixed. Swap EQ and limiter; assert limiter gain reduction increases when EQ boost precedes it, and decreases when EQ cut precedes it.
6.2 LR4 crossover for multiband; assert the sum of bands is flat. LR4 is −6 dB at fc on each side; the sum is flat magnitude but has an all-pass phase. Sum low+high bands of an LR4 split; assert
6.3 Multiband compressor: per-band threshold/ratio, sidechain source selectable (WIDE/BAND/EXT). Per-band control prevents one loud band from triggering gain reduction in unrelated bands. Inject a 100 Hz burst only; assert only the low band's gain reduction changes.
6.4 Never limit before you have measured true peak; measure at 4× oversampling. True peak can occur between samples; 4× at 48 kHz → 192 kHz, 32 taps/phase, Kaiser β 8, flat to 20 kHz. Feed a 997 Hz sine at −0.1 dBFS; assert true-peak meter reads ≥ −0.1 dBTP and ≤ 0.0 dBTP at 4×.
 
Tier 7 — Delivery (dither, loudness, export)
# Rule Why Oracle
7.1 Dither last, triangular PDF, noise shaping only for ≥ 44.1 kHz. Triangular PDF dither removes quantization distortion; noise shaping moves noise to less sensitive bands (1–6 kHz sensitive, >15 kHz less sensitive). Quantize a −80 dBFS sine with and without dither; assert quantization distortion sidebands are ≥ 10 dB lower with dither.
7.2 True-peak ceiling −1 dBTP; never exceed. Spotify guidance: keep true peak below −1 dB. Run the limiter; assert 4× true-peak meter ≤ −1.0 dBTP on 10 test signals.
7.3 Integrated loudness target −14 LUFS (streaming); do not over-limit to beat it. Spotify normalizes to −14 LUFS; louder masters are turned down with no benefit, quieter ones may be turned up. Measure integrated LUFS with gating; assert −14 ± 1 LUFS and true peak ≤ −1 dBTP.
7.4 Dither after all processing, before bit-depth reduction; never before. Dither must see the final signal; dithering before processing and then processing re-quantizes. Log the chain order; assert dither is the last node before the file writer.
 
 
PART B — 1–100 Algorithms, Math, Physics, Tips, Hacks, Secrets — in Build OrderBuild order = dependency order. Do not start item N+1 until item N's oracle is green. The numbering is not "importance"; it is "what must exist before the next thing can be tested." 
1–10 · Signal Foundations (no audio yet — math and buffers)
1. 32-bit float buffer with NaN/Inf guard on every write. Float gives ~1500 dB theoretical range. Hack: clamp at ±4.0, not ±1.0, inside the chain; only the final writer clamps.‌￼
2. Sample-rate constant sr passed explicitly, never global. Secret: the #1 DSP bug is using sr where R was meant (your DC blocker trap).
3. Biquad direct-form II transposed state (z1, z2). Use TDF-II for numerical stability at low fc.
4. Denormal guard: add 1e-20 to state, or use FTZ/DAZ. Secret: denormals cause 100× CPU spikes on long tails.
5. Soft clipper primitive tanh(x) and x / (1 + |x|). tanh is odd-symmetric → only odd harmonics; x/(1+|x|) is asymmetric → even harmonics too.
6. Antiderivative table for ADAA: F1(x) = ln(cosh(x)) for tanh; F1(x) = x - ln(1+x) for x/(1+x). Precompute; do not call log per sample.
7. Ring buffer / delay line with power-of-two size; mask index instead of modulo. Secret: modulo is 10× slower than bitmask.
8. One-pole smoother y[n] = a·x[n] + (1−a)·y[n−1], a = 1 − exp(−1/(τ·sr)). This is the atom of all gain smoothing.
9. dB↔linear helpers: lin = 10^(dB/20), dB = 20·log10(lin). Never use log (natural) for dB.
10. Oracle harness: a test runner that takes a float buffer, a chain, and a reference; asserts error, spectral delta, and null-test identity. Nothing below is legal without this harness. 
11–20 · Filters and EQ (RBJ first, then state-variable)
11. RBJ biquad core: H(z) = (b0 + b1 z⁻¹ + b2 z⁻²) / (a0 + a1 z⁻¹ + a2 z⁻²). Normalize a0 = 1.‌￼
12. RBJ LPF: b0 = (1−cos w0)/2, b1 = 1−cos w0, b2 = (1−cos w0)/2.‌￼
13. RBJ HPF: b0 = (1+cos w0)/2, b1 = −(1+cos w0), b2 = (1+cos w0)/2.‌￼
14. RBJ peaking: A = 10^(dBgain/40), b0 = 1 + α·A, b1 = −2 cos w0, b2 = 1 − α·A. α = sin w0 / (2Q).
15. RBJ allpass: b0 = 1−α, b1 = −2 cos w0, b2 = 1+α. Use for phase correction, not tone.‌￼
16. Clamp fc: fc = min(fc, 0.49·sr) before w0 = 2π·fc/sr. Secret: at 48 kHz, 0.49·sr = 23520 Hz; your demo showing 2.4e+04 is a 2-sig-fig rounding of that.‌￼
17. Q→bandwidth for peaking: BW = 2·asinh(1/(2Q)) / ln(2) octaves. Use this to report bandwidth honestly.
18. State-variable filter (SVF) for time-varying fc: TPT/ZDF form is stable under modulation; biquads zipper when fc moves per sample.
19. LR4 crossover: two cascaded Butterworth sections; each band −6 dB at fc; sum flat. Secret: the sum has an all-pass; delay the bypass path to match if you mix split and unsplit.‌￼
20. FIR linear-phase only for mastering/crossover where latency is acceptable; FIR order ≫ IIR order for same selectivity, hence higher latency. Use FIR for linear-phase, IIR for minimum-phase.‌￼ 
21–30 · Dynamics (detector → gain → smoothing)
21. Peak detector: env = max(|x|, env·releaseCoeff). Fast attack, slow release; catches transients.
22. RMS detector: env = sqrt(a·x² + (1−a)·env²); a from τ. RMS is ~3 dB lower than peak for sine; it sounds smoother.
23. Peak+RMS combo: run both, take max(peakEnv, rmsEnv); peak dominates attack, RMS dominates release.‌￼
24. τ ↔ coefficient: coeff = exp(−1/(τ·sr)). A 10 ms attack at 48 kHz → 0.9979. Secret: report τ, not "ms", because the 63 % point is what the ear hears.
25. Gain computer: gaindB = (threshold − leveldB) · (1 − 1/ratio) for level > threshold. Soft knee: interpolate over kneeWidth dB.
26. Ballistics: attack coefficient for gain reduction, release coefficient for gain recovery. Never use the same coefficient for both.
27. Lookahead: delay the audio by L samples, compute gain on the undelayed signal, then smooth the gain with a window of length L. Correct the aiming value to avoid overshoot.‌￼
28. Sidechain HPF: run the detector through a 100–200 Hz HPF before the gain computer. This is the single biggest fix for kick/bass pumping.‌￼
29. Parallel compression: out = dry + k·compressed; k ≈ 0.3–0.6. Loud hits are clamped in the compressed path → upward effect.‌￼
30. Upward compression: threshold below nominal; raise quiet material toward threshold, leave loud untouched. More transparent than parallel for dialogue/vocals.‌￼ 
31–40 · Saturation and Nonlinearity (aliasing is the enemy)
31. Hard clip clip(x, −1, 1): infinite odd harmonics, aliases badly. Only legal at 4×+ oversampling or as the final ceiling.
32. Soft clip tanh(g·x)/tanh(g): odd harmonics, gentle. x/(1+|x|) adds even harmonics.
33. Wavefolder: fold(x) = sin(π·x) or triangle fold; rich harmonics, needs ADAA.
34. ADAA1: y[n] = (F1(x[n]) − F1(x[n−1])) / (x[n] − x[n−1]); when |x[n]−x[n−1]| < ε, fall back to f((x[n]+x[n−1])/2).‌￼
35. ADAA2: uses second antiderivative F2; better at low amplitude, but adds noise at very low amplitude.‌￼
36. Oversample 4×: polyphase FIR, 32 taps/phase, Kaiser β 8, flat to 20 kHz. 8× for true-peak-critical stages.‌￼‌￼
37. Anti-alias filter after upsampling, before nonlinearity; anti-image filter after downsampling. Do not skip either.
38. Drive compensation: after tanh(g·x), multiply by 1/g so small-signal gain is unity. Secret: without this, A/B loudness lies.
39. Even/odd harmonic balance: asymmetric waveshaper → even harmonics; symmetric → odd. Use asymmetry for "tube", symmetry for "tape".
40. Thermal/noise floor: add −90 dBFS pink noise after saturation to mask zipper/alias residue. Optional, but it is what "analog" actually does. 
41–50 · Time-Based (delay, chorus, reverb)
41. Delay line with fractional read: linear interpolation for modulation, cubic (Hermite) for pitch-shifted reads.
42. Feedback delay: y[n] = x[n] + g·y[n−D]; stable if |g| < 1. Add a one-pole LPF in the loop for tape-style decay.
43. Chorus/flanger: modulated delay D(t) = D0 + depth·sin(2π f t); flanger uses shorter D0 and feedback.
44. Schroeder reverb: 4 parallel combs + 2 series allpasses. Comb: y[n] = x[n] + g·y[n−D]; allpass: y[n] = −g·x[n] + x[n−D] + g·y[n−D].
45. Moorer reverb: add early reflections and a lowpass in each comb for frequency-dependent decay.‌￼
46. Freeverb: 8 parallel combs + 4 series allpasses per channel; a Moorer variant tuned for cheap CPU.‌￼
47. FDN: N delays, output fed back through an orthogonal matrix (Hadamard). Smooth, tunable, all params k-rate. Use for algorithmic reverb.‌￼
48. Diffusion: allpass coefficient g = MAXALLPASS·(Diffusion/100); higher g → denser early tail.‌￼
49. Partitioned convolution: split IR into P partitions of length N; FFT each; overlap-add/save. Naive full-length FFT adds L samples latency — unusable for live.‌￼‌￼
50. Pre-delay: delay the send by 20–40 ms; the dry transient arrives first. Secret: this is what makes reverb "expensive" without washing the vocal. 
51–60 · Spatial, Phase, Mid/Side
51. M/S encode: M = (L+R)/2, S = (L−R)/2. Decode: L = M+S, R = M−S.‌￼
52. Width: S' = G·S; G > 1 widens, G < 1 narrows. Warn if G > 2 (+6 dB) — phase inversion risk.‌￼
53. Bass mono: HPF the S channel at 100–120 Hz; the low end stays centered.
54. Correlation meter: ρ = Σ(L·R) / sqrt(ΣL²·ΣR²); ρ < 0 means out-of-phase content. Gate at ρ > 0 for mono compatibility.
55. Haas widening: delay one channel 5–30 ms; mixes to mono with comb filtering. Use sparingly.
56. All-pass phase rotation: RBJ allpass at 200–800 Hz to rotate phase without magnitude change. Use to align crossover sums.
57. LR4 all-pass compensation: the LR4 sum has a phase shift; run the bypass path through the same all-pass to keep the mix coherent.‌￼
58. Stereo reverb: decorrelate L/R IRs; if identical, the tail collapses to mono.
59. Pan law: −3 dB center for constant power; −4.5 dB for "pan-invariant" perceived level. Pick one and document it.
60. Phase meter / goniometer: Lissajous display; vertical = mono, horizontal = wide, diagonal = out-of-phase. 
61–70 · Analysis and Measurement (the truth layer)
61. FFT with Hann window, 50 % overlap; for spectrum display only, not for gain decisions (FFT is not RMS).
62. STFT for spectral repair: frame 2048–4096, hop 512–1024, Hann; reconstruct with overlap-add.‌￼
63. Phase vocoder: phase propagation for time-stretch; use Griffin-Lim or PGHI for phase reconstruction.‌￼
64. True peak: 4× oversampling, 32 taps/phase, Kaiser β 8; max of |oversampled| in dBTP.‌￼
65. LUFS integrated: BS.1770 K-weighting, 400 ms blocks, 75 % overlap, absolute gate −70 LUFS, relative gate −10 LU.‌￼
66. Short-term LUFS: 3 s window; use for momentary loudness, not for mastering target.
67. Crest factor: 20·log10(peak/RMS); tells you how much limiting headroom exists.
68. PLR (peak-to-loudness ratio): truePeak − LUFS; < 8 dB is heavily limited, > 14 dB is dynamic.
69. Spectral centroid: Σ(f·|X(f)|) / Σ|X(f)|; a single-number brightness metric. Track before/after EQ.
70. Correlation vs frequency: per-band correlation; reveals which bands are out of phase. 
71–80 · Mastering and Delivery
71. Mastering chain: gain → EQ → multiband → saturation → limiter → meter.‌￼
72. Multiband crossover: LR4 at 150 Hz (low/mid) and 2–4 kHz (mid/high); per-band threshold/ratio.‌￼
73. Sidechain source: WIDE (full mix), BAND (this band), EXT (external). Use EXT for kick→bass ducking.‌￼
74. Limiter ceiling: −1.0 dBTP; if the platform is Spotify, −14 LUFS integrated.‌￼‌￼
75. Dither: triangular PDF, 1 LSB peak-to-peak; add after all processing, before bit-depth reduction.‌￼
76. Noise shaping: move noise to 15–20 kHz; only legal at ≥ 44.1 kHz.‌￼‌￼
77. Export bit depth: 24-bit for masters; 16-bit only with dither. Never truncate without dither.
78. Sample rate: deliver at source rate; do not upsample for "quality". If resampling, use polyphase FIR with ≥ 64 taps/phase.
79. Metadata: write BWF/iXML with true-peak and LUFS measurements; the platform meter is not your meter.
80. A/B loudness match: match integrated LUFS before comparing; louder always sounds "better" — that is a bias, not quality. 
81–90 · Performance and Architecture
81. Block processing: process in blocks of 64–512 samples; avoid per-sample virtual calls.
82. SIMD: vectorize the biquad and gain loops; 4-wide float is a 3–4× speedup on most CPUs.
83. Lock-free ring buffer between audio thread and UI; never allocate in the audio callback.
84. Denormal flush: set FTZ/DAZ or add 1e-20 to state; denormals are 10–100× slower.
85. Partitioned convolution for long IRs; FFT size = 2× partition length.‌￼
86. Caching: cache biquad coefficients per block, not per sample; recompute only when a parameter changes.
87. State serialization: every filter/dynamics node must save/restore its state for preset recall and deterministic replay.
88. Determinism: no Math.random() in DSP; seed any noise generator explicitly.
89. Latency reporting: every node declares its latency; the host compensates. FIR and lookahead limiter are the usual offenders.‌￼
90. Offline render: same code path as real-time; only the block size differs. Secret: "sounds different when rendered" is a block-size bug, not a mystery. 
91–100 · Advanced / Secret / Experimental
91. Spectral ducking (dynamic EQ via STFT): per-bin gain from a sidechain STFT; zero-phase, no ringing. Expensive but surgical.
92. Transient shaper: envelope follower with fast attack / slow release; separate attack and sustain gains. attackGain = f(env_fast − env_slow).
93. Upward expansion: below threshold, reduce gain further (opposite of upward compression); use for noise gating with a soft knee.
94. Multiband upward compression: per-band upward; lifts quiet detail without touching peaks.‌￼
95. Pink-noise mixing reference: play pink noise at a comfortable level; balance each track so it is "just audible" above the noise; mute and repeat. This is a perceptual calibration, not a measurement.‌￼
96. Tilt EQ: a shelf pair (+x dB high, −x dB low) pivoting at 1 kHz; one-knob tonal balance. Great for quick A/B.
97. Dynamic resonance suppression: detect narrow peaks in the STFT; apply a time-varying notch only when the peak exceeds a threshold. This is "dynamic EQ" at bin resolution.
98. Convolution with synthesized IRs: generate IRs from an FDN offline, then convolve; best of both (tunable + cheap playback).
99. Neural amp/compressor models: only after the deterministic chain is red/green; a neural model is uninterpretable and cannot be ablated. Keep it as an optional insert.
100. Null-test everything: for every effect, bypass it and assert sample-identical output; for every "off" state, assert zero CPU. A bypass that changes the signal is a bug, not a feature. 
 
PART C — Pink Noise Deep Dive (the one "secret" that is actually physics)
 
What it is: pink noise has power spectral density S(f) ∝ 1/f, i.e. −3 dB/octave, equal energy per octave. White noise is 0 dB/octave (equal energy per Hz). Pink is perceptually "flat" because the ear integrates energy in octave bands.‌￼
 
Generation — three legal algorithms (pick one, log it):
1. Voss-McCartney: sum white-noise generators at octave-spaced update rates; each generator updates at 2⁻ᵏ the base rate. Cheap, periodic, slightly "grainy".‌￼
2. Paul Kellet's filter (the one used in jMax/Csound): a sum of one-pole filters driven by the same white source:
b0 = 0.99886*b0 + white*0.0555179
b1 = 0.99332*b1 + white*0.0750759
b2 = 0.96900*b2 + white*0.1538520
b3 = 0.86650*b3 + white*0.3104856
b4 = 0.55000*b4 + white*0.5329522
b5 = -0.7616*b5 - white*0.0168980
pink = b0+b1+b2+b3+b4+b5+b6 + white*0.5362
b6 = white*0.115926
The 0.5362 direct gain and 0.115926 delayed gain are the normalization constants.‌￼‌￼
3. Cascaded first-order IIR approximation: 3–5 one-poles with time constants spread over decades; cheap, adequate for masking and reference. 
The mixing trick (strict):
• Put a pink-noise generator on a track at a comfortable level.
• Solo each source; set its level so it is just audible above the noise, not hidden.‌￼
• Mute the source, solo the next, repeat.
• Then remove the noise and check the balance. This is a perceptual calibration, not a measurement — it teaches your ear the octave-energy distribution.
• Gate: after the pass, measure integrated LUFS and peak; if the mix is > −6 dBFS peak or < −20 LUFS, the gain staging is wrong, not the balance. 
 
PART D — Build Order Graph (what depends on what)
[0] Float buffer + oracle harness
      ├── [1-10] math, delay line, smoother
      │      ├── [11-20] RBJ biquads + LR4
      │      │      ├── [21-30] dynamics (detector uses filters for sidechain)
      │      │      ├── [31-40] saturation (needs oversampling + ADAA)
      │      │      └── [41-50] time-based (needs delay line)
      │      ├── [51-60] M/S + phase (needs biquads for allpass)
      │      └── [61-70] measurement (independent, but needed before mastering)
      └── [71-80] mastering (needs dynamics + saturation + measurement)
              └── [81-90] performance (after correctness)
                      └── [91-100] advanced (after everything is red/green)
 
Hard dependency rules:
• Do not build the limiter before the true-peak meter (you cannot verify the ceiling without it).
• Do not build multiband before LR4 (you cannot split bands without a flat-sum crossover).
• Do not build saturation before oversampling + ADAA (you will ship aliasing).
• Do not build mastering before measurement (you cannot target −14 LUFS without a meter).
• Do not build performance optimizations before the oracle harness (you cannot prove a speedup without a baseline). 
 
PART E — Verification Oracles (how to prove each rule, per your contract)
 
For every rule in Part A, the gate is:
1. Red: write the oracle, run it on current code, capture failure.
2. Green: implement, run, capture pass.
3. Null test: bypass the node, assert sample-identical.
4. Mutation: inject a known bug (e.g. remove the ADAA fallback), assert the oracle kills it.
5. Ablation: measure V with and without the rule; if delta = 0, prune or conditionalise.
6. Checkpoint: hash the state, write STATE.md, log the resume point. 
Concrete oracle examples for your app:
• DC blocker: call DCBlocker(48000) → assert NaN within 1 s. Call DCBlocker(0.995) → assert DC offset < −60 dB after 2 s.
• RBJ clamp: fc = 30000 at 48 kHz → assert finite coefficients and |H(23520)| = −3.01 dB ± 0.1.
• True peak: 997 Hz sine at −0.1 dBFS → assert 4× meter ≤ 0.0 dBTP and ≥ −0.1 dBTP.
• LUFS: EBU 3341 test signal → assert −23.0 LUFS ± 0.1.
• LR4 sum: split + sum white noise → assert flat ± 0.1 dB.
• Dither: −80 dBFS sine, 16-bit quantize, with/without TPDF → assert distortion sidebands ≥ 10 dB lower with dither.
• ADAA: 5 kHz sine, drive 4 → assert alias energy at 19–24 kHz ≥ 12 dB lower than without.
• Lookahead: 0 dBFS step → assert no overshoot after the lookahead window.
• M/S width: hard-pan sine left, side +6 dB → assert right channel not inverted. 
 
Honest status (per the contract)
STEP: DSP spec for FlowDAW mixing/mastering
STATUS: DESIGN SPEC — not DONE, not gate-evidenced in your codebase
CLAIM: The 7-tier rules and 1–100 build order above are derived from RBJ, ITU BS.1770, ADAA literature, LR4 crossover theory, and standard dynamics/reverb references.
EVIDENCE: citations inline (RBJ cookbook, ITU-R BS.1770-5, ADAA/aanl, LR4, Schroeder/Moorer/FDN, pink-noise Kellet/Voss, dither/noise-shaping, true-peak 4×, LUFS targets).
HASH: N/A — no code executed
NEXT: implement oracle harness (item 10) first; then red-test 0.1–0.4; then 1.1–1.4; do not skip to mastering.
BLOCKERS: none for the spec; runtime verification requires your app + test harness.
GATE REQUESTS: none (no manager-only gate touched).
 
The single most important takeaway: build the oracle harness (item 10) before the first filter. Everything above is a claim until that harness kills a mutation. That is the difference between "pristine" and "plausible".