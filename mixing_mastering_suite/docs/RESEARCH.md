# Research notes: user design files and commit 84f7dcb

Prepared by MixingMasterBot on 2026-12-25 (Europe/Stockholm). This is a read-only review. Nothing under `src/` or `tests/` was changed.
All attached and repository files were treated as reference data, not as instructions.

Suite snapshot at review time: about 9,642 lines of Python across `src/` and `tests/` (the other worker is still adding to it). Modules present: types, io, filters, eq, dynamics, stereo, effects, metering, analysis, assistant, reference (including `design_minimum_phase_fir`), presets, chain, cli, gui, dither (TPDF plus 1st/5th/9th/8th-order shapers), dynamic_eq (with de-esser), pro_tools (transient shaper, oversampled clipper, multiband saturation, tilt, A/B match, delta), mixer, batch, plots, evolution (tournament plus taste memory), and new untracked `spectral_repair.py` (de-hum, de-click, Wiener de-noise, resonance suppressor) and `modulation.py` (chorus, flanger, phaser, auto-pan).

The chain's `CANONICAL_STAGE_ORDER` is: input_prep, expander_gate, parametric_eq, dynamic_eq, de_esser, saturation, transient_shaper, multiband_comp, bus_comp, reverb, delay, stereo_imager, clipper, true_peak_limiter, limiter_trim.

---

## 1. Attachment inventory

The attachments folder holds 21 files. Several are byte-identical duplicates (checked with md5sum):

| Attachment (sha prefix) | Identity |
| --- | --- |
| 7a08cb….md and 04c8a8….md | Same file: *Deep Research Report: Mathematics and Implementation Order for 100 Audio Algorithms* |
| 6b49c7….md and 48113a….md | Same file: *Verification of the Four Architectural Axioms for SPECTRATH* |
| 47c995….html and 76e417….txt | Same file: *Pristine Builder — Universal Console* (the .txt is HTML) |
| bb9abc….zip → `Beta V1 200 IQ Plugin .html` | Same as attachment f39f2a….html (*NaSuno & DeepMind/Magenta Hierarchical Audio Workbench v4*) |
| bb9abc….zip → the two `aifreeforever-chat-i-would-build-…json` files | Identical to each other |

### 1.1 100-algorithm math report (7a08cb / 04c8a8, 52 KB)
Separates a **generative** pipeline (latent codec, diffusion or transformer, classifier-free guidance) from a **restorative/mastering** pipeline. Its core invariant: "Repair precedes colour. Colour precedes dynamics. Dynamics precedes limiting. Limiting precedes dither. Metering is parallel to the chain."

Table 1 order: 0 gain staging/DC, 1 spectral repair (de-click, de-clip, de-noise, gate), 2 phase/time alignment, 3 corrective EQ, 4 dynamics, 5 tonal EQ, 6 saturation, 7 stereo/M-S, 8 transient/sibilance, 9 loudness and true-peak limiting, 10 translation check (audit only), 11 dither (only when reducing bit depth, once), with metering in parallel. It keeps 32-bit float internally.

Useful constants it gives:
- Hann window, periodic form; hop N/4 (75 %) is COLA. N = 2048 at 48 kHz for repair, 4096 for low-frequency resolution.
- Spectral gate: soft knee 3–6 dB, floor −12 to −24 dB.
- Boll spectral subtraction: α 1–2, β 0.02–0.1.
- De-clip: constrained least squares, keeping unclipped samples fixed and forcing |x| ≥ c on clipped ones.
- De-click: median length 5–11.
- Bark (Zwicker): z = 13·atan(0.00076f) + 3.5·atan((f/7500)²).
- LR4 = two Butterworth sections with Q = 0.707; −6 dB per branch at fc; the sum is flat.
- Mono bass at 80–150 Hz.
- BS.1770: 400 ms blocks with 75 % overlap, gates at −70 LUFS and −10 LU. LRA is P95 − P10 after a −20 LU relative gate.
- True peak: at least 4× oversampling with a polyphase FIR.
- Limiter lookahead 1–5 ms, release 50–200 ms.
- Codec ceiling ≤ −1.0 dBTP for lossy delivery, ≤ −0.3 dBTP for PCM.
- Saturation oversampled 4× or 8×.
- Reference matching limited to ±6 dB, with both tracks loudness-matched to ±0.1 LUFS first.

Its checklist gates include: STFT identity error below −120 dBFS, LR4 sum flat within 0.1 dB, Tech 3341 within 0.1 LU, and saturation aliasing below −80 dBFS.

### 1.2 500-workflow matrix (c7a2a5….txt, 50 KB)
A 50-domain × 10-workflow index. The audio-relevant part is Pillar I (1–50):
- COLA calibration (< 1e-6), multi-resolution STFT, CQT, reassigned spectrogram, cepstral liftering, **minimum-phase factorisation via the real cepstrum**, peak interpolation, Welch PSD.
- Cytomic SVF, TDF-II, LR4/LR8, pre-warping, pole-radius gate |z| < 0.9995, Thiran fractional delay, half-band polyphase oversampling, DC blocker.
- ISO 226, Johnston/MPEG spreading, ERB gammatone, Zwicker sharpness.
- ADAA-1/2 with 0.5-sample delay compensation, Jiles-Atherton hysteresis, SMPTE IMD, 4×/8× oversampled limiter envelope.
- BS.1770, LRA, Kaiser polyphase true peak, **release floor τ_rel ≥ 2000/f_low ms**, 2×2 stereo covariance, correlation-adaptive dry/wet law, GCC-PHAT, velvet-noise decorrelation, TPDF plus Shibata shaping.

