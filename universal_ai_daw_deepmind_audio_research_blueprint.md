© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

# Universal AI DAW, Noise-First Modal Synth & Dataset Workbench

## Master Blueprint, Complete Achievement Log, Acoustic Physics & Frontier Audio AI Architecture

---

## 1. Executive Overview & How to Save This Document

This document is a self-contained master reference capturing every feature, DSP block, machine learning workflow, acoustic physics safeguard, and architectural principle developed across our iterations.

* **How to save**: Copy the entire contents of this document into a plain-text or Markdown file named `universal_ai_daw_blueprint.md` (or update `architecture_and_research_guide.md` in your workspace) so you can keep it alongside your `index.html` workbench, audio stems, and dataset manifests.
* **Design philosophy**: Lightweight, deterministic, browser-native real-time synthesis (`AudioWorklet` + Web Audio API) paired with structured dataset curation, DDSP-style spectral fitting, multi-objective optimization, and a strict physical signal priority chain that prevents common mixing and mastering artifacts without heavy UI lag.

---

## 2. Complete Chronological Achievement Log (Iterations 1–6)

### Iteration 1–2: Live Web Audio / MIDI Modal Synth & Batch `.WAV` Stem Slicer
* **Lock-Free `AudioWorklet` Noise Generator**: Generates white ($0\text{ dB/oct}$), pink ($\approx -3\text{ dB/oct}$), and brown ($\approx -6\text{ dB/oct}$) noise per sample inside `AudioWorkletProcessor` so spectral character remains consistent across sample rates without blocking the main thread.
* **Noise-First Modal Resonator Bank**: Instead of starting from a pitched oscillator and layering noise on top, stochastic noise feeds resonant bandpass filter stages tuned to MIDI notes via:
  $$f = 440 \times 2^{(n + \text{bend} - 69)/12}$$
  with polyphonic voice allocation, voice stealing, velocity scaling, and `setTargetAtTime` / `linearRampToValueAtTime` parameter scheduling relative to `audioCtx.currentTime`.
* **Stereo Width & Click-Free Dual-Convolver Reverb**: Mid/Side stereo processing paired with dry/wet send buses, procedural/loaded impulse responses, and short crossfades between two `ConvolverNode` instances when changing room size or decay so IR swaps never click.
* **Performance & Telemetry**: Computer keyboard and Web MIDI input (`Note On`, `Note Off`, `Pitch Bend`, `CC` + MIDI Learn), 16-step sequencer, waveform oscilloscope, Lissajous XY display, Pearson stereo phase correlation ($r_{LR} \in [-1, +1]$), and RMS/peak/crest metering.
* **Batch `.WAV` Stem Prep & Slicing**: DC-offset removal, silence trimming, peak normalization, onset/energy boundary detection with pre-onset lookahead, zero-crossing snapping, short raised-cosine boundary fades, timbre auto-tagging (`percussive`, `harmonic`, `texture`), and JSON/CSV manifest export.

### Iteration 3: DDSP Inverse Spectral Fitter, 2D Latent Manifold & Slice QA
* **DDSP-Inspired Spectral Inverse Fitting**: Compares target stem/slice multi-band spectral distributions against candidate synthesizer configurations to move toward matching timbre coordinates automatically.
* **2D Latent Space & Bilinear Morphing**: Maps high-level timbre/space/resonance coordinates onto a 2D manifold so you can click, drag, or interpolate smoothly between presets and anchor points.
* **Dataset QA & Similarity Deduplication**: Flags near-clipped peaks, low-SNR segments, and high cosine-similarity duplicates across slices before manifest export.

### Iteration 4: Evaluation Harness, Streaming Steering & HITL Active Learning
* **Audio Evaluation & Regression Suite**: Measures spectral distance against a baseline render, boundary start/end discontinuity level, peak headroom, and offline render speed relative to real time.
* **Real-Time Conditioning & Crossfade Steering**: Uses live or orbital telemetry signals (energy, flux, centroid) to steer synthesis parameters smoothly without harsh jumps.
* **Active Learning & Human-in-the-Loop (HITL) Curation**: Ranks slices by boundary/SNR/similarity uncertainty so you review the highest-leverage candidates first (`Accept`, `Reject`, `Relabel`), feeding decisions back into class balancing and curated pack export.

