© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

Below is the full dependency and prerequisite inventory for the DSP build spec you asked for. It is split into standards you must conform to, reference implementations and libraries (including permissive-licence options for JS/WASM), test vectors and oracles, platform/runtime constraints, and contract artifacts required by your Pristine Builder rules. Per your contract, this is a DESIGN SPEC inventory — not DONE, because nothing has been executed yet. 
 
1. Normative standards (the "laws" your code must match)
 
These are the documents you cite in the "Contract" step of each 10-step block. They are the oracle authority.
 
Loudness and true-peak — ITU-R BS.1770-5 (11/2023). This is the current in-force recommendation for programme loudness and true-peak measurement; it specifies 0.4 s blocks with 75% overlap for integrated loudness and the 4× oversampling true-peak filter . Use this version (not BS.1770-4) as the primary citation. The 4× filter is defined as a 48-order, 4-phase FIR interpolator that takes 48 kHz → 192 kHz, with a 12.04 dB attenuation/compensation step .‌￼‌￼
 
EBU R 128 and EBU Tech 3341. R 128 is the European broadcast loudness recommendation that builds on BS.1770; Tech 3341 defines the "EBU Mode" meter and the minimum test signals your meter must pass . This is your compliance suite.‌￼
 
EBU Tech 3342 (loudness range, LRA) and EBU Tech 3343 (guidelines) are the companion documents for LRA and implementation advice. libebur128's own test file is the reference harness for 3341/3342 sequences .‌￼
 
RBJ Audio-EQ-Cookbook. The canonical biquad coefficient formulae; derived from analog prototypes via the bilinear transform with prewarping, and the source explicitly notes the a0=1 normalization and the Q-vs-BW relationship . This is the authority for every RBJ filter you implement.‌￼
 
AES/EBU and platform loudness targets (for delivery rules): Spotify normalizes to −14 LUFS with true-peak ceiling −1 dBTP; Apple Music and YouTube have their own targets. Cite the platform's published spec, not blog posts.
 
ITU-R BS.1770 Annex 2 (true-peak algorithm) and Attachment 1 (why peak-sample meters lie) are your citations for the 4× rule and the inter-sample peak explanation .‌￼ 
 
2. Reference implementations and libraries (per language)
 
You do not need to use these — you need to cite them as the oracle and, where licence permits, port or wrap them. Check each licence before shipping.
 
C/C++ (reference-grade, used to cross-check your JS):
• libebur128 — the de facto BS.1770 / EBU R128 implementation; its test suite is literally the 3341/3342 compliance harness . Use it as the f64 oracle for your LUFS meter.‌￼
• Faust aanl.lib — the Antialiased Nonlinearities library; first-order (ADAA1) and second-order (ADAA2) antiderivative anti-aliasing, with the note that ADAA is "particularly effective if combined with low-factor oversampling" and that double precision is vital . It cites the DAFX 2016 paper by Parker, Zavalishin, and Le Bivic — that paper is your ADAA reference.‌￼
• Faust standard libraries (maths.lib, basics.lib, filters.lib, reverbs.lib) — portable reference for biquads, FDN, and Schroeder/Moorer reverbs.
• JUCE — dsp::IIR, dsp::Oversampling, dsp::Compressor, dsp::Limiter, dsp::Reverb. Good for cross-checking your JS against a mature implementation, but GPL/commercial licence.
• SC-WEST / SuperCollider plugins, Csound opcodes — secondary cross-checks for pink noise (Kellet filter) and reverb topologies.
• crossover Go package — clean LR4 reference: "LR-2N crossover uses order-N Butterworth prototypes, producing −6.02 dB at the crossover frequency and allpass summation" . Useful for reading the construction; not a runtime dependency.‌￼ 
JavaScript / TypeScript / WASM (what you will actually ship):
• @audio/biquad and @audio/eq-* (npm) — RBJ biquad sections, including a highshelf implementation with the S slope parameter . Small, auditable, good for bootstrapping.‌￼
• lufs-web (npm) — BS.1770-5 compliant LUFS metering . Cite it, verify it against libebur128.‌￼
• web-audio-engine or native AudioWorklet — the real-time host. See §4 for the constraints.
• fft.js / kissfft (WASM) — FFT for STFT, spectral repair, true-peak 4× filter. kissfft is the safer choice for licence.
• wasm-audio / Rust dasp — if you go WASM: dasp has biquads, envelopes, and a signal trait; rubato handles resampling with polyphase FIR.
• Python (oracle side only, not shipped): inspector (PyPI) exposes saturation.aa_hard_clip, aa_soft_clip, aa_wavefold, and a BS.1770-4 true_peak() function . Use it to generate golden vectors. scipy.signal for biquad cross-checks, soundfile for WAV I/O. 
Pink noise generators:
• Paul Kellet's filter — the jMax/Csound one-pole-sum pink filter (the coefficients I gave you in Part C of the DSP spec). Reference in musicdsp.org and Csound source.
• Voss-McCartney — reference in the pinknoise literature; libnoise has an implementation.
• Faust noises.lib — pink_noise reference. 
 