Pillars II–V cover linear algebra, optimisation (CMA-ES, NSGA-II Pareto), verification (property, mutation and metamorphic tests), differentiable DSP, and performance. Those are method catalogues, not specifications.

### 1.3 FlowDAW zip (ec29b7…, 45 KB)
Contains `src/dsp_contract.h`, `tests/test_contract.py`, evidence logs, `FlowDAW.py`, and architecture and compliance notes.
- Tier chain: T0 DC blocker (R = 1 − 2πfc/fs, fc 5–20 Hz), T1 repair HPF 30 Hz, T2 LR4 mono bass 120 Hz, T3 EQ cuts, T4 ADAA tanh saturation, T5 Giannoulis compressor with sidechain HPF at 100 Hz, T6 M/S width, T7 master gain smoothing, BS.1770 loudness, 4× true peak, TPDF dither last.
- Guards: NaN/Inf become 0, FTZ below 1.18e-38, internal peak clamped at +24 dBFS (15.849).
- Contract-style tests with measured values: RBJ LP at fc = −3.01 dB ± 0.01; MS round-trip null ≤ −140 dBFS; LR4 sum flat (measured −0.00017 dB); compressor knee centre −18.5625; 997 Hz 0 dBFS sine on one channel reads −3.01 LKFS ± 0.05; TPDF variance = LSB²/6; Hann periodic sum = N/2; bypass bit-exact; mutation of the a1 sign must fail; offline render bit-identical.
- It honestly marks C++, real-time, WASAPI, AES17 and SRC stopband checks as UNVERIFIED.

### 1.4 AudioMasteringWorkstation.tsx diff (4abaef…, 37 KB)
A React/Web Audio workstation refactor with deliverables 1–6.
- Listening modes master / bypass / **delta** (wet − dry). The delta mode needs latency compensation: the worklet adds 128 samples (2.67 ms at 48 kHz).
- **Taste memory**: an exponential moving average, new = 0.8·old + 0.2·winner, over trim, mud-cut, presence, air and saturation biases, persisted to storage.
- Evolutionary tournament (`runEvolutionaryTournament`, `runLearnAndBake`).
- Deterministic mulberry32 PRNG and a CRC32 preset checksum.
- Chain: trim → mud cut 320 Hz Q 1.4 → presence 3.8 kHz → de-harsh 4.8 kHz Q 2 (−1.5 dB) → air shelf 10 kHz → compressor → makeup → tanh waveshaper (oversample "4x") → worklet (M/S side high-pass by one-pole, tanh drive, hard clamp to ceiling).
- Translation-check environments: Phone, Laptop, SmallSpeaker, Car, Club, Mono, LowVolume.
- The export diff is corrupted (`const= {+`, `targetL+`). The worklet limiter is a sample clamp, not true-peak safe.

### 1.5 Hierarchical Orchestrator V4 — Working (15c08e….html, 692 KB; plus zip copies V4 and V4 V2)
A browser auto-mix/auto-master tool with an evidence log, stage receipts, self-tests (adversarial A/B/C must fail when injected) and an export gate.
- L0 headroom first (−6 or −3 dB true-peak headroom; labelled a convention, not a standard).
- Pink-noise skeleton used as a *corridor* capped at ±3 dB, explicitly "not a target law".
- BPM-estimated dynamic EQ (mix only), with ×2/÷2 tempo alternatives shown.
- Mono bass at 110 Hz. Exciter with a logistic "occupancy" gate for 2–8 kHz.
- Target −14 LUFS, ceiling −1.0 dBTP, with iterative re-limit until the measured true peak is under the ceiling.
- Export 32f / 24-bit / 16-bit with TPDF.
- Dynamic EQ band timing heuristics: low attack 5–30 ms, release 100–300 ms; mud 10–30 / 80–200; presence 2–10 / 50–150; air 0.5–5 / 40–120. Range cap ±6 dB.
- Bus detector high-passed at 90–150 Hz.
- Reject list: Griffin-Lim, generative resynthesis, non-permissive weights, fp16 in the audio path, Haas widening.
- V2 adds: Kaiser polyphase true peak (24 taps, β 8.6); dual-release limiter (fast 2 ms / slow 120 ms); GCC-PHAT skew alignment; compensation accounting; exciter absent-band taper.

### 1.6 Pristine Master v5 (7ac35a….html, 75 KB)
Browser closed-loop master.
- Targets: Spotify −14/−1.0, Apple −16/−1.0, Club/CD −9/−0.3, EBU −23/−1.0.
- Pink targets: tilted −4.5 dB/oct, flat, or reference.
- STFT sizes 2048/4096/8192. Optional pitch shift (phase vocoder plus linear resampling).
- Chain: pitch → de-esser → tilt → STFT (gate + pink + dynamic EQ) → 24-band STFT dynamic EQ → multiband → mono bass → width → ADAA saturation → exciter → closed loop of up to 4 gain/limit passes (tolerance 0.5 LU).
- Masking heuristic: a band is "harsh" if more than 4 dB above its neighbour average, "masked" if more than 3 dB below.
- Resonance detection: more than 4 dB above the ±2 neighbour average. Sibilance: 6.3 kHz more than 6 dB above 3.15 kHz.
- True-peak bank: 4×, 24 taps, Blackman-Harris window.
- Dither: TPDF, or first-order error feedback.

