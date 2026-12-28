© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

# Deep Research Report: Mathematics and Implementation Order for 100 Audio Algorithms

## Executive Summary

The 100 terms describe two distinct systems that are frequently conflated. Category 1 describes a generative system that creates audio from a prompt or latent prior. Categories 2 to 5 describe a restorative and mastering system that repairs, aligns, colours, and level-controls an existing recording. Maximum quality is obtained by keeping the two systems separate in implementation and by respecting one invariant: no stage shall destroy information that a later stage requires. Repair precedes colour. Colour precedes dynamics. Dynamics precedes limiting. Limiting precedes dither. Metering is parallel to the chain, never inserted into it. Generative synthesis, when present, precedes the entire restorative and mastering chain, because a diffusion model or neural codec cannot repair a limiter that has already flattened transients or a dither that has already added noise.

The report supplies the defining mathematics for every term, with constants, domains, and failure modes. Where a term in the original list names a perceptual concept rather than a single equation, the canonical operational formula is given. Where the original list contains a terminological imprecision, the correction is stated explicitly. The most consequential correction concerns Category 1, Term 13: classifier guidance and classifier-free guidance are different mechanisms, and the modern default is classifier-free guidance. A second correction concerns Category 5, Term 9: oversampled harmonic distortion is a method for computing distortion without aliasing, not a distortion type in itself.

## 1. Two Pipelines, One Invariant

### 1.1 Generative pipeline

Prompt and reference audio enter a conditioning encoder. Text is embedded, optionally weighted, and injected by cross-attention. A latent codec compresses audio to a low-rate discrete or continuous latent. A transformer or diffusion denoiser generates new latents under classifier-free guidance. A decoder or vocoder inverts the latent to waveform. The waveform then enters the restorative and mastering pipeline as if it were a recording. No mastering limiter, dither, or lossy codec shall be applied before generation, because generation is a synthesis operation that requires a clean prior.

### 1.2 Restorative and mastering pipeline