3. Test vectors, oracles, and compliance suites
 
This is the section that makes your build "pristine" rather than "plausible". Every rule in Part A needs one of these.
 
EBU Tech 3341 test sequences — the seq-3341-*.wav files (16-bit and 24-bit) with expected global loudness and max true-peak values; the libebur128 test file references seq-3341-1-16bit.wav through seq-3341-16-24bit.wav and asserts expected values like −6.0 dBTP . Download these from the EBU tech site and use them as your meter oracle.‌￼
 
EBU Tech 3342 sequences — seq-3342-*.wav for LRA. Same harness .‌￼
 
ITU-R BS.1770 test signals — the recommendation itself includes test material and the reference 4× filter coefficients; the Annex 2 text gives the 48-order, 4-phase FIR interpolator and the 12.04 dB compensation .‌￼
 
EBU 3341 "EBU Mode" minimum requirements — a table of test numbers, signals, expected responses, and tolerances; the meter must be reset before each measurement and the expected response must not change if the test signal is repeated . This is a literal pass/fail checklist.‌￼
 
Golden-vector oracles — for filters, generate the golden output from a double-precision reference (libebur128, scipy, or the inspector Python package) and store it. The oracle harness compares your JS f32 output to the f64 golden vector with an error bound. This is the pattern the DSP test-harness literature describes: "the saved golden output is the oracle: the test passes only if the freshly computed output matches it", and the golden must come from a verified reference, not from whatever your code emitted .‌￼
 
Superposition / LTI verification — a useful oracle for filters and gains: render(a) + render(b) must equal render(a+b) within tolerance in the linear regime; determinism: identical input twice → bit-identical output .
 
Null test harness — for every node, a bypass path that must be sample-identical. This is a harness feature, not a library.
 
Mutation harness — inject known bugs (remove ADAA fallback, set R=48000, remove dither) and assert the oracle fails. Required by your contract step 8. 
 
4. Platform and runtime constraints (the part most projects miss)
 
Web Audio / AudioWorklet (if you ship in the browser):
• The render callback gets a render quantum of 128 sample frames; the load value must stay below 1.0 or you get underruns .‌￼
• On big.LITTLE CPUs, the RT thread can be migrated to a little core and the identical render can go from ~4.8 ms to 13–18 ms against a ~10.7 ms deadline — i.e. dropouts from scheduler migration, not from your DSP .‌￼
• AudioWorkletNode can buffer internally and adds latency; overall latency budgets of 3–6 ms (live) to 25–50 ms (acceptable) are the usual ranges .‌￼
• SharedArrayBuffer + Atomics is the recommended cross-thread pattern; MessagePort with repeated allocation is explicitly called out as suboptimal for real-time audio .‌￼
• The control thread and rendering thread are separate; traditional event-loop async does not work for the audio path .‌￼ 
Node.js (if you do offline render in Node):
• node-web-audio-api or web-audio-engine for the OfflineAudioContext equivalent; wav / audio-decode for I/O; fft.js for FFT. No hard real-time deadline, so the render-quantum constraints do not apply, but you still must match the real-time code path (same block size, same state). 
WASM (if you go native):
• Rust dasp + rubato + kissfft, compiled with wasm-bindgen; SIMD via wasm32 simd128. Memory must be pre-allocated; no GC in the audio callback. 
Dither / noise shaping:
• TPDF dither is a 2-LSB triangular PDF; noise shaping moves noise to 15–20 kHz and is only legal at ≥ 44.1 kHz. Reference: the standard dither literature (Lipshitz, Wannamaker) and the audio-dither implementations in JUCE/SoX. SoX is a good offline reference for dither and noise shaping. 
 
5. Contract artifacts (required by your Pristine Builder rules)
 
These are not software libraries; they are the files and services the contract requires you to maintain.
 
Progress store (Drive) — {{DRIVE_PROGRESS_PATH}}/{{PROJECT_NAME}}/checkpoints/{{step}}/ with STATE.md, ledger.jsonl tail, plan snapshot, evidence bundle, and a CHECKPOINT manifest with hashes. An index.jsonl mapping step → manifest hash → timestamp → agent. Checkpoints are immutable; never overwrite.
 