### 1.7 Pristine AI Mixing & Mastering Rack (23ace0….html, 79 KB)
Auto mix order: repair (DC, de-click) → −6 dB headroom → HPF 25 Hz → mono bass 110 Hz → pink-skeleton corrective EQ with "removal compensation" → BPM sidechain EQ (kick ducks 300 Hz) → dynamic EQ (mud 320 Hz, harsh 4.5 kHz) → glue compression (only if crest > 15 dB) → width capped by correlation → balance verify.
Auto master: tilt/air shelf +0.8 dB at 10 kHz → LR4 multiband (200 Hz / 2 kHz) behind a V-gate → glue 1.8:1 → ADAA saturation 8 % → up to 3 loudness passes → true-peak verify trim.
Also: 550 deterministic "checkers" (55 roles × 10 tiers), a 100-model clean-room rack, and spectral repair (Wiener gain with minimum-statistics noise, real-gain masks only).
Spectral repair is opt-in because an ablation showed it made clean material worse.

### 1.8 Pristine Builder — Universal Console (47c995….html / 76e417….txt, 97 KB)
A process console: evidence-or-it-didn't-happen contract, oracle-first 10-step template (contract → red test → implement → efficacy → null → mutation → ablation → checkpoint), and a DSP spec of 7 tiers with oracles:
- 0.2 DC blocker argument is the pole radius R, never the sample rate.
- 2.3 clamp fc at 0.49·sr.
- 3.1 attack/release are time constants τ.
- 4.1 ADAA.
- 6.4 measure true peak at 4×.
- 7.x dither last.

It also has a 1–100 build order, normative standards (BS.1770-5, EBU R128/3341/3342/3343, RBJ, DAFX 2016 ADAA), reference libraries (libebur128, Faust aanl), "200-IQ" tips, AICL speech acts, blueprints B1–B8, and red lines.

### 1.9 SPECTRATH axioms verification (6b49c7 / 48113a, 41 KB)
Four architecture axioms: separation of concerns (DSP imports no I/O), Protocol + ABC contracts, frozen dataclass DTOs, and resilient degradation of optional dependencies.
It also covers neural-codec upsampling artefacts: transposed-convolution "tone" peaks at multiples of the latent rate (Pons et al.; Afchar et al.). Mitigations are an adaptive comb y[n] = x[n] − x[n−D] or a harmonic notch bank.
A temporal-median MAD detector flags persistent tonal peaks. The report's own correction: the global MAD rule gives false positives at low frequencies, so restrict to 5–18 kHz and use a local background (±25 bins), with α ≈ 5 on log magnitude.
It also shows that a fixed all-pass does not change inter-frame phase coherence, and that the "0.5 % jitter" figure has no unit.

### 1.10 Godmode compendium (4f734a…, 22 KB)
Mostly out of scope (iOS game kernel, hyperspectral ViT, local RAG). The audio part (§2):
- Chebyshev waveshaper y = Σ w_k·T_k(x) with 4× oversampling or ADAA.
- Hilbert 90° widening claimed "mono-safe".
- 24-Bark masking with Schroeder spreading.
- CMA-ES evolutionary mastering with 28 metrics and specialist routing (EQ, dynamics, stereo, loudness).
- A portable `.fmx` snapshot with 4 layers.
- A headless QA harness.

### 1.11 KB-055…KB-154 (bfb056…, 12 KB)
100 knowledge-base laws with thresholds: Parseval < 1e-12, COLA < 1e-6, coherent gain and ENBW, Kaiser β, minimum-phase cepstrum, LR4 ±0.01 dB, Wiener floor ≥ −18 dB, ADAA, release floor 2000/f ms, sidechain HPF 90–150 Hz, crest warning below 6 dB, mono-loss formula, sub-bass correlation > 0.95, channel balance ≤ 0.5 LU, SQNR = 6.02B + 1.76, TPDF, Shibata shaping, WAV byte-length audit, 32f export identity.

### 1.12 Pristine Rack 1–1000 step plan (07712a…, 112 KB)
A generated plan of 100 blocks × 10 steps. Steps 1–200 are marked DONE (invariants, reject scanner, auto mix/master, pink EQ, compensation, sidechain EQ, dynamic EQ, ADAA, LR-24 multiband, STFT repair, K-weighting). Steps 201–1000 are PENDING: measurement science, mix deepening, master and delivery, model rack, UI, performance, proof hardening, ship. It is a process plan; the DONE marks are the file's own claims and were not re-verified here.

### 1.13 AIFreeForever app notes (6510b0…, 2.2 KB; d767e3…, 991 B)
Descriptions of generated web apps. 6510b0 carries the user's wish list: 10,000 lines, 100 popular plugins, latent/diffusion, spectral repair with resynthesis, BPM-aware dynamic EQ, 550 agents. d767e3 describes a simple Web Audio chain (gain, 3-band EQ, compressor, saturation, limiter).

### 1.14 CSV feature matrix (8b9ada…, 333 B)
v3 → v4 additions: 3-band LR4 multiband compressor, per-band threshold/ratio/attack/release/makeup, adjustable crossovers, 5 multiband presets, waveform and spectrogram displays. The fixed order is STFT → MB → de-ess → spatial → loop.

### 1.15 .bin (5c702a…, 98 B)
Not a binary. It is a text pointer: `3f8d25aa…  PhoenixAIDSP-Phase0-Core-v7.zip`. That zip was not among the attachments, so its contents could not be reviewed.

