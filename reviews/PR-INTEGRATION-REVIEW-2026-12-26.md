# PR Integration Review — 2026-12-26

**Status:** REVIEW IN PROGRESS — NOT APPROVED FOR MERGE  
**Reviewer:** ChatGPT GPT-6 review coordinator  
**Baseline:** `main@ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`  
**PR #1 head:** `mixing-mastering-suite@15fffc69fd24ff39df065b1ed64b670ded68b5349352f1570def2b752d1cbcb7`  
**PR #2 head:** `aethermix-pro@5c06ad851501a6c872033566acce713f6a9cd37e0d81ef4b1fe3050266b68007`

## Executive decision

- **PR #1 — Python Mixing & Mastering Suite:** CI verified green (86 tests on Python 3.11 and 3.12); GitHub reports the PR mergeable and clean. It is a useful offline/batch DSP package, not a real-time DAW engine. Keep it as a separate module. Review and resolve licensing, reproducible dependency, platform-matrix and DSP-conformance questions before merge.
- **PR #2 — AetherMix Pro:** GitHub reports `mergeable=false` / `mergeable_state=dirty`; no Actions run was found for its head SHA. Its PR description reports 57/57 local tests, but that result is not CI-verified here. Do not merge until conflicts are resolved, CI/browser tests are added, and the security and true-peak findings below are addressed.
- **Neither PR was modified or merged during this review.**

## PR #1 — Python Mixing & Mastering Suite