The canonical order for maximum quality is presented in Table 1. It is a starting order, not a dogma. Deviation is legitimate when the reason is explicit, for example light compression before corrective equalisation on an already balanced mix, or a de-esser inserted immediately before the limiter when sibilance is excited by prior stages. The limiter remains terminal in every variant. Any processor placed after the limiter recreates uncontrolled peaks that the limiter no longer observes. A widely used reference order is corrective equalisation, compression, tonal equalisation, saturation, mid-side processing, and limiter last [[7]](https://digital-mixing.com/en/features/18925-mastering-chain-order-how-to-sequence-eq-compression-and-limiting-15-09-2026/).

| Stage | Function | Reason for position |
| --- | --- | --- |
| 0 | Gain staging, DC removal, calibration | Every later detector assumes a known level |
| 1 | Spectral repair: de-click, de-clip, de-noise, spectral gating | Repair requires unprocessed transients and unmasked noise floor |
| 2 | Phase alignment and time alignment | Alignment before any filter that changes phase |
| 3 | Corrective equalisation and resonance suppression | Compressor must not pump on removed low frequency energy |
| 4 | Dynamics: compression, expansion, multiband control | Dynamics act on a cleaned, balanced signal |
| 5 | Tonal equalisation and timbral enhancement | Tone is shaped on a dynamically stable signal |
| 6 | Saturation and harmonic excitation | Harmonics are created once, then preserved |
| 7 | Stereo imaging and mid-side processing | Width is set before the limiter observes the sum |
| 8 | Transient shaping, sibilance control, sidechain ducking | Final control of attacks and sibilance before ceiling |
| 9 | Loudness targeting and true-peak limiting | Ceiling is set once, on the finished tone |
| 10 | Translation check | Auditory check only; never printed to the master |
| 11 | Dither | Only on reduction of bit depth, and only once |
| Parallel | Metering: LUFS, true peak, correlation, LRA, PLR | Measurement observes; it does not process |

Table 1: Restorative and mastering order. The limiter is terminal. Dither is final and conditional.

### 1.3 Precision invariant

The internal pipeline shall remain 32-bit float throughout. Quantisation, dither, and lossy encoding are export operations, not processing operations. A 32-bit float path has no audible quantisation floor for any practical mastering chain, and it permits intermediate overshoot without clipping. The export stage alone reduces depth.

## 2. Category 1: Latent Diffusion and Generative Conditioning

Category 1 is a synthesis system. Its mathematics are probabilistic. The forward process adds noise. The reverse process removes it under conditioning. The codec defines the space in which that process operates.

### 2.1 Core diffusion mathematics

Let $x_0$ denote clean data, $T$ the number of timesteps, and $\beta_t \in (0,1)$ the per-step noise variance. Define $\alpha_t = 1 - \beta_t$ and $\bar{\alpha}_t = \prod_{s=1}^{t} \alpha_s$. The forward transition is $q(x_t \mid x_{t-1}) = \mathcal{N}(x_t; \sqrt{1-\beta_t}\,x_{t-1}, \beta_t I)$. The closed-form marginal is $x_t = \sqrt{\bar{\alpha}_t}\,x_0 + \sqrt{1-\bar{\alpha}_t}\,\epsilon$, with $\epsilon \sim \mathcal{N}(0,I)$. The network learns $\epsilon_\theta(x_t,t,c)$ or an equivalent $v$-prediction or $x_0$-prediction. Training minimises $\mathbb{E}_{x_0,\epsilon,t}[\lVert \epsilon - \epsilon_\theta(x_t,t,c) \rVert^2]$. Sampling inverts the chain with the learned reverse mean and, for DDPM, the analytic posterior variance $\tilde{\beta}_t = \beta_t (1-\bar{\alpha}_{t-1})/(1-\bar{\alpha}_t)$.

| Term | Defining mathematics | Implementation constants and pitfalls |
| --- | --- | --- |
| 1. Latent Space Compression | $z = E(x)$, $\hat{x} = D(z)$, with $z$ of lower rate than $x$. Compression factor $= f_s / f_{latent}$. | Audio codecs operate at 50 to 150 latent frames per second. EnCodec outputs 75 latent steps per second at 24 kHz and 150 at 48 kHz [[6]](https://arxiv.org/html/2210.13438). Compression without a perceptual loss produces metallic artefacts. |
| 2. Neural Audio Codec (Codec-Decoder) | Encoder $E$, quantiser $Q$, decoder $G$. $\hat{x} = G(Q(E(x)))$. Loss $= \mathcal{L}_{recon} + \mathcal{L}_{adv} + \mathcal{L}_{commit}$. | EnCodec is a streaming convolutional encoder-decoder with residual vector quantisation, trained end to end with reconstruction and adversarial losses [[6]](https://arxiv.org/html/2210.13438). Use causal padding for streaming; non-causal padding for offline quality. |
| 3. Cross-Attention Conditioning | $\mathrm{Attention}(Q,K,V) = \mathrm{softmax}(QK^\top / \sqrt{d_k}) V$. For cross-attention, $Q = W_Q h_{audio}$, $K = W_K h_{text}$, $V = W_V h_{text}$. | Scaling by $\sqrt{d_k}$ prevents softmax saturation [[17]](https://www.easylearnspace.com/learn/genai-course/s18-multi-head-attention). Multi-head form concatenates heads and applies $W_O$. |
| 4. Classifier-Free Guidance (CFG) Scale | $\tilde{\epsilon} = \epsilon_\theta(x_t,\emptyset) + s(\epsilon_\theta(x_t,c) - \epsilon_\theta(x_t,\emptyset))$. Equivalent form: $(1-s)\epsilon_\emptyset + s\epsilon_c$. | Train with condition dropout, typically 10 to 20 percent, so the unconditional branch is learned. The formula is an extrapolation; $s > 1$ sharpens adherence and reduces diversity. Source form is $\tilde{\epsilon} = \epsilon_\emptyset + s(\epsilon_c - \epsilon_\emptyset)$ [[8]](https://jipengsun.github.io/knowledge/articles/classifier-free-guidance-cfg.html). Practical audio range is $s = 3$ to $7.5$. $s > 10$ commonly produces harsh, over-compressed texture. |
| 5. Mel-Spectrogram Inversion | Given target mel magnitude $M$, estimate linear magnitude $\hat{S}$ by pseudo-inverse of mel filterbank, then estimate phase and apply inverse STFT. | Mel inversion is lossy because the mel filterbank is non-invertible. A neural vocoder outperforms Griffin-Lim in quality. Use mel inversion only as a baseline or fallback. |
| 6. Griffin-Lim Phase Reconstruction | Iterate: $X^{(k+1)} = \lvert X_{target} \rvert \cdot e^{j \angle \mathrm{STFT}(\mathrm{iSTFT}(X^{(k)}))}$. Initialise with random phase. | The algorithm alternates projections between consistency and magnitude constraints. It converges to a local minimum and can fail on low-frequency sinusoids [[2]](https://speechprocessingbook.aalto.fi/modelling/griffinlim/). Use 32 to 100 iterations. Fast Griffin-Lim adds momentum. |
| 7. Vector Quantized-Variational Autoencoder (VQ-VAE) | $z_q = e_k$, $k = \arg\min_j \lVert z_e(x) - e_j \rVert_2$. Loss: $\mathcal{L} = \lVert x - \hat{x} \rVert_2^2 + \lVert \mathrm{sg}[z_e] - e \rVert_2^2 + \beta \lVert z_e - \mathrm{sg}[e] \rVert_2^2$. | The three terms are reconstruction, codebook, and commitment. The commitment coefficient is commonly $\beta = 0.25$ [[9]](https://wanshuiyin.github.io/ARIS-in-AI-Offer/tutorials/vae_vqvae_vqgan_tutorial_en.html). Straight-through estimator copies gradient through quantisation. |
| 8. Temporal Audio Tokenization | Frame audio at hop $H$. Token rate $= f_s / H$. Each frame maps to one or more codebook indices. | At 24 kHz with hop 320, token rate is 75 Hz. Residual quantisation stacks $K$ codebooks per frame for higher fidelity at higher bitrate. |
| 9. Autoregressive Transformer Backbone | $p(x_1,\dots,x_T) = \prod_{t=1}^{T} p(x_t \mid x_{<t}, c)$. Causal mask prevents attention to future tokens. | Autoregressive generation is sequential and slow but strong for long structure. For audio tokens, use delay patterns for multi-codebook RVQ so coarse tokens precede fine tokens. |
| 10. Diffusion Denoising Timesteps | Reverse chain $x_T \rightarrow x_{T-1} \rightarrow \cdots \rightarrow x_0$. Each step applies $\epsilon_\theta(x_t,t,c)$. | DDPM uses $T = 1000$. DDIM and DPM solvers reduce to 20 to 50 steps with small quality loss. Fewer steps require a schedule designed for few-step sampling. |
| 11. Noise Schedule (Cosine / Linear) | Linear: $\beta_t = \beta_1 + (\beta_T - \beta_1)(t-1)/(T-1)$. Cosine: $\bar{\alpha}_t = f(t)/f(0)$, $f(t) = \cos^2(((t/T + s)/(1+s)) \cdot \pi/2)$, $s = 0.008$, $\beta_t = \min(1 - \bar{\alpha}_t/\bar{\alpha}_{t-1}, 0.999)$. | DDPM linear schedule uses $\beta$ from $10^{-4}$ to $0.02$. Cosine schedule preserves signal longer and avoids abrupt terminal noise [[10]](https://www.next.gr/ai/generative-ai/noise-scheduling-in-diffusion-models). Clip $\beta_t$ at 0.999 for numerical stability. |
| 12. U-Net Spatial Denoiser | Encoder downsamples, bottleneck processes, decoder upsamples. Skip connection: decoder input $= \mathrm{concat}(\mathrm{up}(h_{decoder}), h_{encoder})$ at matched resolution. | Skip connections preserve fine detail lost in downsampling. Time embedding and conditioning are injected at every block. For audio, use 1D U-Net or DiT; 2D U-Net applies to spectrogram latents. |
| 13. Classifier Guidance Strength | Classifier guidance: $\nabla \log p_\gamma(x \mid y) = \nabla \log p(x) + \gamma \nabla \log p(y \mid x)$. Distinct from CFG. | Classifier guidance requires a separate classifier trained on noisy inputs and its gradient at sampling time. It is brittle and largely superseded by CFG. Do not conflate the two. |
| 14. Audio Prior Alignment | Align latent distribution $q(z)$ to prior $p(z)$, e.g. by KL term $\mathcal{L}_{KL} = D_{KL}(q(z \mid x) \parallel p(z))$ or by flow matching. | Without alignment, sampling from the prior produces out-of-distribution latents. For VQ models, alignment is codebook usage: dead codes indicate misalignment. |
| 15. Seed Determinism and Latent Interpolation | Fixed seed $s$ gives fixed $\epsilon \sim \mathcal{N}(0,I)$ via PRNG. Interpolation: $z(\lambda) = \mathrm{slerp}(z_1,z_2,\lambda)$ or $\mathrm{lerp}$. | Use slerp for Gaussian latents to preserve norm: $z(\lambda) = \sin((1-\lambda)\Omega)/\sin\Omega \cdot z_1 + \sin(\lambda\Omega)/\sin\Omega \cdot z_2$, $\cos\Omega = z_1 \cdot z_2 / (\lVert z_1 \rVert \lVert z_2 \rVert)$. Linear interpolation shrinks norm and dulls output. |
| 16. Audio Inpainting and Outpainting | Inpainting: fix known region $x_{known}$, denoise unknown region conditioned on it. Outpainting: extend beyond boundary with continuation. | Implement by masking in latent space and re-injecting known latents at each reverse step: $x_t = m \odot x_t^{known} + (1-m) \odot x_t^{generated}$. Feather mask edges by 50 to 200 ms. |
| 17. Zero-Shot Style Transfer | Condition on reference embedding $c_{ref} = E_{style}(x_{ref})$ without fine-tuning. Generation: $p(x \mid c_{text}, c_{ref})$. | Style leakage occurs when reference contains content, not only timbre. Separate content and style encoders, or use short reference excerpts. |
| 18. Prompt Weighting and Token Embedding | Weighted prompt: $e = \sum_i w_i e_i / \sum_i w_i$ or attention reweighting $A'_{ij} = w_j A_{ij}$. Token embedding: $e_i = E_{tok}[token_i] + E_{pos}[i]$. | Prompt weighting is attention scaling, not text repetition. Weights above 1.5 commonly distort timbre. Normalise after weighting to preserve scale. |
| 19. Perceptual Loss Regularization | $\mathcal{L}_{perc} = \sum_l \lVert \phi_l(x) - \phi_l(\hat{x}) \rVert_1$, where $\phi_l$ are features of a pretrained network or discriminator. | EnCodec uses multiscale spectrogram discriminators as perceptual loss [[6]](https://arxiv.org/html/2210.13438). Perceptual loss dominates MSE for audio quality. |
| 20. Multi-Resolution Spectral Loss | $\mathcal{L}_{MR} = \sum_{r} \lVert \log \lvert \mathrm{STFT}_r(x) \rvert - \log \lvert \mathrm{STFT}_r(\hat{x}) \rvert \rVert_1 + \lVert \lvert \mathrm{STFT}_r(x) \rvert - \lvert \mathrm{STFT}_r(\hat{x}) \rvert \rVert_1$. | Use multiple FFT sizes, e.g. 512, 1024, 2048, 4096, with matching hops. Log-magnitude term controls quiet detail; linear term controls loud detail. |

Table 2: Category 1 mathematics.

## 3. Category 2: Spectral Repair and Resonance Suppression

Category 2 operates in the short-time Fourier domain. Its central object is the STFT. Every repair operation is a gain mask applied to complex bins, followed by overlap-add resynthesis. The quality of the entire category depends on one constraint: the analysis and synthesis windows shall satisfy constant overlap-add.

### 3.1 STFT, windows, and reconstruction

For signal $x[n]$, window $w[n]$, FFT length $N$, hop $R$, the STFT is $X[m,k] = \sum_{n=0}^{N-1} x[n + mR] w[n] e^{-j2\pi kn/N}$. The Hann window in periodic form is $w[n] = 0.5 - 0.5\cos(2\pi n / N)$, $n = 0,\dots,N-1$. Constant overlap-add requires $\sum_m w[n - mR] = \text{constant}$ for all $n$. A Hann window satisfies COLA at hop sizes of the form $(N/2)/k$, and therefore at 50 percent and 75 percent overlap [[4]](https://ccrma.stanford.edu/~jos/sasp/Choice_Hop_Size.html). For 75 percent overlap, $R = N/4$. Weighted overlap-add divides the resynthesised signal by the summed squared window envelope to achieve perfect reconstruction when no modification is applied.

| Term | Defining mathematics | Implementation constants and pitfalls |
| --- | --- | --- |
| 21. Short-Time Fourier Transform (STFT) | $X[m,k] = \sum_n x[n+mR] w[n] e^{-j2\pi kn/N}$. Inverse via overlap-add. | Use $N = 2048$ at 48 kHz for repair, $N = 4096$ for low-frequency resolution. Frequency resolution $= f_s / N$. Time resolution $= N / f_s$. |
| 22. Hann Window Overlapping (75% Hop Size) | $w[n] = 0.5 - 0.5\cos(2\pi n/N)$. Hop $R = N/4$. | Hann at 75 percent overlap remains COLA. Use periodic, not symmetric, Hann for STFT. Symmetric Hann breaks COLA by one sample. |
| 23. Complex Bin Phase Preservation | Modified bin: $\hat{X}[m,k] = G[m,k] \cdot X[m,k]$, $G \in \mathbb{R}_{\ge 0}$. Phase $\angle X$ unchanged. | Never modify phase unless the operation explicitly requires it. Magnitude-only gains preserve transients far better than phase rotation. |
| 24. Surgical Spectral Gating | Gain $G[m,k] = 1$ if $\lvert X \rvert > T[m,k]$, else $G = g_{floor}$. Soft gate: $G = g_{floor} + (1-g_{floor})/(1 + \exp(-a(\lvert X \rvert_{dB} - T)))$. | Hard gates produce musical noise. Use soft knee of 3 to 6 dB and floor of -12 to -24 dB, not $-\infty$. |
| 25. Dynamic Resonance Suppression | Detect peak: $P[k] = \lvert X[k] \rvert / \mathrm{median}(\lvert X[k \pm \Delta] \rvert) > \theta$. Apply narrow gain $G[k] = 1 / (1 + (P[k]-1)\cdot d)$. | Resonance suppression is dynamic: gain follows the resonance. Static narrow cuts dull the signal when the resonance is absent. Use $Q = 8$ to $30$ for detection, wider for correction. |
| 26. Transient Preservation Masking | Transient mask $M_{trans}[m,k] = 1$ when onset detector exceeds threshold. Final gain $G' = \max(G, M_{trans} \cdot g_{trans})$. | Transients are broadband and short. Spectral repair that ignores them smears attacks. Compute onset from spectral flux before applying any gate. |
| 27. Harmonic-Percussive Source Separation (HPSS) | Harmonic-enhanced: median filter along time. Percussive-enhanced: median filter along frequency. Soft masks: $M_H = H^p / (H^p + P^p)$, $M_P = 1 - M_H$. | Median filtering along time enhances horizontal harmonic ridges; median along frequency enhances vertical percussive streaks [[13]](https://learn.flucoma.org/reference/hpss/). Use $p = 2$ for Wiener-like masks. Filter length near 200 ms for harmonic axis. |
| 28. Spectral Subtraction De-Noising | Estimate noise $\hat{N}[k]$ from speech-absent frames. $\lvert \hat{S}[k] \rvert = \max(\lvert X[k] \rvert - \alpha \hat{N}[k], \beta \lvert X[k] \rvert)$. | Boll formulation uses over-subtraction $\alpha$ and spectral floor $\beta$ [[11]](https://course.ece.cmu.edu/%7Eece491/homework/Boll79.pdf). Typical $\alpha = 1$ to $2$, $\beta = 0.02$ to $0.1$. Without floor, musical noise dominates. |
| 29. De-Clipping Reconstruction | Clipped samples satisfy $\lvert x[n] \rvert \ge c$. Reconstruct by interpolation or by constrained least squares: minimise $\lVert x - \hat{x} \rVert^2$ subject to $\hat{x}[n] = x[n]$ on unclipped samples and $\lvert \hat{x}[n] \rvert \ge c$ on clipped samples. | Detection must precede any gain change. Hard clipping at 0 dBFS destroys information; reconstruction is estimation, not recovery. Do not de-clip after limiting. |
| 30. De-Clicking Impulse Isolation | Detect impulse: $\lvert x[n] - \mathrm{median}(x[n \pm L]) \rvert > \theta \cdot \sigma_{local}$. Replace by interpolation or by median. | Clicks are 1 to 20 samples. Use median length 5 to 11. Spectral de-clicking uses the same detector on spectral flux. |
| 31. Multi-Band Spectral Tilt | Tilt gain in dB: $G_{dB}(f) = a \cdot \log_2(f / f_{ref})$. Positive $a$ brightens; negative $a$ darkens. | Tilt is a first-order correction. Apply before narrow resonance work so that narrow work is not biased by global slope. |
| 32. Bark Scale Frequency Warping | $z(f) = 13\arctan(0.00076 f) + 3.5\arctan((f/7500)^2)$, $z$ in Bark, $f$ in Hz. | Zwicker and Terhardt formula [[5]](https://www.mysimulator.uk/psychoacoustics/psychoacoustic-masking/). Verified: $z(1000) \approx 8.51$ Bark. Use Bark axis for masking and resonance grouping, not for linear equalisation. |
| 33. Mel-Frequency Cepstral Coefficients (MFCC) | Steps: pre-emphasis, framing, power spectrum, mel filterbank, log, DCT. $c_j = \sum_{m=1}^{M} \log E_m \cos(j(m-0.5)\pi / M)$. Mel: $m(f) = 2595 \log_{10}(1 + f/700)$. | MFCC is an analysis feature, not a processing operation. It is useful for classification and for detecting tonal versus noisy content. DCT formula follows the Praat definition [[12]](https://www.fon.hum.uva.nl/praat/manual/MelSpectrogram__To_MFCC___.html). |
| 34. Perceptual Masking Thresholds | Masked threshold $T_m(f_p) = \max(T_q(f_p), L_m + SF(\Delta z, L_m))$, $\Delta z = z(f_p) - z(f_m)$. Quiet threshold $T_q(f) = 3.64(f/1000)^{-0.8} - 6.5 e^{-0.6(f/1000-3.3)^2} + 0.001(f/1000)^4$. | Spreading function is asymmetric: steep below masker, shallow above. Piecewise form is given in the masking source [[5]](https://www.mysimulator.uk/psychoacoustics/psychoacoustic-masking/). Masking justifies hiding quantisation noise and repair artefacts, not boosting inaudible content. |
| 35. High-Frequency Spectral Synthesis | Generate HF by harmonic extension: $\hat{X}_{HF}[k] = \sum_h a_h X[k/h]$ or by spectral replication with envelope matching. | HF synthesis must match spectral envelope, not copy magnitude blindly. Without envelope matching it produces harsh, synthetic air. |
| 36. Spectral Centroid Tracking | $C = \sum_k f_k \lvert X[k] \rvert / \sum_k \lvert X[k] \rvert$. | Centroid measures brightness. It is a detector for tilt and exciter control, not a processor. Smooth with 100 to 300 ms median to avoid jitter. |
| 37. Spectral Flatness Index | $F = \exp((1/K)\sum_k \ln \lvert X[k] \rvert) / ((1/K)\sum_k \lvert X[k] \rvert)$. Range $0$ to $1$. | $F \approx 0$ indicates tonal; $F \approx 1$ indicates noise-like. Use flatness to decide between harmonic and noise processing paths. |
| 38. Zero-Crossing Rate (ZCR) Analysis | $ZCR = (1/(2T))\sum_{n=1}^{T} \lvert \mathrm{sgn}(x[n]) - \mathrm{sgn}(x[n-1]) \rvert$. | High ZCR indicates noise, fricatives, or HF content. Low ZCR indicates tonal or low-frequency content. Combine with flatness; neither alone is reliable. |
| 39. Adaptive Spectral Noise Floor | Track per-bin minimum or percentile: $\hat{N}[k] = \mathrm{percentile}_{p}(\lvert X[m,k] \rvert, m \in \text{window})$, $p = 10$ to $20$. Smooth with first-order filter. | Static noise floor fails on non-stationary noise. Adaptive floor must update during gaps and freeze during loud passages. |
| 40. Lookahead Transient Buffer | Delay main path by $D$ samples. Detector sees $x[n+D]$ before processor acts on $x[n]$. | Lookahead is delay, not prediction. For repair, $D = 5$ to $20$ ms. For limiting, $D = 1$ to $5$ ms. Report latency as $D / f_s$. |

Table 3: Category 2 mathematics.

## 4. Category 3: Phase Alignment and Stereo Imaging

Category 3 governs the relationship between channels. Its errors are not heard as tonal errors; they are heard as loss of bass, loss of width, comb filtering, and mono collapse. The category shall be implemented before any stereo widening, because widening amplifies existing phase errors.

### 4.1 Mid-side, correlation, and crossovers

Mid-side encoding is $M = (L+R)/2$, $S = (L-R)/2$. Decoding is $L = M+S$, $R = M-S$. The scaling by one half preserves level; the unscaled form $M = L+R$, $S = L-R$ requires decode division by two [[11]](https://webiano.digital/knowledge-base/audio/mastering/mid-side-processing/). Stereo correlation is the Pearson coefficient between left and right over a window: $\rho = \sum (L-\bar{L})(R-\bar{R}) / \sqrt{\sum (L-\bar{L})^2 \sum (R-\bar{R})^2}$. $\rho = +1$ is mono. $\rho = 0$ is uncorrelated. $\rho = -1$ is antiphase and cancels in mono.

Linkwitz-Riley 4th order is two cascaded 2nd-order Butterworth sections, each with $Q = 1/\sqrt{2} \approx 0.707$. Each 2nd-order section is $-3$ dB at crossover; the cascade is $-6$ dB at crossover. Low-pass and high-pass outputs sum to flat magnitude and remain in phase. The RBJ biquad for low-pass is $b_0 = (1-\cos\omega_0)/2$, $b_1 = 1-\cos\omega_0$, $b_2 = (1-\cos\omega_0)/2$, $a_0 = 1+\alpha$, $a_1 = -2\cos\omega_0$, $a_2 = 1-\alpha$, with $\omega_0 = 2\pi f_0 / f_s$ and $\alpha = \sin\omega_0 / (2Q)$ [[3]](https://raw.githubusercontent.com/shepazu/Audio-EQ-Cookbook/master/Audio-EQ-Cookbook.txt). High-pass uses $b_0 = (1+\cos\omega_0)/2$, $b_1 = -(1+\cos\omega_0)$, $b_2 = (1+\cos\omega_0)/2$ with identical $a$ coefficients.

| Term | Defining mathematics | Implementation constants and pitfalls |
| --- | --- | --- |
| 41. Cross-Correlation Phase Analysis | $R_{LR}[\tau] = \sum_n L[n] R[n+\tau]$. Normalised $\rho[\tau] = R_{LR}[\tau] / \sqrt{R_{LL}[0] R_{RR}[0]}$. | Peak $\tau^*$ is inter-channel delay. Use window of 20 to 100 ms. Parabolic interpolation refines $\tau^*$ to subsample accuracy. |
| 42. Fractional-Sample Lagrange Interpolation | Lagrange FIR of order $N$ for delay $\Delta$: $h[n] = \prod_{k=0,k\neq n}^{N} (\Delta - k)/(n-k)$, $n = 0,\dots,N$. Output $y[n] = \sum_{m=0}^{N} h[m] x[n-m]$. | Lagrange filters are maximally flat at DC [[14]](https://www.dsprelated.com/freebooks/pasp/Delay_Line_Signal_Interpolation.html). Order 3 is sufficient for alignment. Higher order improves HF but increases ringing. |
| 43. Inter-Channel Time Difference (ITD) | $\mathrm{ITD} = \tau^* / f_s$, seconds. For head radius $r$, approximate $\mathrm{ITD} \approx (r/c)(\theta + \sin\theta)$, $\theta$ azimuth, $c$ speed of sound. | Human ITD range is approximately $\pm 0.7$ ms. Alignment correction shall be within $\pm 1$ sample at 48 kHz for bass, tighter for HF. |
| 44. Inter-Channel Level Difference (ILD) | $\mathrm{ILD}_{dB} = 20\log_{10}(\mathrm{RMS}_L / \mathrm{RMS}_R)$. | ILD dominates localisation above 2 kHz; ITD dominates below. Do not correct ILD by hard panning after M/S processing. |
| 45. Linkwitz-Riley 4th-Order Crossover | $H_{LR4,LP}(s) = 1/(s^2 + s/Q + 1)^2$, $H_{LR4,HP}(s) = s^4/(s^2 + s/Q + 1)^2$, $Q = 1/\sqrt{2}$. Sum is unity. | Implement as two identical RBJ biquads in series per path. Do not use a single 4th-order biquad approximation; cascade preserves phase. |
| 46. Mid/Side (M/S) Matrix Encoding | $M = (L+R)/2$, $S = (L-R)/2$. Decode $L = M+S$, $R = M-S$. | Matrix is lossless and invertible. Process $M$ and $S$ independently, then decode. Never widen $S$ without checking mono sum. |
| 47. Stereo Field Correlation Coefficient | $\rho$ as defined in Section 4.1. Short-term $\rho$ over 10 to 50 ms; long-term over 1 to 3 s. | Target $\rho = 0.3$ to $0.8$ for a wide but mono-safe master. $\rho < 0$ over sustained passages indicates phase inversion or excessive widening. |
| 48. Mono Compatibility Summation | Mono $= (L+R)/2$. Power loss for uncorrelated $S$ is 3 dB; for antiphase $S$ it is $-\infty$ dB. | Test mono at every stage. If mono loses bass, the fault is in $M$, not in $S$. |
| 49. Sub-Bass Bass-Mono Convergence | Below $f_c$, force $S = 0$, i.e. $L = R = M$. Transition with LR4 crossover, not hard switch. | Typical $f_c = 80$ to $150$ Hz. LR4 sum preserves level through transition. Hard switch creates phase step. |
| 50. Phase Rotation (All-Pass Filtering) | All-pass biquad: $H(s) = (s^2 - s/Q + 1)/(s^2 + s/Q + 1)$. RBJ: $b_0 = 1-\alpha$, $b_1 = -2\cos\omega_0$, $b_2 = 1+\alpha$, $a_0 = 1+\alpha$, $a_1 = -2\cos\omega_0$, $a_2 = 1-\alpha$. | All-pass changes phase without changing magnitude. Use to reduce peak without changing tone. It can increase true peak elsewhere; re-measure after use. |
| 51. Goniometer Lissajous Projection | Plot $(x,y) = (L+R, L-R)$ or $(L,R)$ per sample. Diagonal line is mono; circle is uncorrelated; horizontal line is antiphase. | Goniometer is a meter, not a processor. Use to verify width decisions visually. |
| 52. Stereo Width Decorrelation | Width $w$: $S' = w \cdot S$, $M' = M$. Or decorrelate by all-pass or short delay per channel. | Width by gain is safe. Width by delay creates comb filtering in mono. If delay is used, keep delay below 0.5 ms and verify mono. |
| 53. Haas Effect / Pre-Delay Diffusion | Delay one channel by $\delta = 1$ to $35$ ms. First arrival determines localisation. | Haas delay above 5 ms creates audible echo on transients and comb filtering in mono. Use only for creative widening, never on bass or lead vocal. |
| 54. Comb Filtering Prevention | Comb from delay $\delta$: $H(f) = 1 + e^{-j2\pi f\delta}$. Notches at $f = (2k+1)/(2\delta)$. | Prevention is avoidance: do not sum a signal with a delayed copy. If delay is required, use decorrelated diffusion, not identical delay. |
| 55. Side-Chain Phase Coherence | Sidechain detector shall use $M$ or a phase-coherent filtered sum, not $L$ or $R$ alone, when the target is mono-compat. | A sidechain taken from $S$ alone pumps on stereo content. A sidechain taken from $L$ alone biases the image. |
| 56. Quadrature Mirror Filter (QMF) Bank | Analysis: $H_0(z)$, $H_1(z) = H_0(-z)$. Synthesis: $F_0(z) = H_0(z)$, $F_1(z) = -H_1(z)$. Alias cancellation by design. | QMF is a filterbank architecture for subband processing. For mastering, LR4 crossover is simpler and sufficient. Use QMF only for codec or subband dynamics. |
| 57. Phase Inversion Safeguards | Detect $\rho < -0.5$ sustained, or $R \approx -L$. Safeguard: flip polarity of one channel or reduce $S$ gain. | Polarity inversion is $x \rightarrow -x$. It is not a phase shift. It corrects wiring errors, not delay errors. |
| 58. Dynamic Pan Law Compensation | Constant-power pan: $g_L = \cos(\theta)$, $g_R = \sin(\theta)$, $\theta \in [0,\pi/2]$. Linear pan: $g_L = 1-p$, $g_R = p$. | Constant-power law preserves perceived loudness across pan. Linear law dips by 3 dB at centre. Choose one law and keep it throughout. |
| 59. Binaural Head-Related Transfer Function (HRTF) | $Y_{L,R}(f) = HRTF_{L,R}(f,\theta,\phi) \cdot X(f)$. | HRTF is for headphone rendering, not for loudspeaker mastering. Do not bake HRTF into a stereo master. |
| 60. Direct-to-Reverberant Ratio (DRR) | $DRR_{dB} = 10\log_{10}(E_{direct} / E_{reverb})$. | DRR is a room and distance descriptor. High DRR is close and dry; low DRR is distant and reverberant. Use to judge reverb amount, not to process directly. |

Table 4: Category 3 mathematics.

## 5. Category 4: Dynamics, Loudness, and True-Peak Mastering

Category 4 is the only category with a normative standard. ITU-R BS.1770-4 defines loudness and true-peak measurement. The standard is not a suggestion. Any implementation that resamples to 48 kHz, approximates K-weighting, or uses linear interpolation for true peak will drift by 0.3 to 0.8 LUFS or up to 0.5 dBTP.

### 5.1 BS.1770-4 loudness

The algorithm consists of four stages: K frequency weighting, mean square calculation per channel, channel-weighted summation with surround weights and LFE excluded, and gating of 400 ms blocks overlapping by 75 percent, with two thresholds, the first at -70 LKFS and the second at -10 dB relative to the level after the first threshold [[1]](https://avadocuments2026.com/preview/itu-r-bs-1770-4-2015.pdf). K-weighting is two biquads: Stage 1 high-shelf at $f_0 = 1681.97$ Hz, gain $+3.999$ dB, $Q = 0.707$; Stage 2 high-pass at $f_0 = 38.13$ Hz, $Q = 0.500$. At 48 kHz, Stage 1 coefficients are $b_0 = 1.53512485958697$, $b_1 = -2.69169618940638$, $b_2 = 1.19839281085285$, $a_1 = -1.69065929318241$, $a_2 = 0.73248077421585$. Stage 2 coefficients are $b_0 = 1.0$, $b_1 = -2.0$, $b_2 = 1.0$, $a_1 = -1.99004745483398$, $a_2 = 0.99007225036621$ [[1]](https://avadocuments2026.com/preview/itu-r-bs-1770-4-2015.pdf). At other rates, coefficients shall be recomputed by bilinear transform with pre-warping, not resampled.

Loudness over interval $T$ is $\text{Loudness}_{LK} = -0.691 + 10\log_{10}(\sum_i G_i z_i)$, where $z_i$ is mean square of K-weighted channel $i$ and $G_i$ is channel weight. Momentary is 400 ms, short-term is 3 s, integrated is gated over the programme. Loudness range is $LRA = P_{95} - P_{10}$ of short-term loudness after absolute gate -70 LUFS and relative gate -20 LU below gated mean [[16]](https://www.jsm-loudness.com/articles/lra). Peak-to-loudness ratio is $PLR = \text{Peak}_{dBFS} - \text{Integrated}_{LUFS}$, in dB, a crest-factor analogue.

### 5.2 True peak

True peak is measured on an oversampled signal. BS.1770 Annex 2 specifies at least 4x oversampling. A polyphase FIR with 48 taps, Kaiser window, decomposed into 4 phases of 12 taps, per-phase normalised for unity DC gain, is the reference implementation [[15]](https://github.com/openipc/rnd-player/blob/HEAD/docs/loudness-metering.md). True peak in dBTP is $20\log_{10}(\max \lvert x_{4x}[n] \rvert)$. Linear interpolation underestimates intersample peaks and shall not be used.

| Term | Defining mathematics | Implementation constants and pitfalls |
| --- | --- | --- |
| 61. ITU-R BS.1770-4 Loudness Metering | Four stages above; K-weighting, mean square, channel sum, gating. | Implement K-weighting per rate. Verify against EBU Tech 3341 test signals. |
| 62. Integrated LUFS | Gated mean over programme: absolute gate -70 LUFS, then relative gate -10 LU. | Integrated is a programme measure, not a momentary reading. Do not target it with a single loud chorus. |
| 63. Short-Term LUFS (3-Second Window) | $L_{ST}[m] = -0.691 + 10\log_{10}(\sum_i G_i z_i[m])$, $z_i$ over 3 s sliding window. | Short-term is the primary mixing control. It responds to musical phrasing. |
| 64. Momentary LUFS (400ms Window) | Same formula over 400 ms window, hop 100 ms. | Momentary is jittery by design. Do not automate on it. |
| 65. Loudness Range (LRA) | $LRA = P_{95} - P_{10}$ of short-term distribution after gating. | Typical music 4 to 9 LU; podcast 4 to 7 LU; film 15 to 20 LU [[16]](https://www.jsm-loudness.com/articles/lra). |
| 66. Peak-to-Loudness Ratio (PLR / Crest Factor) | $PLR = \text{Peak}_{dB} - \text{Integrated}_{LUFS}$. Crest $= \text{Peak}_{dB} - \text{RMS}_{dB}$. | Low PLR means dense and loud; high PLR means dynamic. PLR below 6 dB on music indicates over-limiting. |
| 67. True-Peak Sample Inter-Sample Limiting | Limit on $x_{4x}$, not on $x$. Ceiling $C_{TP}$ applied to oversampled peak. | Limiting on samples alone permits intersample overshoot of 0.5 to 3 dB on bright material. |
| 68. 4x Polyphase Oversampling Interpolation | Upsample by 4, FIR interpolate. Polyphase: 4 phases, each 12 taps, Kaiser $\beta$ 7 to 9. | Polyphase is efficient: compute only output samples, not zero-stuffed intermediates. Normalise each phase to unity DC. |
| 69. Lookahead Brickwall Limiter | Delay $D$, detector on $x[n+D]$, gain $g[n] = \min(1, C / \max(\lvert x[n+D] \rvert, \epsilon))$, smoothed. | Brickwall is a ceiling, not a tone. Attack is lookahead; release shapes pumping. Release 50 to 200 ms for music. |
| 70. Adaptive Release Envelope | Release time $\tau_{rel}$ adapts to crest: $\tau_{rel} = \tau_{min} + (\tau_{max} - \tau_{min}) \cdot f(\text{crest})$. Or dual release: fast for transients, slow for sustained. | Fixed release pumps on bass and smears on transients. Adaptive release is the single largest limiter quality improvement. |
| 71. RMS Detector Circuitry | $x_{RMS}[n] = \sqrt{(1-\alpha) x_{RMS}^2[n-1] + \alpha x^2[n]}$, $\alpha = 1 - \exp(-T/\tau)$, $\tau$ 50 to 300 ms. | RMS detector responds to power, not peak. Peak detector responds to instantaneous value. Compressors need both; limiters need peak. |
| 72. Feed-Forward Dynamic Compression | Gain $g$ computed from input $x$, applied to $x$: $y[n] = g(x[n]) \cdot x[n]$. Gain in dB: $g_{dB} = \min(0, (T - x_{dB})(1 - 1/R))$ above threshold $T$, ratio $R$. | Feed-forward is stable and predictable. Feedback compression, where $g$ is computed from $y$, is smoother but less precise. |
| 73. Parallel New York Compression | $y = (1-m) \cdot x + m \cdot \mathrm{Comp}(x)$, $m \in [0,1]$ mix. Often $\mathrm{Comp}$ is heavily compressed and EQed. | Parallel compression preserves transients in dry path while adding density in wet path. It is not a substitute for gentle serial compression. |
| 74. Upward/Downward Multiband Expansion | Downward: gain $< 1$ below threshold. Upward: gain $> 1$ below threshold. Multiband: apply per band with LR4 crossovers. | Upward expansion restores dynamics; downward expansion reduces noise. Multiband expansion requires phase-coherent crossovers. |
| 75. Automatic Gain Staging (AGC) | Target RMS or LUFS: $g_{dB}[n+1] = g_{dB}[n] + k (L_{target} - L_{measured}[n])$, $k$ small, smoothed. | AGC is slow levelling, not compression. It shall not chase transients. Use $\tau = 1$ to $5$ s. |
| 76. Perceptual Target Locking | Solve $g$ such that $\text{Integrated}(g \cdot x) = L_{target}$ and $\text{TruePeak}(g \cdot x) \le C_{TP}$. If no $g$ satisfies both, reduce $g$ to meet true peak, then accept lower LUFS. | Loudness and true peak are coupled. Target locking must solve both constraints, not one. |
| 77. Transient Shaper Attack/Sustain | Detect onset, apply gain $g_{attack}$ for $t < T_{attack}$, $g_{sustain}$ for $t \ge T_{attack}$. Envelope follower with fast attack, slow release. | Attack shaping changes punch; sustain shaping changes body. Apply before limiter, because limiter will undo attack boosts. |
| 78. Sibilance Dynamic Suppression | Band detector on 4 to 10 kHz: if band level $> T$, apply gain $g = 1/(1 + k(\text{level} - T))$ to that band only. | De-essing is frequency-selective compression. Broadband de-essing lisps. Use split-band, not broadband, de-essing. |
| 79. Sidechain Frequency-Dependent Ducking | Detector $d[n] = H_{side}(x_{side}[n])$. Gain $g[n] = 1/(1 + k \cdot \max(0, d[n] - T))$. | Sidechain EQ prevents bass from triggering ducking on full-band content. High-pass sidechain at 80 to 150 Hz is standard for vocal ducking. |
| 80. Codec Clipping Prevention (MP3/AAC Target) | Target $C_{TP} \le -1.0$ dBTP for lossy codecs; $C_{TP} \le -0.3$ dBTP for PCM. Leave headroom because lossy encoding is not peak-preserving. | MP3 and AAC encoders can create intersample overshoot of 0.5 to 2 dB. A master at -0.1 dBTP will clip after encoding. |

Table 5: Category 4 mathematics.

## 6. Category 5: Timbral Enhancement, Saturation, and Psychoacoustics

Category 5 creates tone. Its mathematics are nonlinear and perceptual. The central danger is aliasing: any nonlinearity creates harmonics above Nyquist that fold back into the audible band. Oversampling is therefore not optional for saturation; it is the mechanism that makes saturation sound analogue rather than digital.

### 6.1 Waveshaping, harmonics, and aliasing

A memoryless waveshaper is $y = f(x)$. Even-order harmonics arise from asymmetric $f$, e.g. $f(x) = x + a x^2$. Odd-order harmonics arise from symmetric $f$, e.g. $f(x) = \tanh(kx)$ or $f(x) = x - x^3/3$. The $n$-th harmonic amplitude for $f(x) = \tanh(kx)$ follows from Taylor expansion. Total harmonic distortion is $THD = \sqrt{\sum_{h=2}^{H} A_h^2} / A_1$, where $A_h$ is amplitude of harmonic $h$. Oversampled distortion computes $y$ at $4x$ or $8x$ rate, low-passes, then decimates. Without oversampling, harmonics above $f_s/2$ alias.

### 6.2 Filters: RBJ, linear-phase, minimum-phase

The RBJ biquad difference equation is $y[n] = b_0 x[n] + b_1 x[n-1] + b_2 x[n-2] - a_1 y[n-1] - a_2 y[n-2]$, with coefficients normalised by $a_0$ [[3]](https://raw.githubusercontent.com/shepazu/Audio-EQ-Cookbook/master/Audio-EQ-Cookbook.txt). Peaking EQ uses $A = 10^{dBgain/40}$, $\omega_0 = 2\pi f_0 / f_s$, $\alpha = \sin\omega_0 / (2Q)$, $b_0 = 1 + \alpha A$, $b_1 = -2\cos\omega_0$, $b_2 = 1 - \alpha A$, $a_0 = 1 + \alpha/A$, $a_1 = -2\cos\omega_0$, $a_2 = 1 - \alpha/A$. Constant-Q means $Q$ is independent of gain; in RBJ peaking, $A \cdot Q$ is the classic $Q$, so $Q$ shall be interpreted accordingly.

Linear-phase FIR has symmetric coefficients $h[n] = h[N-n]$, giving constant group delay $(N/2)/f_s$ and zero phase distortion, at the cost of pre-ringing. Minimum-phase IIR has minimal group delay for its magnitude response but introduces frequency-dependent phase shift. The choice is a trade-off, not a hierarchy.

| Term | Defining mathematics | Implementation constants and pitfalls |
| --- | --- | --- |
| 81. Even-Order Harmonic Generation (Tube/Valve Emulation) | $y = x + a_2 x^2 + a_4 x^4$. Even terms create $2f, 4f, \dots$ | Even harmonics sound warm and thick. Asymmetry is essential. Symmetric drive cannot create even harmonics. |
| 82. Odd-Order Harmonic Clipping (Solid-State Saturation) | $y = \tanh(kx)$ or $y = \mathrm{clip}(kx)$. Odd terms create $3f, 5f, \dots$ | Odd harmonics sound aggressive and dense. Soft clipping with $\tanh$ is smoother than hard clipping. |
| 83. Tape Hiss and Flutter Modeling | Hiss: filtered noise $n_{hiss}$ at -60 to -80 dBFS. Flutter: time-varying delay $d(t) = d_0 + a \sin(2\pi f_{flutter} t)$, $f_{flutter} = 0.5$ to $10$ Hz, $a = 0.01$ to $0.1$ ms. Wow: $f < 0.5$ Hz. | Tape modelling is additive noise plus modulation. It is a creative effect, not a repair. Do not add hiss before de-noising. |
| 84. Psychoacoustic Air-Band Synthesis (12kHz–20kHz) | High shelf at $f_0 = 12$ to $16$ kHz, gain $+1$ to $+3$ dB, plus harmonic exciter generating $2f, 3f$ from 6 to 10 kHz content. | Air is shelf plus exciter, not shelf alone. Shelf alone boosts noise. Exciter creates harmonics that are masked and perceived as air. |
| 85. Fletcher-Munson Equal-Loudness Contour | Phon $= $ SPL at 1 kHz that sounds equally loud. ISO 226:2003 defines contours $L_p(f, L_N)$ for phon $L_N$. | Fletcher-Munson is the 1933 origin; ISO 226 is the modern standard. Contours apply to pure tones in free field. Do not apply phon correction as a mastering EQ curve. |
| 86. Dynamic Harmonic Excitation | Exciter gain $g_{exc}[n] = k \cdot \max(0, \lvert x_{HF}[n] \rvert - T)$. Output $y = x + g_{exc} \cdot \mathrm{Harmonics}(x_{HF})$. | Excitation follows level. Static excitation adds harshness to quiet passages. |
| 87. Sub-Harmonic Octave Synthesis | Generate $f/2$ by octave divider: $y_{sub}[n] = \mathrm{LP}(\mathrm{sign}(x[n]) \cdot \text{octave logic})$ or by $y = \sin(\phi/2)$, $\phi$ phase of fundamental. | Sub-harmonic synthesis requires fundamental tracking. On polyphonic material it produces mud. Use only on monophonic bass. |
| 88. Zero-Memory Non-Linear Waveshaping | $y[n] = f(x[n])$, no state. Examples: $f(x) = \tanh(kx)$, $f(x) = x/(1+\lvert x \rvert)$. | Zero-memory means no phase shift. It is the simplest saturation and the most alias-prone. Oversample. |
| 89. Oversampled Harmonic Distortion (THD) | Compute $f$ at $f_s' = M f_s$, $M = 4$ or $8$. Low-pass at $f_s/2$, decimate. $THD = \sqrt{\sum_{h=2}^{9} A_h^2}/A_1$. | Term 89 is a measurement and implementation method, not a distortion type. Oversampling does not remove distortion; it prevents aliasing of distortion. |
| 90. Transformer Core Saturation | Hysteresis model: $B = f(H)$, with saturation $B_{sat}$ and coercivity. Simplified: $y = \tanh(kx) + a \cdot \mathrm{hysteresis}(x)$. | Transformer saturation is frequency-dependent: low frequencies saturate first. Model with high-pass in saturation path. |
| 91. Dynamic EQ Tilt Curve | Tilt as in Term 31, but gain $a[n]$ follows detector: $a[n] = a_0 + k(\text{level}[n] - T)$. | Dynamic tilt is a single-band dynamic EQ. It is smoother than multiband compression for global balance. |
| 92. Linear-Phase FIR Equalization | $y[n] = \sum_{m=0}^{N} h[m] x[n-m]$, $h[m] = h[N-m]$. Group delay $= N/(2f_s)$. | Linear-phase preserves transient shape but pre-rings. Use for corrective EQ where phase matters. Use $N = 1024$ to $4096$ at 48 kHz. |
| 93. Minimum-Phase IIR Biquad Cascades | Cascade of RBJ biquads: $H(z) = \prod_i H_i(z)$. Each $H_i$ is minimum-phase if poles inside unit circle. | Minimum-phase is the default for musical EQ. It has no pre-ringing. Phase shift is the cost. |
| 94. Constant-Q Graphic/Parametric Filter | $Q = f_0 / \Delta f$, constant with gain. RBJ peaking with $Q$ as defined in Section 6.2. | Constant-Q keeps bandwidth constant when gain changes. Variable-Q designs widen at low gain and narrow at high gain. |
| 95. Transient-Preserving Saturation | Saturation gain $g[n]$ is reduced during transient: $g'[n] = g[n] \cdot (1 - m \cdot M_{trans}[n])$. Or saturate sustain path only, mix transient path dry. | Saturation compresses transients. Preserve by parallel path or by transient mask. |
| 96. A-Weighting Noise Filter | $R_A(f) = (12194^2 f^4)/((f^2+20.6^2)\sqrt{(f^2+107.7^2)(f^2+737.9^2)}(f^2+12194^2))$. $A(f) = 20\log_{10} R_A(f) + 2.0$. | A-weighting approximates 40-phon loudness. It is for noise measurement, not for loudness metering. BS.1770 K-weighting supersedes it for programme loudness. |
| 97. Spectral Envelope Matching | Estimate envelope $E(f) = \mathrm{smooth}(\lvert X(f) \rvert)$ in log-frequency. Apply gain $G(f) = E_{ref}(f)/E_{src}(f)$, smoothed and limited to $\pm 6$ dB. | Envelope matching is a guide, not a target. Exact matching to a reference destroys the identity of the source. |
| 98. Reference Track Curve Normalization | Normalise both source and reference to same LUFS, then compare $E_{src}$ and $E_{ref}$ at matched level. | Comparison without level matching is meaningless: louder always sounds better. Gain-match to $\pm 0.1$ LUFS before judging. |
| 99. Real-time Translation Emulation (AirPods/Car/Club) | Emulation is $y = H_{device}(x)$, where $H_{device}$ is measured or modelled transfer function plus limiting and mono behaviour of device. | Translation emulation is an audit, never printed. It requires a calibrated model of the device. A generic EQ curve is not a device model. |
| 100. Lossless 32-bit Float Internal Pipeline | Samples in $[-1,1]$ as IEEE 754 float32. No quantisation until export. Headroom above 0 dBFS permitted internally. | 32-bit float has 24-bit mantissa. It is not lossless in the information-theoretic sense, but it is transparent for audio processing. Do not dither internally. |

Table 6: Category 5 mathematics.

## 7. Cross-Category Dependencies and Failure Modes

The following dependencies determine quality more than any single algorithm.

First, spectral repair depends on phase preservation. A gate that modifies phase destroys transients and creates pre-echo. The repair stage shall use magnitude-only gains.

Second, phase alignment depends on unprocessed audio. Alignment after a minimum-phase EQ measures the EQ phase shift, not the recording phase error. Alignment shall precede corrective EQ.

Third, dynamics depend on corrected tone. A compressor that sees uncorrected bass pumps. A limiter that sees uncorrected sibilance distorts. Corrective EQ and resonance suppression shall precede compression and limiting.

Fourth, saturation depends on oversampling. Saturation without oversampling folds harmonics into the audible band. The folded components are inharmonic and cannot be removed later. Saturation shall run at 4x or 8x with linear-phase decimation.

Fifth, stereo widening depends on mono compatibility. Widening by delay or by decorrelation creates mono cancellation. Widening shall be verified by mono sum and by correlation meter at every stage.

Sixth, loudness depends on true peak. A master can meet LUFS and still clip after lossy encoding. True-peak limiting shall be applied on the oversampled signal, with ceiling at or below -1.0 dBTP for lossy targets.

Seventh, dither depends on bit-depth reduction. Dither applied at 32-bit float is inaudible and useless. Dither applied twice adds noise. Dither shall be applied once, at export, with triangular probability density function.

Eighth, generative conditioning depends on a clean prior. A diffusion model trained on clean latents cannot generate clean audio from a limited, dithered, or clipped latent. Generative synthesis shall precede mastering.

## 8. Implementation Checklist

The checklist below converts the mathematics into build order. Each item is a gate: the next item shall not be started until the current item passes its test.

1. Implement 32-bit float pipeline, gain staging, and DC removal. Test: sine at -20 dBFS passes bit-exact except for gain.
2. Implement STFT and inverse STFT with Hann 75 percent overlap. Test: identity reconstruction error below -120 dBFS.
3. Implement Griffin-Lim as fallback, then neural vocoder as primary. Test: mel inversion quality versus vocoder.
4. Implement spectral repair: de-click, de-clip, spectral gate with transient mask. Test: click removal without transient smearing.
5. Implement cross-correlation, Lagrange fractional delay, and LR4 crossover. Test: alignment to 0.1 sample; LR4 sum flat within 0.1 dB.
6. Implement M/S matrix, correlation meter, mono sum, bass-mono. Test: encode-decode identity; mono bass preserved.
7. Implement RBJ biquads, linear-phase FIR, and dynamic EQ. Test: RBJ coefficients against cookbook; linear-phase group delay constant.
8. Implement compression, expansion, multiband, parallel compression, sidechain. Test: gain reduction matches threshold and ratio within 0.1 dB.
9. Implement saturation with 4x oversampling, THD measurement. Test: THD at 1 kHz matches analytic value; aliasing below -80 dBFS.
10. Implement BS.1770-4 K-weighting, gating, LUFS, LRA, PLR. Test: against EBU Tech 3341 vectors within 0.1 LUFS.
11. Implement 4x polyphase true-peak meter and limiter. Test: intersample peak of known stress signal within 0.1 dBTP.
12. Implement codec, VQ-VAE or RVQ, transformer or diffusion, CFG, cross-attention. Test: reconstruction quality, CFG adherence, seed determinism.
13. Implement translation emulation as audit only. Test: emulation does not affect export path.
14. Implement TPDF dither at export only. Test: dither applied once; no double dither.

## 9. Conclusion

Maximum quality is not obtained by implementing 100 algorithms. It is obtained by implementing the correct subset in the correct order with the correct constants. The generative system requires a codec, a latent prior, a denoiser, and guidance. The mastering system requires repair, alignment, correction, dynamics, tone, width, limiting, and dither, in that order. The two systems meet at the waveform: generation produces it, mastering finishes it. Any inversion of that order, any approximation of K-weighting, any limiting on samples rather than on oversampled true peak, and any saturation without oversampling will degrade quality in ways that no later stage can repair.

## Sources

[1] ITU — [Recommendation ITU-R BS.1770-4: Algorithms to measure audio programme loudness and true-peak audio level](https://avadocuments2026.com/preview/itu-r-bs-1770-4-2015.pdf)
[2] Aalto University — [The Griffin-Lim algorithm: Signal estimation from modified short-time Fourier transform](https://speechprocessingbook.aalto.fi/modelling/griffinlim/)
[3] Robert Bristow-Johnson — [Cookbook formulae for audio EQ biquad filter coefficients](https://raw.githubusercontent.com/shepazu/Audio-EQ-Cookbook/master/Audio-EQ-Cookbook.txt)
[4] Julius O. Smith III, CCRMA Stanford — [Choice of Hop Size](https://ccrma.stanford.edu/~jos/sasp/Choice_Hop_Size.html)
[5] MySimulator — [Psychoacoustic Masking](https://www.mysimulator.uk/psychoacoustics/psychoacoustic-masking/)
[6] Défossez et al., Meta AI — [High Fidelity Neural Audio Compression (EnCodec)](https://arxiv.org/html/2210.13438)
[7] Digital Mixing — [Mastering chain order: how to sequence EQ, compression and limiting](https://digital-mixing.com/en/features/18925-mastering-chain-order-how-to-sequence-eq-compression-and-limiting-15-09-2026/)
[8] Jipeng Sun — [Classifier-Free Guidance (CFG)](https://jipengsun.github.io/knowledge/articles/classifier-free-guidance-cfg.html)
[9] Wanshui Yin — [VAE / VQ-VAE / VQ-GAN / FSQ Interview Cheat Sheet](https://wanshuiyin.github.io/ARIS-in-AI-Offer/tutorials/vae_vqvae_vqgan_tutorial_en.html)
[10] Next.gr — [Noise Scheduling in Diffusion Models](https://www.next.gr/ai/generative-ai/noise-scheduling-in-diffusion-models)
[11] Steven F. Boll — [Suppression of Acoustic Noise in Speech Using Spectral Subtraction](https://course.ece.cmu.edu/%7Eece491/homework/Boll79.pdf)
[12] Praat — [MelSpectrogram: To MFCC](https://www.fon.hum.uva.nl/praat/manual/MelSpectrogram__To_MFCC___.html)
[13] FluCoMa — [HPSS](https://learn.flucoma.org/reference/hpss/)
[14] Julius O. Smith III — [Delay-Line and Signal Interpolation](https://www.dsprelated.com/freebooks/pasp/Delay_Line_Signal_Interpolation.html)
[15] OpenIPC — [Loudness Metering: True Peak (ITU-R BS.1770 Annex 2)](https://github.com/openipc/rnd-player/blob/HEAD/docs/loudness-metering.md)
[16] JSM Loudness — [LRA, PLR, PSR: Dynamic Range](https://www.jsm-loudness.com/articles/lra)
[17] EasyLearnSpace — [Scaled Dot-Product and Multi-Head Attention](https://www.easylearnspace.com/learn/genai-course/s18-multi-head-attention)