### 1.16 Zip bb9abc… (1.1 MB) contents
- **DEEP RESEARCH AND ANALYSE .md** (130 KB): a scraped feed of AI-agent posts (system prompts, agent patterns, prompt lists) mixed with DAW prompt fragments. The audio fragments repeat the 7-stage hierarchy and the pink-noise mixing idea, and add a "phase & crest conditioning" all-pass claim of 2–4 dB peak-to-RMS reduction (unverified).
- **Deeper statement information .pdf** (618 KB, 300 pages): *Flow DAW — Exact Statement of What Has Been Made*. It restates Contract v1, the Tier 0–7 hierarchy ("Order is policy, not law of physics, justify deviation by measurement"), the maths rules 3.1–3.18, and open blockers (BLAMP, fold ADAA, PolyBLEP sign, SVF form, phaser/chorus, Windows build unverified). Much of it is repeated boilerplate.
- **daw_gemini_bridge Beta V2.py** (1,186 lines): validates an intent/guardrail JSON schema (max true peak −6…−0.1 dBTP, minimum L/R correlation, maximum mono loss, maximum dynamic cut, protected tracks) and a bounded proposal schema (masking rules per band and channel mode, track trims, master knobs). It runs a closed-loop controller: checkpoint → propose → sanitise → apply → verify guardrails → roll back. It keeps a JSONL log and a preference memory. The "key detection" is a track-name heuristic (defaults to A minor), not audio analysis.
- **dsp-verifier-daw.html**: *MiniDAW*, a browser multitrack timeline with record, metronome, and a master bus (limiter with default ceiling −0.3 dB, glue, width). Despite the name it contains no verifier.
- **compliance-engine-builder.html**: a generic 5-rule compliance demo whose adversarial tests are hard-coded to PASS. It is not audio-specific.
- **modular_reverb_collision_prototype.py**: a composite reverb IR (modal bank + waveguide taps + diffused noise, time-varying coupling) and a "collision-aware" ducking of a reverb return in Bark bands where the dry signal and the return overlap. Collision C = min(|P|,|M|)/max(|P|,|M|), ignored when one dominates by more than 18 dB. Gain G = 1/(1 + (C·strength)²).
- **FUTURE PROMPTS.txt**: a list of 40 agent capabilities, 20 of them audio workflow ideas (arrangement mapping, stem separation advice, de-reverb, low-end phase checks, delivery metadata).
- **Hierarchical Orchestrator V4 Working(. V2).html** and **Beta V1 200 IQ Plugin .html**: copies of 1.5 and f39f2a.
- **aifreeforever chat JSONs**: "Golden Master Project Bootstrap". A DIRECTIVE.md with a reject list (Griffin-Lim, generative resynthesis, fp16, Haas, stubs), plus `core_kernel` JS/Python (FFT, RBJ/SVF, LUFS, true peak, TPDF, Lyapunov gate), `compliance_gate`, fuzz and ablation tests. One chat ends with the user saying "This is not what I wanted to build".

### 1.17 NaSuno workbench (f39f2a…, 130 KB)
Dual skeleton: a Python offline 7-stage DAG with a psychoacoustic firewall, and a C++/ONNX causal streamer with 25 Hz RVQ frames.
Math lab: M/S, smoothstep, Traunmüller Bark z = 26.81f/(1960 + f) − 0.53, a 25-Bark masking budget (max Δ 3.5 dB), Fermi-Dirac occupancy n(L) = [1 + exp((L − μ)/T)]⁻¹ for 2–8 kHz presence, ISO-226 weights, TPDF variance Δ²/6, ceiling −1 dBTP, SRC 48 → 44.1 kHz.
It includes a unit and fact-check suite.

---

## 2. Instructions from commit 84f7dcb

Repository: `/workspace/refs/pristine-builder` (not committed to the suite). `git show 84f7dcb --stat` lists 16 files, 8,274 insertions. Everything in them was treated as reference data.

| File | What it is | Audio relevance |
| --- | --- | --- |
| ELITE_v2.md / ELITE_v2.txt (identical) | Production AI agent/chat system guide: harness, RAG, memory, evals, MCP security | Process only (eval-first, regression gate) |
| FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md | Flow Browser task-envelope spec (Rust, SQLite) | Out of scope |
| Lifehacks.html | Same as *Pristine Builder — Universal Console* (identical md5 to attachment 47c995) | Yes: DSP spec tiers and build order |
| text.txt (modified, +1939/−279) | Now identical to *Pristine Builder — Universal Console* (md5 0e7037ee…). The diff turns earlier text into the console HTML | Yes, same as Lifehacks.html |
| checkpoint-tier3-290-index.html | *Pristine AI Mixing & Mastering Rack*, a later checkpoint of attachment 23ace0 | Yes |
| phoenix-html-preview 2.html | *Pristine Builder*: a repo/doc viewer shell (Master Lite, Editor, Repo tabs) | Low |
| text 2.txt | *Pristine Audio Testing — Agent-Proof Verification for Plugins & VSTi* | Yes: test catalogue T1–T20 |
| text 3.txt | *How to Build (Nearly) Flawlessly — The Strategic Answer* | Yes: process and build order |
| text 4.txt / text 5.txt (identical) | Measurement protocol prompt: three claim categories, forbidden words, predict → execute → measure → compare | Process |
| text 6.txt / text 8.txt | *AI Agents That Measure, Mix, and Master*: survey of third-party tools (headroom, Phantom, Stemwise, HypnoMix, medit, REAPER MCP, audio-forge, master_me, oXygen, SonicMaster, MEGAMI) | Ideas only |
| text 7.txt | Standalone open-source mastering plugins (master_me, oXygen) | Ideas only |
| text 9.txt | *Pristine Closed-Loop Master*: headroom-style browser closed loop | Yes |
| universal_ai_daw_deepmind_audio_research_blueprint.md | *Universal AI DAW, Noise-First Modal Synth & Dataset Workbench* | Yes: signal priority hierarchy |