### Verified evidence
- Workflow run [#51753630078](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/actions/runs/51753630078) completed successfully.
- Python 3.12 job: 86 passed.
- Python 3.11 job: 86 passed.
- GitHub PR metadata at review time: 48 changed files, 10,848 additions, merge state clean/mergeable.
- Key inspected files: `pyproject.toml`, `README.md`, `dynamics.py`, `metering.py`, `chain.py`, `io.py`, `dither.py`, and the DSP-contract, metering, I/O and dither tests.

### Strengths
- Clear offline package boundaries: audio types, I/O, filters, EQ, dynamics, stereo, metering, mastering chain, mixer, CLI and tests.
- Uses float64 channel-first buffers for offline processing.
- Test coverage includes identity-at-neutral settings, adversarial finite-output cases, RBJ time/frequency cross-check, multi-sample-rate loudness checks, COLA reconstruction, dither and inter-sample peak cases.
- TruePeakLimiter uses a forward/centered lookahead peak envelope, immediate gain reduction, smoothed release, a second true-peak verification pass and a final safety scale.
- Dither is applied in the integer PCM export path; 32-bit float output bypasses integer dither.

### Required follow-up
1. **Runtime boundary:** document and enforce that this is an offline/batch Python DSP package. It must not be presented as an audio-thread engine or directly called from a real-time browser/native callback.
2. **True-peak conformance:** `measure_true_peak_db` and the limiter use `scipy.signal.resample_poly` rather than a demonstrated BS.1770 Annex 2 reference implementation. The current tests establish selected synthetic behavior, not full conformance. Add published reference vectors, boundary transients, multitone and adversarial cases; report tolerance and oversampling filter.
3. **Platform matrix:** `requires-python >=3.10`, while the verified workflow covers only 3.11 and 3.12 on Ubuntu. Either expand the CI matrix (including the intended Windows target) or narrow the declared support range.
4. **Reproducibility / supply chain:** dependencies are lower-bounded but not locked; CI installs latest compatible transitive versions. Add a reproducible lock/constraints strategy, dependency review and action pinning policy.
5. **Dither provenance:** record the source and licence/provenance for the Lipshitz/Wannamaker/Shibata coefficient sets and add reference-vector efficacy tests for each shape. Do not rely only on a generic “derived from literature” comment.
6. **Licence:** no root LICENSE file was found in the baseline. Do not assume the package, copied research, coefficients, fixtures or bundled assets are permissively licensed.

## PR #2 — AetherMix Pro

### Reported / inspected evidence
- GitHub reports the PR as dirty / not mergeable at review time.
- No Actions workflow run was returned for the PR head SHA.
- PR description reports 57/57 Node tests; not reproduced in this review.
- Inspected tests include LR4 crossover, BS.1770/LUFS and true-peak, analysis/assistant/reference, WAV and v1.2 feature tests.
- Inspected implementation includes `src/ui.js`, `audio-engine.js`, `storage.js`, `metering.js`, `worklet-host.js` and `src/worklets/limiter-processor.js`.

### Strengths
- Browser-native Web Audio architecture with a separate AudioWorklet limiter and meter path.
- Track audio and session persistence use IndexedDB rather than embedding audio in the HTML.
- Includes multi-track controls, inserts, automation, analysis, reference matching and WAV export.
- Tests cover LR4 response, loudness calibration, selected true-peak cases, dither, WAV round trips and normalization.
- Worklet buffers and histories are allocated in the processor constructor; the inspected `process()` path uses preallocated buffers rather than constructing typed arrays per sample.

### Blocking findings
1. **Stored-XSS / unsafe DOM construction — high priority.** `src/audio-engine.js` derives track names from uploaded `file.name` and stores them on the Track. `src/ui.js` interpolates `tr.name`, `tr.color`, `tr.id`, and insert metadata into `strip.innerHTML` (notably around lines 323–340). A crafted filename or imported session metadata can become markup/attribute injection. Replace dynamic HTML interpolation with DOM construction and `textContent`; validate IDs and colours against strict allow-lists. Apply the same rule to every `innerHTML` sink.
2. **True-peak boundary coverage.** `computeTruePeak4x()` only runs interpolated phases when `i >= POLYPHASE_HALF && i < len - POLYPHASE_HALF`. The first and last half-filter windows are sample-peak-only, so inter-sample overshoot near the beginning/end may be missed. Add defined edge padding and tests with transients at both boundaries.
3. **True-peak standard claim.** The 4-phase bank is generated from a Hamming-windowed sinc in code. The current tests do not demonstrate agreement with official BS.1770 Annex 2 reference vectors across sample rates and edge conditions. Until verified, label it a 4x estimate, or implement the published coefficient set and validate it.
4. **No CI evidence.** Add a GitHub Actions workflow for Node tests and a browser test (headless Chrome/Playwright) that exercises load, track naming, session import, audio graph, worklet fallback, export and mobile viewport.
5. **Merge conflicts.** Rebase/resolve PR #2 in its own branch and re-run all tests after conflict resolution. Do not merge a dirty PR.
6. **Serve requirement.** AudioWorklet modules and ES modules must be served from an HTTP(S) origin; document this prominently. Opening the HTML directly as `file://` is not a valid test path.
7. **Licence/provenance.** The repository has no root LICENSE. Verify code and any copied assets/fixtures before redistribution.

## Integration architecture recommendation

Keep the projects separate behind explicit interfaces:
- `mixing_mastering_suite/`: offline Python mastering, batch processing, CLI and reference/oracle implementation.
- `aethermix-pro/`: browser-native interactive mixer and AudioWorklet processing.
- `src/`: current small DSP primitives and oracle tests; keep the dependency/build contract explicit.
- Root standalone control center: discover modules, show state/evidence, open the correct application and compare branch inventories. It should not execute arbitrary repository HTML/JS inside its preview.
- A future shared DSP contract should define parameter units, channel layout, sample-rate behavior, numerical tolerances and reference vectors so Python and JavaScript implementations can be compared without pretending they are the same runtime.

Do not flatten the Python and browser implementations into one giant executable HTML file. A reproducible offline bundle can be generated later from a pinned Git commit with a manifest, byte sizes, Git blob IDs, licence report and checksums; source modules remain canonical.

## Repository-wide blockers observed
- Legacy root `ledger.jsonl` is not a verified hash chain: parent hashes are null and some before/after hashes are null. Preserve it; do not backfill invented hashes.
- `STATE.md` declares 22:20:00Z while the inspected main commit is dated 22:17:52Z. Resolve from Git history; do not infer tampering.
- No root LICENSE file was found.
- Exact duplicate blob groups exist; retain all paths until a reviewed disposition is recorded.
- The canonical control-center workstream has a separate active lock/branch. This review uses its own task ID and output path; no edits were made under `coordination/**` or `.pristine/**`.

## Commands / verification performed in this review
- GitHub API read of PR metadata, branch trees, commit status, workflow run and job results.
- Source/test inspection via exact repository paths and blob IDs.
- Static review only for DSP/security findings; no local pytest or Node test command was run in this review environment.
- Therefore: CI status for PR #1 is **VERIFIED from GitHub Actions**; PR #2 test count is **REPORTED**; all code-review findings are **REVIEW OBSERVATIONS pending reproduction/fix tests**.


## External architecture references consulted

- GitHub Actions concurrency controls the scheduling of jobs/workflows sharing a concurrency group; it is not a general file-lock primitive, and by default a new pending run replaces the previous pending run. Optional `queue: max` permits up to 100 pending runs: https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency
- Cloudflare Durable Objects provide a single current instance with strongly consistent transactional storage and are explicitly intended for coordination and real-time collaboration. This is a candidate for a future shared coordinator, not an implementation or provider decision: https://developers.cloudflare.com/workers/platform/storage-options/
- Durable Objects can also coordinate WebSocket clients for bidirectional live communication: https://developers.cloudflare.com/durable-objects/best-practices/websockets/

Any backend choice still requires a threat model, transaction design, lease semantics, cost/performance load test, recovery plan and owner approval.