### Iteration 5: Counterfactual Sensitivity, Pareto Optimizer & Drift/Leakage Audit
* **Multi-Objective Pareto Optimization**: Evaluates candidate patches across competing objectives—**spectral similarity**, **peak headroom**, and **stereo phase correlation**—and surfaces non-dominated Pareto-optimal points for one-click loading.
* **Counterfactual & Perturbation Testing**: Sweeps key parameters (such as drive, modal $Q$, stereo width, and reverb wet) to verify how much spectral character shifts and whether peak or phase safety margins hold.
* **Closed-Loop Curriculum Synthesis & Split Audit**: Synthesizes targeted examples for underrepresented classes when needed, assigns stratified `train` / `val` / `test` splits, and audits spectral distribution shift (KL divergence) plus cross-split cosine near-duplicate leakage.

### Iteration 6: Non-Negotiable Signal Priority Hierarchy, Spectral Repair & Hybrid AI
* **Hard-Enforced Signal Priority Chain**: Locks stems and buses to a physically sound execution order so upstream cleanup and gain staging always precede nonlinear shaping, dynamics, spatial width, and limiting.
* **Spectral Filtering, Repair & Masking**: Applies time-frequency gating/masking, click/hum attenuation, and sub-bass cleanup so noise beds and stems stay clean and sculpted.
* **Hybrid State-Space + Attention Conditioning**: Combines smooth linear-recurrence state tracking across time with attention-style rhythmic/harmonic anchor steps for sequence and latent generation.
* **One-Click Dynamic Auto-Mix & Auto-Master**: Automates gain staging, anti-IMD/anti-comb/anti-pump safeguards, stereo/reverb balance, and true-peak finishing cleanly.

---

## 3. The Non-Negotiable Signal Priority Hierarchy (Acoustic Physics & DSP Math)

Every stem and master bus must follow an unbreakable causal chain. Reordering stages causes nonlinearities, phase errors, or dynamics pumps to be amplified downstream.

```text
[0] Input Gain Staging & DC Offset Removal     -> Nominal ~ -18 dBFS RMS, zero DC bias
      │
      ▼
[1] Subtractive Spectral Repair & Masking      -> HPF rumble, taming noise floor & tonal artifacts
      │
      ▼
[2] Phase & Stereo Alignment (Anti-Comb)       -> Correlation check, mono bass (<120 Hz), safe Haas/IR
      │
      ▼
[3] Subtractive & Resonant Tonal EQ            -> Carve mud/resonances BEFORE nonlinear saturation
      │
      ▼
[4] Controlled Harmonic Saturation (Anti-IMD)  -> Gentle band-limited tanh/soft-clip with headroom
      │
      ▼
[5] Dynamic Range Control (Anti-Pumping)       -> Sidechain HPF + crest-aware attack/release
      │
      ▼
[6] Mid/Side Spatial Width & Send Reverb       -> Controlled M/S width + pre-delayed diffuse tail
      │
      ▼
[7] Master Bus Glue & True-Peak Limiting       -> Safe ceiling (e.g., <= -1.0 dBTP) with smooth release
```

### Preventing the Three Core Artifacts Mathematically

1. **Intermodulation Distortion (IMD)**:
   * A nonlinear waveshaper such as $y(x) = \tanh(gx)$ expands as:
     $$\tanh(gx) \approx gx - \frac{1}{3}(gx)^3 + \frac{2}{15}(gx)^5 - \cdots$$
   * When two tones $f_1$ and $f_2$ pass through together, cubic and higher terms produce sum and difference sidebands $mf_1 \pm nf_2$ (such as $2f_1 - f_2$ and $2f_2 - f_1$) that can be **inharmonic and dissonant**.
   * **Prevention**: Keep input drive/gain staged cleanly, filter out out-of-band energy first, cut muddy buildup before saturation, and keep harmonic drive controlled.

2. **Comb Filtering**:
   * Summing a signal $x(t)$ with a delayed copy $\alpha x(t - \tau)$ yields magnitude response:
     $$|H(f)| = \sqrt{1 + \alpha^2 + 2\alpha\cos(2\pi f\tau)}$$
   * Notches occur at frequencies where the phase shift is an odd multiple of $\pi$:
     $$f_k = \frac{2k + 1}{2\tau}, \quad k = 0, 1, 2, \dots$$
   * **Prevention**: Monitor cross-channel correlation $r_{LR}$, keep low frequencies mono-summed below $\sim 120\text{ Hz}$, and avoid short unmodulated delays ($\tau < 18\text{ ms}$) summing back at unity gain against dry signals.

3. **Pumped Transients**:
   * Fast-attack, slow-release compression triggered by unfiltered low-frequency energy causes sub hits to duck the entire mix ("pumping") or dull transient punch.
   * **Prevention**: High-pass filter the detector sidechain around $90\text{–}120\text{ Hz}$, use non-crushing attack times on transients, and scale release behavior to signal dynamics / crest factor ($L_{\text{peak}} - L_{\text{RMS}}$).