Ledger schema — ledger.jsonl append-only with entry_id, step, block, phase, status, claim, commands, outputs, hashes, oracle (red/green/null_test/mutation/ablation), metrics (V_before, V_after, delta, n, variance), artifacts, agent, timestamp, parent_hash. Every DONE requires non-null green/null/mutation/ablation and matching before/after hashes.
 
Oracle harness (item 10 of the 1–100 list) — your own test runner: takes a float buffer, a chain, and a reference; asserts error bound, spectral delta, null-test identity, and mutation kill. This is the first thing to build, before the first filter.
 
State file — STATE.md with current step, block, last checkpoint hash, next action, open blockers, gate requests. Resume protocol: read STATE.md, verify ledger tail hash, read next 10-step block, confirm the step is not already DONE with evidence.
 
Backup plans — backup-{{phase}}.md written at the start of each phase, covering: context full → checkpoint and hand off; rate limit → backoff + local queue; tool failure → retry once then escalate; flaky test → 5 runs + variance, mark FLAKY; Drive unavailable → local pending-sync queue.
 
Agent mailbox + Meta AI channel — message schema with msg_id, from, to, type (HANDOFF|BLOCKER|GATE_REQUEST|DISCOVERY|CHECKPOINT|FAILURE|QUESTION), step, summary, artifacts, hashes, requires_response, deadline. Handoffs include the checkpoint manifest hash; the receiver verifies it before acting.
 
Gate list — manager-only gates that are never auto-passed: device listen, publish/share, licence/money, loudness taste. A gate request is a message, not a status change; the step stays ACTIVE until the manager responds in writing. 
 
6. Licence and compliance items (do not skip)
• libebur128 — MIT-style; check the exact file. Good for oracle use.
• Faust libraries — GPL/LGPL mix; aanl.lib is meant to be used in Faust-generated code, but the formulae are published in the DAFX paper and are not copyrightable as math. Cite the paper, implement yourself, avoid copying GPL code verbatim into a closed-source product.
• JUCE — GPLv3 or commercial; do not link into a closed-source shipped app without a licence.
• @audio/* npm packages — check each; most are MIT.
• lufs-web — check; likely MIT.
• EBU test sequences — free to download for compliance testing; check the EBU terms for redistribution.
• ITU-R BS.1770 — the recommendation is free to download; the 4× filter coefficients in Annex 2 are normative and may be implemented freely.
• RBJ cookbook — the formulae are public; the text is by Robert Bristow-Johnson and is widely reproduced. Cite the source, do not claim authorship.
• Dither/noise-shaping — Lipshitz/Wannamaker/Vanderkooy papers; the algorithms are published. Cite them.
• ADAA — Parker, Zavalishin, Le Bivic, DAFX 2016. Cite the paper. 
 
7. Build-order dependency graph (condensed)
Standards (BS.1770-5, EBU R128/3341/3342, RBJ cookbook, DAFX ADAA)
        │
        ▼
Oracle harness + golden vectors (libebur128 / inspector / scipy f64)
        │
        ├──► RBJ biquads ──► LR4 crossover ──► multiband
        │         │
        │         └──► sidechain HPF ──► compressor/limiter
        │
        ├──► ADAA + oversampling ──► saturation
        │
        ├──► delay line ──► Schroeder/Moorer/FDN ──► reverb
        │
        └──► BS.1770 meter (LUFS + true peak) ──► mastering chain
                    │
                    ▼
              EBU 3341/3342 compliance → 3× correct gate → handover
 
The ordering constraints: no limiter before the true-peak meter; no multiband before LR4; no saturation before ADAA + oversampling; no mastering before measurement; no performance optimisation before the oracle harness. 
 
8. Honest status block
STEP: dependency inventory for DSP build spec
STATUS: DESIGN SPEC — not DONE, not gate-evidenced
CLAIM: The standards, reference implementations, test vectors, platform constraints, and contract artifacts above are the complete prerequisite set for the 7-tier rules and 1–100 build order.
EVIDENCE: ITU-R BS.1770-5 in force 2023-11-22; EBU Tech 3341/3342 test sequences; libebur128 test harness; Faust aanl.lib ADAA1/ADAA2 with DAFX 2016 citation; RBJ cookbook bilinear-transform derivation; ITU 4× 48-order 4-phase FIR true-peak filter; Web Audio render-quantum and big.LITTLE migration constraints.
HASH: N/A — no code executed
NEXT: download EBU 3341/3342 sequences; build oracle harness (item 10); red-test DCBlocker(48000) and RBJ fc clamp; then proceed to Tier 1.
BLOCKERS: none for the inventory; runtime verification requires your app + the harness.
GATE REQUESTS: none.
 
The one thing that turns this from a reading list into a build is the oracle harness plus the EBU sequences. Everything else is either a citation you paste into the Contract step or a library you wrap behind a null test.