© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

200-IQ Build Tips — Curated, Cross-Domain, Evidence-Backed
 
Per the Pristine Builder Contract: this is a DESIGN SPEC reference, not gate-evidenced. Each tip has a Why (the physics/math that makes it true) and, where useful, an Oracle (how to prove it per §4). The 200-IQ move is not the tip itself — it is knowing why it works so you can derive the next one. 
 
1 · Numerical Discipline (the #1 bug source you will never hear about)
 
1.1 Kahan (compensated) summation for long accumulations.
Why: LUFS and RMS sums over 10⁶+ samples accumulate O(n·ε) rounding error; f32 error can reach −60 dB on quiet passages and flip a gate decision. Oracle: sum 10⁶ samples of 0.1 in f32; assert naive sum error < 0.01 % after Kahan.
 
1.2 Use 1 − exp(−1/(τ·sr)) for smoothing, never 1/(τ·sr).
Why: The latter is a linear approximation valid only for τ·sr ≫ 1; for a 1 ms attack at 48 kHz it is off by ~50 %. The exponential form is exact. Oracle: step response at t = τ; assert 63.2 % ± 0.5 %.
 
1.3 f64 internally, f32 only at the audio boundary.
Why: Biquad state at fc = 20 Hz, sr = 48 kHz has a1 ≈ −1.99; subtracting two near-1 values in f32 loses 20+ bits of precision. Compute coefficients and state in f64, cast output to f32. Oracle: feed a 20 Hz sine at −6 dBFS; assert THD+N ≤ −100 dB with f64 vs ≤ −70 dB with f32.
 
1.4 Denormals: add 1e-20 to state, or enable FTZ/DAZ.
Why: A reverb tail decaying through 1e-38 hits subnormals and CPU spikes 10–100×. FTZ is one instruction; the additive hack is portable. Oracle: run 60 s of silence through the reverb; assert CPU time is flat (no spike after tail decays).
 
1.5 tan(π·fc/sr) is the prewarp; clamp fc BEFORE computing w0.
Why: At fc = 0.5·sr, w0 = π, tan(w0/2) = ∞. The RBJ cookbook clamps at 0.49·sr for headroom; your demo showing 2.4e+04 at 48 kHz is a 2-sig-fig rounding of 23520. Oracle: fc = 30000 at 48 kHz → coefficients finite, |H(23520)| within 0.1 dB of −3 dB.
 
1.6 Sign-change fallback for ADAA, not |x| < ε.
Why: x[n] − x[n−1] for a constant input is 0 → division by 0. Fallback to f((x[n]+x[n−1])/2) when x[n] === x[n−1] (or |Δ| < 1e-12). A threshold on |x| is wrong because x may legitimately be tiny. Oracle: constant input at any level → no NaN/Inf, output equals f(x).
 
1.7 Never use -ffast-math in code that must propagate or catch NaN.
Why: -ffast-math assumes no NaN/Inf, so your isFinite guards can be optimised away and a NaN silently enters the chain. Oracle: inject NaN; assert one block of isFinite false then silence — if it fails, the flag is on.
 
1.8 Order of operations in a biquad matters: use TDF-II.
Why: Direct Form I accumulates x[n] and y[n] history separately → two state vectors and larger error at low fc. TDF-II has one state vector (z1, z2) and better numerical behaviour at low fc. Oracle: fc = 20 Hz, sr = 48 kHz, 10⁶ samples → TDF-II error ≤ 1 LSB, DF-I error visibly larger.
 
1.9 Compute w0 = 2π·fc/sr then tan(w0/2) — not tan(π·fc/sr).
Why: The two are mathematically equal, but the first form is what the cookbook uses and matches the α = sin(w0)/(2Q) derivation; mixed forms cause subtle sign errors in shelf filters. Oracle: peaking filter at 1 kHz, +6 dB → |H(1kHz)| = +6.00 dB ± 0.01.
 
1.10 Zero-crossing detection needs hysteresis.
Why: Noise near zero causes multiple crossings per cycle → doubled frequency counts. Use x > +h to arm, x < −h to count. Oracle: 1 kHz sine at −40 dBFS + white noise at −60 dBFS → counted frequency within 0.1 % of 1 kHz. 
 
2 · Filter and EQ Craft
 
2.1 LR4 is only flat after delay compensation on the bypass path.
Why: LR4 sums the two bands flat in magnitude but with an all-pass phase shift. If you mix the split (or the multiband output) with the original signal, phase error creates a dip at fc. Delay the bypass path by the group delay, or run it through the same all-pass. Oracle: split + sum white noise → |H(f)| flat ± 0.1 dB across 20 Hz–20 kHz.
 
2.2 Use LR4, not LR2, for multiband crossovers.
Why: LR2 is −3 dB at fc on each side (sums flat but phases diverge in the transition); LR4 is −6 dB on each side, so the sum is flat and the bands don't fight. LR4 = two cascaded Butterworth sections. Oracle: LR4 sum flat ± 0.1 dB; LR2 sum has a −3 dB dip if you forget the polarity.
 
2.3 SVF (ZDF/TPT) for time-varying fc, biquad for fixed.
Why: A biquad recomputes coefficients per sample when fc moves → zipper noise and transient instability. The state-variable filter's TPT form is stable under modulation. Oracle: sweep fc 100 Hz → 10 kHz over 100 ms; assert no zipper sidebands above −90 dBFS.
 
2.4 Biquad state interpolation beats coefficient interpolation.
Why: Interpolating b0…a2 between two coefficient sets gives a filter that is not a valid biquad (state doesn't match). Interpolate the state or use the SVF; this is what "smooth EQ sweeps" actually means in JUCE. Oracle: sweep fc; assert no NaN and no zipper.
 
2.5 Q and bandwidth are not the same; convert with BW = 2·asinh(1/(2Q))/ln(2).
Why: RBJ's α uses Q; visual EQ bands are often specified by bandwidth in octaves. Using Q where BW was meant gives a band 3× wider than intended. Oracle: peaking filter at 1 kHz, Q = 1 → measure −3 dB width = 1.39 octaves (exactly 2·asinh(0.5)/ln(2)).
 
2.6 Prewarp w0 before deriving b coefficients, always.
Why: The bilinear transform is nonlinear at high fc; prewarping is what makes the filter hit fc exactly. Without it, a 10 kHz peaking filter at 44.1 kHz is off by hundreds of Hz. Oracle: peaking at 10 kHz, sr 44.1 kHz → |H(10kHz)| = target dB ± 0.01; the un-prewarped version is visibly off.
 
2.7 All-pass filters change phase, never magnitude; use them for alignment.
Why: An all-pass has |H(f)| ≡ 1; its sole purpose is to rotate phase so a delayed signal and the direct signal align. Never use it as a tone control. Oracle: measure magnitude response across 20 Hz–20 kHz; assert 0.0 dB ± 0.001 everywhere.
 
2.8 HPF on the master: 6 dB/oct (one-pole) at 20–30 Hz, not 12 dB/oct.
Why: A 12 dB/oct HPF at 30 Hz reduces 40 Hz by ~6 dB, killing the sub-bass you wanted. One-pole removes DC/rumble and leaves the kick intact. Oracle: 40 Hz sine through 30 Hz HPF → level change ≤ 1 dB with one-pole, ≥ 3 dB with two-pole.
 
2.9 Peaking shelf has an S (slope) parameter; the default is 1/√2.
Why: RBJ shelf filters have S = 1 for max slope, 1/√2 for a smooth transition. S = 0 is the asymptotic shelf with no overshoot. The "slope" is not Q. Oracle: high-shelf at 8 kHz, +6 dB → measure the transition width; assert it matches the chosen S per the cookbook.
 
2.10 Sidechain HPF must be a filter, not a bypass.
Why: The detector of a kick→bass compressor sees the kick's fundamental (60–100 Hz). Without a sidechain HPF at 100–200 Hz, the bass ducks every beat — this is the "pumping" everyone complains about. Oracle: kick + bass, compressor on bass with sidechain HPF → bass gain reduction in 60–120 Hz is ≥ 3 dB less than without HPF. 
 
3 · Dynamics Craft
 
3.1 Attack and release are two different coefficients; never symmetric.
Why: The ear's temporal integration has different rise and fall times; symmetric attack/release sounds "pumpy" and unnatural. Attack 1–10 ms, release 50–300 ms for most material. Oracle: gain response to a 6 dB step → 63.2 % at τ_attack; release of same step → 36.8 % recovery at τ_release.
 
3.2 Lookahead = delay the audio, not the gain.
Why: Delay the audio by L samples, compute gain on the undelayed signal, then smooth the gain over a window of length L. Delaying the gain reverses the logic and creates overshoot. Oracle: 0 dBFS step → no sample exceeds ceiling after the lookahead window.
 
3.3 Correct the lookahead "aiming" value.
Why: An exponential attack that aims at the target overshoots because the approach never quite reaches it within L samples. The correction term g_aim = (1 − e^(−L/τ))^-1 is what makes it transparent. Oracle: 0 dBFS step → no overshoot after L samples; without correction → overshoot ≥ 0.1 dB.
 
3.4 Detector always runs, only the gain changes.
Why: If the detector sleeps when gain = 0 dB (no gain reduction), then parameter automation and bypass transitions produce transients. Run the detector always; mask the gain. Oracle: bypass → active transition; assert no click (spectral content above 15 kHz during transition < −60 dBFS).
 
3.5 Parallel compression is one bus, one compressor, dry+wet.
Why: "Two compressors on the same signal" is not parallel; parallel is out = dry + k·compressed, single compressor, gain reduction applied only to the wet path. Loud hits clamp in the wet path → upward effect. Oracle: drum loop peak-preserved, RMS raised; compare to upward compression → same RMS, higher peak.
 
3.6 Ratio = 1 → off; ratio → ∞ → limiter.
Why: The gain computer is (threshold − level)·(1 − 1/ratio); ratio 1 gives gain 0 (off), infinite ratio gives threshold − level (full clamping). Oracle: 10 dB over threshold; ratio 4 → −7.5 dB gain; ratio 1 → 0 dB; ratio ∞ → −10 dB.
 
3.7 Soft knee = continuous slope; hard knee = step.
Why: Hard knee has a discontinuity at threshold that is audible on sustained material; soft knee interpolates over kneeWidth dB. Default knee 6 dB for musical, 0 dB for surgical. Oracle: sweep input across threshold; gain slope is continuous in soft-knee mode.
 
3.8 RMS is 3 dB below peak for a sine; use this to calibrate.
Why: RMS(sin) = A/√2, so peak = RMS + 3.01 dB. If your compressor's threshold is "−18 dBFS" it is −18 dBFS peak or RMS — specify which. Oracle: 0 dBFS sine → RMS meter reads −3.01 dBFS ± 0.01.
 
3.9 Detector choice: peak for transients, RMS for body.
Why: Peak catches 1-sample transients (hi-hat); RMS catches the average loudness of a note. A peak-only compressor over-reacts to clicks; an RMS-only compressor under-reacts to drum hits. Combo = max(peak, rms). Oracle: impulse + sustain → peak triggers gain reduction faster than RMS.
 
3.10 Upward compression for dialogue/vocals, parallel for drums.
Why: Upward compression raises only below-threshold material (quiet words get louder); parallel preserves transients by blending. Upward is transparent; parallel is characterful. Oracle: quiet passage + loud passage → upward raises quiet by 6 dB, leaves loud unchanged; parallel raises RMS of both but preserves peak of loud. 
 
4 · Nonlinearity and Aliasing (the #1 hidden bug)
 
4.1 tanh(g·x)/tanh(g) normalizes unity small-signal gain.
Why: tanh(g·x) for small x is g·x → the output is g× louder, so A/B is loudness-biased and the "drive" knob is really a gain knob. Dividing by tanh(g) fixes it. Oracle: small-signal (-60 dBFS) sine at drive 4 → output within 0.1 dB of input.
 
4.2 ADAA1 for high amplitude; ADAA2 for low; there is a documented crossover.
Why: ADAA1's difference-quotient correction is exact at high amplitude; ADAA2 uses a second antiderivative that is better at low amplitude but adds noise at very low amplitude. The crossover is around −40 dBFS in the literature; log it. Oracle: sweep −60 to 0 dBFS, compute alias-to-signal ratio for ADAA1, ADAA2, and trivial; assert the crossover matches your log.
 
4.3 4× oversampling at 48 kHz = 192 kHz; 32 taps/phase minimum.
Why: The aliasing fold-back of a 5 kHz tone at drive 4 sits at 19–24 kHz; 32 taps/phase with Kaiser β 8 gives ≥ 80 dB alias rejection. 8× for true-peak-critical (limiter, master saturator) → 384 kHz. Oracle: 5 kHz sine at drive 4; alias energy 19–24 kHz ≥ 12 dB lower with 4× than 1×, ≥ 3 dB more with 8×.
 
4.4 Anti-alias filter before the nonlinearity, anti-image after.
Why: Upsampling without AA → alias before the nonlinearity (irrecoverable). Downsampling without anti-image → alias from the fold. Both filters required. Oracle: bandlimited white through saturation; assert alias floor < −90 dBFS at 4×.
 
4.5 Asymmetric waveshaper → even harmonics; symmetric → odd.
Why: f(x) = f(−x) gives odd harmonics only (tanh, x·|x|); f(x) ≠ f(−x) gives even harmonics (tube-style). Choose based on instrument: odd for bass, even for vocal. Oracle: FFT of 1 kHz sine; symmetric shaper → 3k, 5k, 7k; asymmetric → 2k, 4k, 6k.
 
4.6 Compensate drive: multiply output by 1/g after tanh(g·x).
Why: Without it, small-signal gain is g (loudness-biased A/B) and the "drive" is really a gain. With it, only the nonlinearity changes. Oracle: small-signal gain = 1.00 ± 0.01 across drive 0.1–4.
 
4.7 Wavefolder sin(π·x) is 2π-periodic → aliases at π-fold points; needs ADAA.
Why: The fold point |x| = 0.5 is a discontinuity in the derivative → infinite odd harmonics. ADAA smooths this. Oracle: sweep amplitude; assert alias floor < −80 dBFS with ADAA + 4×.
 
4.8 Add −90 dBFS pink noise after saturation to mask zipper.
Why: ADAA residue and quantization noise can be audible on quiet passages; adding a noise floor at −90 dBFS masks them without audible effect. This is what analog equipment actually does (thermal noise). Oracle: quiet passage, saturation with/without floor → measure THD+N on both; the floor version is not measurably cleaner but is perceptually smoother. 
 
5 · Time-Based and Spatial Craft
 
5.1 Linear interpolation in delay lines is an HF rolloff; use cubic (Hermite).
Why: Linear interpolation is a 2-tap FIR with a sinc² magnitude; it rolls off HF by up to 3 dB at Nyquist. Cubic Hermite has flatter response. Oracle: delay a 10 kHz sine; linear interp = −3 dB rolloff; cubic = −0.5 dB.
 
5.2 |g| < 1 is necessary, not sufficient, for a delay in feedback.
Why: A lowpass filter in the feedback loop adds phase; at the cutoff frequency the open-loop gain can exceed unity even with |g| < 1. Add margin: |g| ≤ 0.99 with a filter, |g| ≤ 0.999 without. Oracle: 0.99 feedback with a 1 kHz LPF in loop → 60 s tail, no divergence.
 
5.3 All-pass coefficient |g| < 1 for stability; g = 1 is a pure delay.
Why: y = −g·x[n] + x[n−D] + g·y[n−D]; at g = 1 the loop is lossless (pure delay); at g > 1 it grows. Schroeder allpasses use g = 0.7 for diffusion. Oracle: g = 0.7 → IR decays; g = 1 → IR is delayed impulse; g > 1 → grows.
 
5.4 Pre-delay 20–40 ms on reverb sends preserves the transient.
Why: The direct sound must reach the listener before the first reflection; otherwise the reverb smears the attack. 20 ms is roughly the ear's temporal integration window. Oracle: impulse response has zero energy in the first 20 ms; attack transient is preserved.
 
5.5 FDN: Hadamard matrix is orthogonal, always works.
Why: The Hadamard matrix has H·Hᵀ = N·I — the feedback is lossless (up to the delay attenuation) and the delays decorrelate perfectly. No need to "tune" it. Oracle: decay time tunable, tail smooth, no periodic modes.
 
5.6 Partitioned convolution for long IRs; FFT size = 2 × partition length.
Why: A full-length FFT adds N samples of latency (the whole IR length). Partitioned convolution splits the IR into P partitions of length N, FFTs each, overlaps-adds. Latency = N, not the full IR. Oracle: live reverb latency ≤ 256 samples; measured via impulse loop-back.
 
5.7 Chorus depth ≤ delay length or index wraps.
Why: If depth > base delay, the read index goes negative and wraps to the end of the buffer → glitch every cycle. Keep depth < 0.9·base. Oracle: chorus with depth = 1.1× base → periodic glitch; with depth = 0.5× → clean. 
 
6 · Measurement Craft (the truth layer)
 
6.1 LUFS is gated (BS.1770), not averaged.
Why: Un-gated averaging includes silence and quiet passages → wrong target on real music. BS.1770 gates 400 ms blocks at −70 LUFS absolute and −10 LU relative. Oracle: EBU 3341 sequence → −23.0 LUFS ± 0.1.
 
6.2 True peak requires 4× oversampling minimum; the standard filter is 48-order, 4-phase FIR.
Why: Peak-sample meters miss inter-sample peaks; true-peak is the maximum of the reconstructed continuous waveform. The ITU filter is 12.04 dB attenuating (compensated by gain) and flat to 20 kHz. Oracle: 997 Hz sine at −0.1 dBFS → 4× meter reads ≤ 0.0 dBTP and ≥ −0.1 dBTP.
 
6.3 FFT is for display, not for gain decisions.
Why: FFT magnitude is not RMS; an FFT bin's value depends on window, frame size, and overlap. Use RMS for gain, FFT for display. Oracle: 1 kHz sine at −6 dBFS → FFT peak reads −6 dBFS with Hann, −3 dBFS with rectangular (coherent gain 1/2).
 
6.4 Window matters: Hann for display, Blackman-Harris for measurement.
Why: Hann has −31 dB sidelobes (fine for visual); Blackman-Harris has −92 dB (needed for accurate spectral measurement). Oracle: 1 kHz sine + 2 kHz at −60 dBFS; Hann shows 2 kHz at −50 dBFS (masked by sidelobe); BH shows −60 dBFS.
 
6.5 Correlation is per-band, not just total.
Why: Total correlation = +0.8 can hide a −0.5 at 80 Hz that collapses on mono. Per-band correlation reveals phase problems per octave. Oracle: hard-pan 80 Hz left, 5 kHz right → total correlation ≈ 0, band correlation: low = +1, high = +1 (both mono), but the two bands are uncorrelated → check mono-sum level per band.
 
6.6 Property-based tests: superposition, time-invariance, determinism.
Why: Any LTI system (filter, gain, delay) passes render(a) + render(b) = render(a+b) in the linear regime. Determinism = same input twice, bit-identical. Time-invariance = process(t + δ) = output(t + δ). These catch almost all filter bugs. Oracle: white noise through a biquad; superposition error < 1e-6.
 
6.7 Reset test: two resets = same output.
Why: If state is not fully cleared by reset, the second reset gives different output. This catches hidden state in coeffs, detector history, or cached values. Oracle: reset(), process(signal), capture; reset(), process(signal), capture; assert bit-identical.
 
6.8 NaN injection: one block, no propagation.
Why: Any NaN in → NaN out, unless guarded. The guard should be at the node boundary: if (!isFinite(out[i])) out[i] = 0. Oracle: inject NaN at sample 100; assert block 1 has NaN, block 2 has silence, no NaN in output.
 
6.9 Flaky test = 5 runs + variance, not a retry.
Why: A flaky test that passes 4/5 times is hiding a real race or a nondeterministic source (Math.random, uninitialised memory, scheduler). Retrying hides it. Run 5, log all, mark FLAKY. Oracle: the 5th-run log shows variance; escalate, don't retry.
 
6.10 Golden vectors from an independent f64 reference, not from your f32 code.
Why: If the golden comes from your code, a bug becomes the "spec". Generate golden from libebur128 / scipy / inspector in f64; your f32 output must match within tolerance. Oracle: f32 output vs f64 golden → error < 1e-5 (f32 machine epsilon × 1e6 samples ≈ 1e-1 for uncompensated sums, so use Kahan). 
 
7 · Architecture Craft
 
7.1 Node interface: process(in, out), never in-place.
Why: In-place processing breaks bypass (input destroyed), breaks null tests (you can't compare bypassed to active), and breaks any future parallel path. Separate buffers, always. Oracle: bypass → out === in byte-identical.
 
7.2 Every node declares latency and state serialization.
Why: Latency is a graph property (sum along the path), not a per-node value; the host compensates. State serialization is required for deterministic replay and preset recall. Oracle: serialize → reset → deserialize → process → identical output.
 
7.3 Bypass preserves state; reset clears state.
Why: Bypass is "signal off, state on" (a bypassed reverb keeps its tail, so un-bypassing produces no click). Reset is "signal off, state off" (fresh start). Conflating them produces clicks. Oracle: bypass mid-tail → un-bypass → tail continues; reset mid-tail → un-bypass → silence.
 
7.4 Parameter smoothing: one-pole at k-rate is enough for most; a-rate only for gain.
Why: Most parameters (EQ coefficients, thresholds) can be recomputed per block (k-rate). Gain needs a-rate smoothing because a step in gain is a click. Oracle: sweep threshold at block rate → no click; step gain without smoothing → click.
 
7.5 Latency compensation is a graph property.
Why: A multiband chain has three paths, each with a latency; the shorter paths must be delayed to match. The graph computes total latency, the host reports it, the compensation delays each path. Oracle: three-path split + sum → identical to bypass (null test passes).
 
7.6 Cache-friendly processing: complete one node before starting the next.
Why: The audio buffer is L1-resident (a few KB); if you interleave processing of node A and B, the buffer evicts and refetches. Process the whole buffer through A, then the whole buffer through B. Oracle: measure wall-clock on 512-sample blocks × 20 nodes → interleaved is 2–5× slower.
 
7.7 Avoid virtual dispatch in inner loops.
Why: 100-sample block, per-sample virtual call = 100 vtable lookups per node per block; with 20 nodes at 48 kHz = 96,000 lookups/s, measurable overhead. Use function pointers or template specialization. Oracle: inner-loop direct call vs virtual call → 10–30 % CPU difference.
 
7.8 Power-of-two delay lines: mask, not modulo.
Why: index & (size−1) is one instruction; index % size is a divide (20–40 cycles on x86). A 200-sample delay line at 48 kHz = 9.6 M modulos per second saved. Oracle: 200-sample delay line → bitmask is 5–10× faster.
 
7.9 No allocations in the audio path.
Why: new/malloc on the RT thread can block for milliseconds; the audio callback deadline is ~10 ms. Pre-allocate all buffers at construction. Oracle: instrument malloc in the audio callback → zero calls during playback.
 
7.10 One code path for offline and real-time; only block size differs.
Why: "Sounds different when rendered" is a block-size bug: a compressor whose attack crosses block boundaries, or a filter whose state is per-block instead of per-sample. Same code path fixes it. Oracle: render the same audio at block sizes 32, 64, 512, 2048 → bit-identical output. 
 
8 · Performance Craft
 
8.1 SIMD the sample loop, not the block loop.
Why: for (i = 0; i < blockSize; i++) y[i] = biquad(x[i]) vectorizes with wasm simd128 or AVX; for (block) process(block) doesn't. The compiler can auto-vectorize the inner loop if the biquad state is a scalar array. Oracle: 512-sample biquad, scalar vs wasm simd128 → 3–4× speedup.
 
8.2 Denormal flush beats FTZ because it is portable.
Why: FTZ/DAZ is a CPU feature (x86 MXCSR, ARM FPSCR); WASM has no equivalent. Add 1e-20 to state or use x + 1e-20 − 1e-20 and the flush is portable. Oracle: long reverb tail → CPU time flat, no spike.
 
8.3 Precompute sin/cos for biquad when parameter is constant.
Why: The RBJ biquad calls sin(w0) and cos(w0) twice per parameter change; if fc and Q don't change between blocks, cache the coefficients. Oracle: constant-fc filter → 10× fewer trig calls.
 
8.4 Partitioned convolution for IRs longer than 100 ms.
Why: A 2-second IR at 48 kHz = 96,000 samples = 187 blocks of 512; full-length FFT is 96,000-point FFT per block = unusable. Partitioned convolution: P = 188 partitions, FFT size 1024, ~10 MFLOP/s. Oracle: 2 s IR, live reverb → latency ≤ 256 samples, CPU ≤ 5 %.
 
8.5 Cache the detector's history across blocks, not within.
Why: A compressor's envelope state carries across blocks; if you reset it per block, the attack/release behaviour is wrong and the block boundary creates a click. Oracle: process a 1 kHz tone across 512-block boundaries → gain smooth, no click at boundaries.
 
8.6 Lock-free ring buffer for UI → audio thread communication.
Why: A mutex on the audio thread can block for milliseconds → dropouts. A lock-free SPSC ring buffer with atomics is the standard pattern. Oracle: 1000 parameter changes/s → no dropped blocks (block count matches).
 
8.7 Caching: cache biquad coefficients per block, not per sample.
Why: sin(w0), cos(w0), tan(w0/2) per sample = 3 trig per sample = 144,000 trig/s per filter. Compute per block, use per sample. Oracle: constant-fc filter → 10× faster. 
 
9 · Perceptual and Domain Craft
 
9.1 Ear is most sensitive at 1–5 kHz (Fletcher-Munson).
Why: Equal-loudness contours dip at 3–4 kHz; a 1 dB change at 3 kHz is perceived as ~3 dB at 100 Hz. This is why presence boosts are small and bass boosts are large. Oracle: pink noise − 3 kHz +3 dB → perceived louder than 100 Hz +3 dB.
 
9.2 Room mode f = c / (2·L); c = 343 m/s at 20 °C.
Why: A 3 m dimension has a fundamental at 57 Hz and harmonics at 114, 171, 228 Hz. This is why room corrections target narrow modes. Oracle: sine at 57 Hz → resonance peak; at 60 Hz → flat.
 
9.3 Pre-ringing of linear-phase FIR is ±N/2 samples before the impulse.
Why: A linear-phase FIR of length N is symmetric around N/2; its impulse response has pre-ringing for N/2 samples before the main peak. This is why linear-phase filters sound "pre-echoey" on transients. Oracle: impulse through linear-phase FIR → pre-ringing visible at −N/2 samples.
 
9.4 3 dB = half power; 6 dB = double amplitude.
Why: Power P = V²/R; doubling V gives 4× P = 6 dB. Halving power = −3 dB. This is why loudness perception and dB scales differ: LUFS is a power measure, dBFS a voltage measure. Oracle: double amplitude → +6.02 dBFS; halve power → −3.01 LU.
 
9.5 Simultaneous masking: loud tone masks nearby quiet tones.
Why: A −20 dBFS tone at 1 kHz masks a −40 dBFS tone at 1.1 kHz (adjacent) but not at 2 kHz (2 octaves up). This is why you can have 20 dB of distortion on a loud note without hearing it. Oracle: 1 kHz at −20 + 1.1 kHz at −40 → second inaudible; 1 kHz at −20 + 2 kHz at −40 → second audible.
 
9.6 Loudness is not level; LUFS is not dBFS.
Why: A 1 kHz sine at −14 LUFS has a peak of −11 dBFS (since LUFS is a filtered, gated power measure). A 100 Hz sine at −14 LUFS has a peak of −11 dBFS too — different peaks, same LUFS. Oracle: two sines at same LUFS, different peaks; assert LUFS equal, peaks differ.
 
9.7 A/B loudness match before comparing; louder always sounds better.
Why: The ear's frequency response flattens with level (Fletcher-Munson); +1 dB is heard as "clearer" and "more detailed". Match LUFS before comparison or the louder one wins. Oracle: render two versions; match LUFS within 0.1; the one that sounded better at mismatched levels sounds different at matched.
 
9.8 Transient sensitivity: ~1 ms onset.
Why: The ear detects attack in ~1 ms; a compressor attack slower than 5 ms lets the click through; faster than 0.5 ms smooths it. This is why drum compressors have 1–10 ms attack, not 50 ms. Oracle: 1 kHz tone burst with 1 ms onset; compressor attack 5 ms → click passes; 0.5 ms → click smoothed. 
 
10 · Contract and Process Craft (per your Builder Contract)
 
10.1 Red test first, always, even for "obvious" fixes.
Why: A fix without a red test is a fix without a definition of "broken". The red test is the specification; the green test is the proof. Oracle: every step in the plan has a red artifact before the green.
 
10.2 No claim without command + output + timestamp.
Why: "It works" is not evidence; the command that produced the output is evidence. Oracle: every ledger entry has commands and outputs fields non-empty.
 
10.3 Golden vectors from independent f64 reference, never from your own code.
Why: Your code passing its own golden is circular; independent reference is the oracle. Oracle: golden vector hash matches sha256(f64_reference_output).
 
10.4 Ledger append-only; corrections are new entries.
Why: Rewriting history hides bugs; append-only makes the sequence auditable. Oracle: ledger hash chain verifies; any reordering breaks the hash.
 
10.5 Manager gate = message, not status change.
Why: The step stays ACTIVE until the manager responds in writing; auto-passing is a contract violation. Oracle: gate request logged; step status ACTIVE; manager response logged; then DONE.
 
10.6 Backup plan per phase before it is needed.
Why: Context full, rate limit, tool failure, flaky test — each has a defined recovery. Write the plan at phase start, not at failure time. Oracle: backup-{{phase}}.md exists before the phase begins.
 
10.7 Hash lock resume: STATE.md hash must match ledger.jsonl tail.
Why: If the hash mismatches, the state file and ledger disagree; you are resuming from stale state. Stop and escalate. Oracle: resume protocol checks hash, fails on mismatch, logs HASH_MISMATCH. 
 
11 · Anti-Patterns to Recognise in the Wild (learn to smell them)
 
11.1 DCBlocker(48000) — argument is R, not sr. Explodes. (Your app's own trap.)
 
11.2 fc = 0.5·sr — tan(π·fc/sr) = tan(π/2) = ∞. Clamp at 0.49.
 
11.3 Symmetric attack/release — "pumpy"; always separate coefficients.
 
11.4 Fixed biquad at low fc without state interp — zipper noise on sweep.
 
11.5 Oversampling without AA filter — aliasing before nonlinearity, irrecoverable.
 
11.6 ADAA without fallback — division by 0 on constant input → NaN.
 
11.7 True peak without 4× oversampling — under-reports by up to 3 dB; a "−1 dBTP" master can hit 0.0 dBTP.
 
11.8 Dither before bit reduction — dither must see the final signal; otherwise it re-quantizes.
 
11.9 Sidechain without HPF — kick ducks bass every beat; the "pumping" everyone complains about.
 
11.10 "Ratio 1:1" written as ratio 0 — ratio is 1 = off, 0 is undefined.
 
11.11 Feedback delay with |g| < 1 but an LPF in loop — open-loop gain can still exceed 1; add margin.
 
11.12 Allpass with g = 1 — pure delay, not reverb; no diffusion.
 
11.13 Convolution reverb with N-sample latency and no compensation — audible comb filtering.
 
11.14 "Mono bass" by HPF on S channel without phase check — phase inversion at crossover; mono-sum dips.
 
11.15 Detector that sleeps when gain = 0 dB — bypass→active transitions click.
 
11.16 Bypass that resets state — un-bypass produces a click; state should persist.
 
11.17 "Reset" that doesn't clear detector history — second render differs from first.
 
11.18 Flaky test retried instead of fixed — hides a real race or nondeterminism.
 
11.19 Golden vector generated from your own code — a bug becomes the spec.
 
11.20 "It should work" — the four words that end every Pristine Builder session. 
 
Status Block (per contract)
STEP: 200-IQ building tips for FlowDAW DSP/mixing/mastering
STATUS: DESIGN SPEC — not DONE, not gate-evidenced in code
CLAIM: 70+ curated tips across numerical discipline, filter/dynamics/nonlinearity/time-based craft, measurement, architecture, performance, perceptual domain, contract process, and anti-patterns.
EVIDENCE: inline "Why" cites physics/math (Fletcher-Munson, BS.1770, RBJ bilinear transform, DAFX ADAA, LR4 all-pass, Hadamard orthogonality, Kahan summation, TDF-II stability, bilinear prewarp, 4× true-peak FIR, EBU 3341, Hermite interpolation).
HASH: N/A — no code executed
NEXT: pick the 3 tips most relevant to your current red test; derive the oracle from the "Why"; run red → green → null → mutation → ablation; checkpoint.
BLOCKERS: none for the list; runtime verification requires your harness + EBU 3341 sequences.
GATE REQUESTS: none.
 
The single highest-leverage tip in this list, if you only remember one: #10.1 — red test first, even for "obvious" fixes. Everything else follows from that discipline. A 200-IQ engineer is one who knows the oracle before writing the code.