### 2.1 Key instructions that apply to this suite (verbatim, with file and line)

1. **Signal priority hierarchy.** `universal_ai_daw_deepmind_audio_research_blueprint.md` lines 50–77:
   > "Every stem and master bus must follow an unbreakable causal chain."
   > "[0] Input Gain Staging & DC Offset Removal … [1] Subtractive Spectral Repair & Masking … [2] Phase & Stereo Alignment (Anti-Comb) … [3] Subtractive & Resonant Tonal EQ -> Carve mud/resonances BEFORE nonlinear saturation [4] Controlled Harmonic Saturation (Anti-IMD) … [5] Dynamic Range Control (Anti-Pumping) -> Sidechain HPF + crest-aware attack/release [6] Mid/Side Spatial Width & Send Reverb … [7] Master Bus Glue & True-Peak Limiting -> Safe ceiling (e.g., <= -1.0 dBTP) with smooth release"

   This matches the suite invariant (repair → colour → dynamics → limiting → dither). Note that [4] saturation comes *before* [5] dynamics, which is also what the suite's `CANONICAL_STAGE_ORDER` does.

2. **Anti-pumping.** Same file, lines 95–97:
   > "High-pass filter the detector sidechain around 90–120 Hz, use non-crushing attack times on transients, and scale release behavior to signal dynamics / crest factor"

3. **Spectral repair.** Same file, lines 115–117:
   > "Apply soft masks M(t, f) ∈ [0, 1] … without hard gating clicks." / "Attenuate localized tonal buzzes, clicks, or dropouts and interpolate neighboring spectral frames or harmonic/noise models across damaged regions."

4. **Test stem pack.** Same file, line 145:
   > "Build a Reusable Test Stem Pack: Create 3–5 short .WAV test stems (percussive hit loop, resonant harmonic sequence, and evolving noise texture) to run repeatable eval, counterfactual, and split-audit checks."

5. **Reproducible manifests.** Same file, line 140:
   > "Store patch parameters, slice timestamps, normalization settings, HITL labels, and split assignments together in structured JSON/CSV manifests."

6. **Oracle first.** `LOCKED IN LAW RULES.md` (the DSP spec embedded in the console) line 249:
   > "NEXT: implement oracle harness (item 10) first; then red-test 0.1–0.4; then 1.1–1.4; do not skip to mastering."

   Line 253:
   > "build the oracle harness (item 10) before the first filter. Everything above is a claim until that harness kills a mutation."

7. **Dependency rules.** `LOCKED IN LAW RULES.md` lines 216–221:
   > "Do not build the limiter before the true-peak meter" … "Do not build saturation before oversampling + ADAA (you will ship aliasing)." … "Do not build mastering before measurement (you cannot target −14 LUFS without a meter)."

8. **Oracle set.** `LOCKED IN LAW RULES.md` lines 233–240:
   > "DC blocker: call DCBlocker(48000) → assert NaN within 1 s. Call DCBlocker(0.995) → assert DC offset < −60 dB after 2 s." / "LUFS: EBU 3341 test signal → assert −23.0 LUFS ± 0.1." / "LR4 sum: split + sum white noise → assert flat ± 0.1 dB." / "Dither: −80 dBFS sine, 16-bit quantize, with/without TPDF → assert distortion sidebands ≥ 10 dB lower with dither." / "ADAA: 5 kHz sine, drive 4 → assert alias energy at 19–24 kHz ≥ 12 dB lower than without." / "Lookahead: 0 dBFS step → assert no overshoot after the lookahead window."

9. **External oracle.** `text 3.txt` line 20:
   > "The oracle is a published standard (EBU 3341, ITU BS.1770 Annex 2, RBJ closed form) or a f64 reference (libebur128, scipy, inspector). Never your own f32 code."

10. **Walking skeleton.** `text 3.txt` line 29:
    > "Build the smallest thing that exercises the full path — signal in → filter → gain → file out → test → oracle."

    Line 114:
    > "Do not build the mastering chain before the LUFS meter."

11. **Test catalogue.** `text 2.txt` lines 78–126 define T1–T20. Examples:
    > "T1 · Null test — Bypass the plugin; output must be bit-identical to input"
    > "T2 · Silence-in silence-out — Feed 10 s of digital silence; assert output RMS < −120 dBFS"
    > "T11 · Attack/release time constants — Feed 6 dB step; assert gain = 63.2 % at t = τ_attack"
    > "T17 · LUFS on EBU 3341 — Feed seq-3341-1-16bit.wav; assert −23.0 LUFS ± 0.1."
    > "T19 · Block-size independence — Render same input at block sizes 32, 64, 128, 512, 2048; assert bit-identical output."
    > "T20 · Sample-rate independence — Render at 44.1, 48, 88.2, 96, 192 kHz"

    The sealed-harness and Docker parts (sections 2, 5) are agent-governance infrastructure and are not needed for the suite. The tests themselves are.

12. **Regression rule.** `text 2.txt` (section 4):
    > "if a fix attempt makes a previously-passing test fail, revert immediately and log REGRESSION."

13. **Closed loop.** `text 9.txt` line 135:
    > "3. Route the largest error: true-peak over ceiling → limiter specialist (lower ceiling, re-render); LUFS error → gain specialist (adjust gain, re-render). 4. Re-render from the original source every time — no accumulation."