---

## 4. Lessons from Frontier Audio AI (Riffusion, Suno, Udio & DeepMind)

* **Riffusion / Spectrogram & Latent Diffusion**: Representing audio in time-frequency or latent space enables **spectral masking, inpainting, and smooth latent trajectory morphing** between distinct timbres.
* **Suno / Udio (Neural Audio Codecs & Transformers)**: Hierarchical discrete tokens (like RVQ codecs) separate broad musical structure from fine acoustic texture, while attention mechanisms capture motif structure across time.
* **DeepMind (DDSP, SoundStream, Lyria RealTime)**:
  * **DDSP (Differentiable Digital Signal Processing)** anchors neural control in interpretable oscillators, filters, noise, and reverbs—giving clean, alias-free synthesis and direct parameter control.
  * **Lyria RealTime** emphasizes **continuous, low-latency interactive steering** and smooth transitions rather than static, one-shot offline generation alone.
* **Hybrid State-Space Models (SSM / Mamba) + Attention**:
  * State-space recurrences ($h_t = \bar{A}h_{t-1} + \bar{B}x_t$) propagate long-horizon state smoothly with linear $O(N)$ step cost, making them ideal for evolving noise textures, envelopes, and low-CPU browser/edge execution.
  * Attention or anchor-step mechanisms lock onto sharp rhythmic/harmonic events so long sequences stay both fluid and structured.

---

## 5. Spectral Filtering, Repair & Masking Toolkit

* **Spectral Masking (Time-Frequency Gains)**: Apply soft masks $M(t, f) \in [0, 1]$ across frequency bands or frames to suppress unwanted noise floors, isolate transient bursts, or carve complementary space between stems without hard gating clicks.
* **Spectral Repair & Inpainting**: Attenuate localized tonal buzzes, clicks, or dropouts and interpolate neighboring spectral frames or harmonic/noise models across damaged regions.
* **Noise-First Sculpting**: Start with broadband or colored noise, shape broad spectral tilt, excite high-$Q$ modal resonators for pitch/body, and apply envelope/LFO modulation so textures breathe naturally.

---

## 6. Open-Source Music Datasets & License Hygiene

When sourcing open-source music or stems for training, fine-tuning, or evaluation, track licenses per asset:

* **Permissive / Commercial-Friendly Candidates (Verify Per-Track/Collection Terms)**:
  * **Slakh2100** (`CC BY 4.0`): Multi-track synthesized stems with MIDI alignment—great for stem mixing, spectral masking, and DDSP conditioning.
  * **GuitarSet** (`CC BY 4.0`) & **MusicNet** (`CC BY 4.0`): Useful for harmonic/pitch and modal/timbral analysis.
  * **FMA (Free Music Archive)**: Per-track Creative Commons licensing—filter strictly for `CC0`, `CC BY`, or `CC BY-SA` if commercial use is planned.
* **Research / Non-Commercial Benchmarks**:
  * **MUSDB18-HQ**, **MedleyDB**, and **MoisesDB**: Widely used for source separation evaluation under research/non-commercial terms.
  * **MTG-Jamendo** & **MusicCaps / Song Describer**: Useful for tagging, captioning, and retrieval research (check exact dataset/track licenses before redistribution).

---

## 7. Future-Proofing, CPU/GPU Efficiency & Recommended Next Steps

### Efficiency & Compatibility Rules
1. **CPU-First Zero-Lag Defaults**: Keep real-time audio inside `AudioWorklet` / native Web Audio nodes, keep default offline/optimization passes bounded and fast, and run heavy analysis only on demand or in small chunks.
2. **Hardware-Agnostic Architecture**: Keep DSP math and manifest schemas clean so they run smoothly on standard browser CPUs today and can connect to WebGPU, ONNX Runtime Web, or Python/PyTorch pipelines later.
3. **Versioned Reproducibility**: Store patch parameters, slice timestamps, normalization settings, HITL labels, and split assignments together in structured JSON/CSV manifests.

### Recommended Next Steps
1. **Save & Pair This Blueprint**: Save this document as `architecture_and_research_guide.md` next to your `index.html` workbench.
2. **Keep `index.html` Lightweight**: Use fast preview settings for offline renders, Pareto sweeps, and spectral analysis so browser interaction stays responsive.
3. **Build a Reusable Test Stem Pack**: Create 3–5 short `.WAV` test stems (percussive hit loop, resonant harmonic sequence, and evolving noise texture) to run repeatable eval, counterfactual, and split-audit checks.