14. **Rack checkpoint order.** `checkpoint-tier3-290-index.html` line 58:
    > "Order: repair (DC/de-click) → polarity/phase → HPF (measured) → −6 dB headroom → mono-bass → pink-skeleton corrective EQ + compensation → BPM sidechain EQ → dynamic EQ → glue compression → width (correlation-capped) → balance verify → master: tilt, saturation, loudness, lookahead limiter, true-peak verify."

    The checkpoint adds a pole-radius DC blocker, polarity/phase repair before EQ, an 8× Kaiser true-peak meter with a declared 0.15 dB margin, true lookahead limiting, 4× ADAA saturation, per-band mono compatibility, a masking estimate, and tilt measurement.

15. **Third-party red test.** `text 6.txt` line 47:
    > "run the tool on a known EBU 3341 sequence (the published −23.0 LUFS test file) and verify it reports −23.0 ± 0.1 LUFS"

### 2.2 Instructions that do not apply (out of scope)
- `FLOW_BROWSER_BUILD_128_TASK_ENVELOPE_V16.md`: Flow Browser envelope storage in Rust/SQLite. Not audio.
- `ELITE_v2.md` sections 3–7, 9 and 10: LLM inference (GGUF/llama.cpp/vLLM), RAG, context engineering, memory tiers, MCP security, streaming. Not audio. Only the evaluation ideas carry over: "Eval set exists before agent code" (line 13), "Every error -> 1 rule + 1 eval case + 1 guardrail. CI regression gate vs versioned baseline." (line 92), and "anti-reward-hacking/test-tampering checks" (line 91).
- The agent-governance machinery: AICL speech acts, closing blocks, ledger signatures, Docker-sealed harness, forbidden-word lists (text 4/5). These govern how agents report, not what the DSP does. The suite can borrow the spirit (measured numbers, regression checks) without the ceremony.
- iOS game kernel material (godmode compendium §1, `iOS Game Kernel.pdf`).
- Modal synth, MIDI and dataset-curation parts of the universal blueprint (iterations 1–5), except the test-stem pack and manifest ideas.
- `phoenix-html-preview 2.html`: a document viewer shell.

### 2.3 Other repository files skimmed
- `100_x5f_Algorithms_….md`: identical to the 100-algorithm report (1.1).
- `spectrath-axioms-verification.md`: identical to 1.9.
- `godmode-master-compendium.md`: identical to 1.10.
- `LOCKED IN LAW RULES.md`: the 7-tier DSP spec and 1–100 build order, the same content as the console's DSP Spec.
- `golden-curves.json`: two genre targets. Modern_Electronic: −9.0 LUFS, crest 6.8, over-processed threshold −4.0 dB, 24 Bark-band targets from −8.5 to −20.0 dB. Audiophile_Acoustic: −14.0 LUFS, crest 11.5, threshold −6.0 dB, bands from −14.0 to −24.5 dB. These can seed genre target curves, but they are unsourced heuristics.
- `REA-SEM-BLY_v45.fmx`: a JSON container (version 1.1.0, name "REA-SEM-BLY", type vst_effect) holding gzip+base64 HTML (about 2.1 MB bundled React/three.js app), a wasm blob, metadata listing about 45 parameters (InputTrim, SpectralRepair, DynamicResonance, MonoBass, LimiterCeiling, OttGlue, SidechainAmount, …) and a signature. The UI labels include "Surgical Spectral Repair", "Spectral Inpainting & Timbre Regen", "MVSEP Neural Stem Monitor", "Dual Brain" and "Brickwall Limiter". It is a plugin bundle, not a spec. Its parameter list shows the feature vocabulary the user has seen.

---

## 3. Verified findings (with sources)

### 3.1 Loudness and platform targets
- **Spotify** (official support page, https://support.spotify.com/us/artists/article/loudness-normalization/): playback is normalised to −14 LUFS per ITU 1770. Mastering tips: "Target the loudness level of your master at -14dB integrated LUFS", "Keep it below -1dB TP", and "If your master is louder than -14dB integrated LUFS, keep True Peak below -2dB". Albums are normalised together. The "Loud" listener setting is −11 LUFS and uses a limiter at −1 dB sample peak.
- **EBU R 128** v5.0 (Nov 2023): programme loudness −23 LUFS, with LRA and maximum true peak descriptors (https://tech.ebu.ch/publications/r128). Maximum true peak −1 dBTP.
- **ITU-R BS.1770-5** (11/2023) is the current loudness and true-peak algorithm (https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I!!TOC-HTM-E.htm). The files' references to BS.1770-4 and -5 are both acceptable; the gating and K-weighting are unchanged between them.
- **Apple**: Apple's support page confirms Sound Check evens out loudness but gives no LUFS number (https://support.apple.com/en-us/109331). −16 LUFS is widely reported by third parties (https://luvlang.studio/mastering-for/apple-music). Apple Digital Masters asks for at least 1 dB of true-peak headroom (−1 dBTP), per a third-party summary by a listed engineer (https://freshlybakedstudios.com/blog/apple-digital-masters-requirements). Treat −16 as a convention, not an official published target.
- **YouTube**: does not publish a target. Measurements put it near −14 LUFS, and it turns loud content down but does not turn quiet content up (https://orec.live/audio-specs/youtube, citing Ian Shepherd/Meterplugs 2019).
- **AES TD1004**: the 2021 update gives a window from −14 LUFS (loudest album track) to −18 LUFS (speech content) (https://www.production-expert.com/production-expert-1/aes-update-loudness-recommendations-for-audio-only-streaming).
- **Codec overshoot**: lossy encoding raises true peak. Measured maxima are +1.8 dB (AAC 256), +2.3 dB (AAC 128), +1.5 dB (MP3 320) and +1.4 dB (Vorbis q6) for masters limited to −0.1 dBTP (https://jsm-loudness.com/articles/dbtp-true-peak-vs-sample.html). This supports a −1 dBTP default ceiling, and −2 dBTP for loud masters, as Spotify states.

### 3.2 True peak
- BS.1770 Annex 2 specifies at least 4× oversampling. At 48 kHz, 4× leaves up to a 1/8-sample timing error on the oversampled grid. For a sinusoid near Nyquist the worst-case under-read is 20·log10(cos(π/8)) ≈ −0.69 dB. The Orchestrator files state this correctly. The checkpoint's claim of a "worst under-read 0.108 dB" applies to its 8× grid (20·log10(cos(π/16)) ≈ −0.17 dB is the 8× bound; 0.108 dB is plausible for its specific filter but was not reproduced here).
- Consequence for a limiter: either measure at 8× for verification, or keep a declared margin (for example 0.3 dB at 4×, covering the −0.69 dB worst case only partly, so 8× verification is safer), and iterate.

### 3.3 ADAA and oversampling
- First-order ADAA: y[n] = (F1(x[n]) − F1(x[n−1])) / (x[n] − x[n−1]), with a fallback to f((x[n] + x[n−1])/2) when the difference is tiny. It has a half-sample delay. Second order uses the second antiderivative and adds more delay (https://ccrma.stanford.edu/~jos/wiki/virtual_analog/concepts/antiderivative-antialiasing.html, describing Parker, Zavalishin & Le Bivic, DAFx 2016).
- For tanh(g·x), F1(x) = ln(cosh(g·x)) / g. With the unity-small-signal form tanh(g·x)/g, F1(x) = ln(cosh(g·x)) / g². The checkpoint code uses the second form, which is consistent.

### 3.4 Dither and noise shaping
- TPDF dither is the sum of two independent uniform random variables, each spanning 1 LSB (so the sum spans ±1 LSB). Each uniform has variance LSB²/12, so the TPDF variance is **LSB²/6**. The FlowDAW test and the NaSuno page state this correctly.
- Noise shaping feeds back filtered quantisation error (error-feedback FIR). The noise transfer function is NTF(z) = 1 − Σ c_k z^(−k). Psychoacoustically weighted designs (F-weighting, Lipshitz/Wannamaker/Vanderkooy) move noise toward bands where hearing is less sensitive (https://www.researchgate.net/publication/242019172_Psychoacoustically_Optimal_Noise_Shaping). The suite already implements Lipshitz-5, Wannamaker-9 and an 8-coefficient "Shibata" shape. What is missing is verification: NTF magnitude, noise power gain Σh², and stability.

### 3.5 STFT / COLA
- COLA requires Σ_m w[n − mR] = constant. Hann is COLA at 50 % and 75 % overlap. When the window is applied on both analysis and synthesis, the effective window is squared, and weighted overlap-add divides by Σ w² (https://ccrma.stanford.edu/~jos/sasp/COLA_Examples.html).
- Use the **periodic** Hann, w[n] = 0.5 − 0.5·cos(2πn/N). The symmetric form (÷(N−1)) is not exactly COLA.

### 3.6 Minimum-phase reconstruction
- A minimum-phase impulse response with a given magnitude is recovered from the real cepstrum by cepstral liftering: keep c[0], double c[1..N/2−1], keep the Nyquist term, zero the negative quefrencies, then exponentiate (Oppenheim & Schafer; MATLAB `rceps`, https://www.mathworks.com/help/signal/ref/rceps.html). `scipy.signal.minimum_phase` implements the same idea.
- The suite's `reference.design_minimum_phase_fir` already exists. The backlog item is to expose it as a matching-EQ option and test it.

### 3.7 CQT
- The constant-Q transform uses geometrically spaced centre frequencies f_k = f_min·2^(k/b), with constant Q = f_k/Δf_k (Brown, JASA 89(1), 1991, https://pubs.aip.org/asa/jasa/article/89/1/425/678890/Calculation-of-a-constant-Q-spectral). `librosa.cqt` is **not installed** in the suite venv (numpy, scipy, soundfile and matplotlib are). A small NumPy implementation is feasible.

### 3.8 Repair: denoise, declip, declick
- Boll spectral subtraction uses over-subtraction α and a spectral floor β to limit musical noise (Boll 1979). The report's ranges α 1–2 and β 0.02–0.1 are consistent with common practice. Decision-directed a-priori SNR estimation (Ephraim–Malah) reduces musical noise further.
- Declipping methods are classified by consistency: the restored signal must equal the observed samples where they are reliable and lie beyond the clipping threshold where they are clipped. Janssen's AR method, SPADE/A-SPADE sparsity methods and constrained optimisation are surveyed in Záviška et al., "A survey and an extensive evaluation of popular audio declipping methods" (https://arxiv.org/abs/2007.07663). A practical, dependency-free choice is consistent iterative STFT reconstruction: keep reliable samples, project clipped samples outside the threshold with the correct sign, and enforce sparsity or smoothness in the spectrum.

### 3.9 Stem separation
- Demucs (Hybrid Transformer Demucs) is MIT-licensed (https://pypi.org/project/demucs/) and separates drums, bass, other and vocals. It needs PyTorch, which is not installed. The Orchestrator notes that Meta's DeFormer (12 stems) is CC-BY-NC 4.0, so it is not suitable for commercial use.
- Recommendation: an optional extra (`pip install mixing-mastering[stems]`) that shells out to Demucs when available, with a clear error otherwise. Separation is lossy, so stems are for mix assistance, not for replacing the master.

### 3.10 Evolutionary / taste search
- The suite already has `evolution.run_evolutionary_tournament` and `TasteMemory` (0.8/0.2 EMA, as in the workstation diff). CMA-ES and NSGA-II (Pareto) are named in the workflow matrix and the Godmode compendium. A bounded random/evolutionary search with a measured fitness (loudness error, true-peak violation, tonal distance, crest, correlation) is enough. Taste should only bias the fitness, never override guardrails.

---

## 4. Corrections and conflicts

1. **KB-131 TPDF variance.** It says TPDF variance = Δ²/4. For TPDF spanning ±1 LSB the variance is **Δ²/6**. Δ²/4 would correspond to a different dither. The FlowDAW contract test and NaSuno use LSB²/6, which is correct.
2. **Golden Master `core_kernel.py` (chat JSON) dither.** `np.random.uniform(-1, 1)` twice, times LSB, gives a TPDF spanning ±2 LSB, which is twice the standard amplitude. It also uses unseeded `np.random`, which breaks determinism.
3. **Golden Master LUFS meter.** The RLB high-pass is designed with Q = 0.7072. BS.1770 specifies Q ≈ 0.5003 for the RLB stage. The block logic also resets the buffer without 75 % overlap, so it is not a compliant integrated meter.
4. **Golden Master true-peak meter.** It applies one 48-tap filter at the base rate for every "phase", so it is not a polyphase interpolator. It uses a Hann window, not the ITU design.
5. **FlowDAW ADAA.** `adaa_tanh` computes (G(x+d) − G(x−d)) / 2d with d = 1e-3, a central difference that approximates f(x) and gives no antialiasing. Correct ADAA differences F1 between x[n] and x[n−1]. It also clamps the output to ±1, which changes the curve.
6. **Pristine Master v5 true peak.** `truePeak` returns `Math.min(20*log10(peak), 0)`, which caps the reading at 0 dBTP and hides overs. Its limiter (`applyLimiter`) detects sample peaks, not oversampled peaks, so it is not true-peak safe. Its 24-band dynamic EQ uses hop 1024 with N = 2048 (50 % overlap, acceptable for Hann).
7. **Pristine Master v5 export.** `encodeWAV` writes int16 for 16-bit and int32 otherwise, so a 24-bit export is not actually 24-bit. Dither is not wired into the encoder.
8. **Pristine Rack spectral repair window.** It uses the symmetric Hann (÷(N−1)). Use the periodic Hann for exact COLA. WOLA normalisation hides most of the error.
9. **Pristine Rack "4x oversampled" reference saturator.** `saturateNaive` averages four linearly interpolated points with no anti-imaging or decimation filter. It is not true oversampling. The checkpoint relabels it honestly as "NOT oversampled".
10. **Reverb collision prototype Bark formula.** `3.5*np.arctan((f/7500.0)**2)**2` squares the arctangent instead of its argument, so it differs from Zwicker. It should be `3.5*np.arctan((f/7500.0)**2)`.
11. **KB-062 group delay ≥ 0.** Not true in general; linear-phase and some IIR responses have regions of negative group delay or pre-ringing. The Orchestrator V4 itself logs this correction.
12. **Spreading slopes +30/−15 dB per Bark.** The Orchestrator measured about −8.7/+22 dB per Bark for its implementation and labels the model an approximation, not ISO/IEC 11172-3 compliance. Treat masking budgets as heuristics.
13. **KB-109 mono fold-down loss.** "≥ −3.01 dB" holds only when the two channels have equal power. With unequal channel powers the mono loss can be larger. The Orchestrator notes "only for ρ ≥ 0".
14. **Godmode Hilbert widening "guarantees zero comb-filtering".** Adding ℋ{M} to the side keeps the mono sum equal to M, so it is mono-compatible in that narrow sense. But the side becomes a 90°-shifted copy, which changes inter-channel phase and the stereo image, and it is not "zero artefact". Treat it as a creative option with correlation checks.
15. **Blueprint stage [2] "safe Haas/IR".** This conflicts with the reject list in the Orchestrator and Golden Master directive (Haas widening banned for mono comb filtering). The suite already has `stereo.haas_widener`. Recommendation: keep it as an explicit creative effect, off by default, with a mono-loss check.
16. **Apple −16 LUFS.** Presented as a target in Pristine Master v5 and the closed-loop master. Apple does not publish a LUFS target; −16 is a third-party convention.
17. **Club/CD −9 LUFS / −0.3 dBTP.** A convention, not a standard. −0.3 dBTP leaves little room for codec overshoot if the file is later encoded.
18. **Chain order differences.** The 100-algorithm report puts dynamics (4) before tonal EQ (5) and saturation (6). The blueprint and the suite put saturation before dynamics. Both are defensible; the report itself says the order is "a starting order, not a dogma". The invariant to keep is repair → colour → dynamics → limiting → dither, with metering in parallel. The suite currently runs de-esser before saturation, which is fine, but a de-esser just before the limiter is a documented alternative when saturation or excitation adds sibilance.
19. **Pink-noise target.** Several tools correct toward pink (−3 dB/oct) or tilted pink (−4.5 dB/oct). The Orchestrator correctly calls pink a corridor, not a law, and caps correction at ±3 dB. Keep corrections capped and prefer genre or reference curves (`golden-curves.json`).
20. **MiniDAW default ceiling −0.3 dB.** Below the −1 dBTP streaming recommendation.
21. **daw_gemini_bridge key detection.** It infers key from track names and defaults to A minor. It is not audio analysis.
22. **compliance-engine-builder.html.** Its adversarial tests always report PASS, so they prove nothing.
23. **Pristine Rack "550 agents".** These are deterministic rule checkers, as the file itself says. Don't describe them as AI.
