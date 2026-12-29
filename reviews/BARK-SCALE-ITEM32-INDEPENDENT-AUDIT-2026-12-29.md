# Independent Audit — Bark Scale Item 32

**Date:** 2026-12-29  
**Claim:** #57 — `BARK-SCALE-ITEM32-INDEPENDENT-AUDIT-20261229`  
**Canonical snapshot audited:** `main` at `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`  
**Scope:** Read-only source, test, roadmap, state, ledger and Actions evidence review.  
**Disposition:** **HOLD — implementation is incomplete; current tests do not establish the advertised two-way conversion contract.**

## 1. Executive findings

1. **P1 — Inverse API is a nonfunctional placeholder.** `barkToHz(z)` returns `null` for every accepted input, including `0` and `8.51`. It is exported as a public function, but no inverse conversion is implemented and no test imports it.
2. **P1 — Forward conversion does not enforce a finite input domain.** `hzToBark(NaN)` returns `NaN`; `hzToBark(+Infinity)` returns the finite asymptote rather than rejecting an invalid infinite frequency. The current negative-only guard misses both.
3. **P1 — Evidence/ledger linkage is broken on this snapshot.** `ledger.jsonl` contains only the literal text `PLACEHOLDER`, not JSONL records. Therefore the stated Item 32 progress cannot be independently traced through the canonical ledger.
4. **P2 — Build-order numbering is inconsistent across project documents.** `STATE.md` and `100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md` identify Bark Scale Frequency Warping as Item 32. `LOCKED IN LAW RULES.md` Part B identifies Item 32 as soft clipping and Item 33 as wavefolding. This is a genuine cross-document mapping conflict; it is not sufficient evidence by itself to conclude that the Bark Scale implementation is incorrectly numbered, because the documents may be describing different lists.
5. **P2 — The test suite is too narrow to support the completion claim.** It checks one known point, three increasing frequencies, zero, and one negative input. It does not cover inverse behavior, round trips, finite-domain rejection, the upper Bark-domain boundary, or broad monotonicity.

No source or test files were changed. No write to `main`, no PR update, no merge, deletion, or force-push was made.

## 2. Exact source identities

All identities below are GitHub blob IDs as returned for the exact canonical commit, not SHA-256 checksums.

| Path | Blob ID |
|---|---|
| `src/bark-scale.mjs` | `78af7144832cf40493768dd1e10c1b50cc2a5b3d6b5e71efe083ef006d7f6d329` |
| `src/test-bark-scale.mjs` | `71404fb639d3f59a60428b7740f36e351a0836a0f34d2bee083ef006d7f6d329` |
| `STATE.md` | `aa33de2da90c1e880c898ad0ae45b4138af89238f5503b693dfaed2f3f9d5431` |
| `ledger.jsonl` | `0f5920b8fedc6850a93cd66f6b063a7643aaf11b83a042db68e2623a5da5739f` |
| `LOCKED IN LAW RULES.md` | `fe0beca300c47d2cf9fb4c847565ae9496ba4eb3402a017f80b3713d30a73fef` |

The exact Item 32 commit is unsigned and has parent `5d940dc1c72b55b502e88b86ba4ff143634410def6cf62773e7999558b8c8b34`. The commit adds `src/bark-scale.mjs` and `src/test-bark-scale.mjs`, and advances `STATE.md` from step 31 to step 32.

## 3. Mathematical and API review

The forward formula in the source is the stated Zwicker/Terhardt Bark approximation:

`z(f) = 13 atan(0.00076 f) + 3.5 atan((f/7500)^2)`

For finite (f \ge 0), the formula is increasing. Its limiting value as (f\to\infty) is:

`z_max = (13 + 3.5) π / 2 = 8.25π ≈ 25.918139392 Bark`.

Consequently, a real-valued inverse has a finite-frequency domain of `0 ≤ z < 8.25π`. The endpoint is an asymptote, not a finite frequency. The implementation currently does not encode this contract.

### Reproduced behavior

Using Node.js v22.16.0 and the exact source/test contents reconstructed from the audited GitHub blobs:

- Existing command `node test-bark-scale.mjs`: **PASS**.
- Reported known point: `z(1000 Hz) = 8.511`.
- `hzToBark(NaN)`: returns `NaN` (not rejected).
- `hzToBark(+Infinity)`: returns `25.918139392115794` (the asymptotic limit).
- `barkToHz(0)`: returns `null`.
- `barkToHz(8.51)`: returns `null`.
- `barkToHz(NaN)` and `barkToHz(+Infinity)`: also return `null`.
- A nominal round trip `hzToBark(barkToHz(8.51))` evaluates to `0`, demonstrating that the exported inverse is not a conversion.

This was a targeted local execution of the reconstructed exact file snapshot, not a full repository checkout or full-suite run.

## 4. Test coverage assessment

Current positive coverage:
- one reference value at 1000 Hz with a relatively broad ±0.05 Bark tolerance;
- ordering at 100, 500, 1000 and 2000 Hz;
- zero maps to zero;
- one negative finite input throws.

Missing required coverage:
- `barkToHz` is imported and tested;
- forward/inverse round trips over representative frequencies;
- NaN and both infinities for both functions;
- inverse rejection for negative Bark and for `z ≥ 8.25π`;
- inverse zero boundary and values close to the upper asymptote;
- broad monotonicity/property checks over a deterministic logarithmic frequency grid;
- explicit assertions for exception type and documented error contract.

The present test prints “ALL PASS” while a public exported inverse is entirely nonfunctional. That is a test-contract gap, not a false result from the specific assertions it currently performs.

## 5. Roadmap, state and evidence consistency

- `STATE.md` records current step 32, names Bark Scale Frequency Warping, and states that its oracles are green.
- The 100-algorithm research report places Bark Scale Frequency Warping at item 32 in its spectral-analysis category and gives the same formula/reference point.
- `LOCKED IN LAW RULES.md` Part B instead places soft clipping at item 32 and wavefolding at item 33. This should be resolved by naming the roadmap/category and using stable IDs rather than relying on an unqualified integer.
- The canonical `ledger.jsonl` content is exactly `PLACEHOLDER`. It cannot substantiate the claimed completion or preserve a machine-readable evidence record for this step.
- No dedicated DSP test workflow was present in the exact commit's check-runs. The only observed workflow run is Pages build/deployment run **52377483088** on this exact SHA: check `build` failed, `report-build-status` succeeded, and `deploy` was skipped. This is not a DSP test result and must not be described as either a DSP pass or DSP failure.

## 6. Recommended disposition and acceptance gates

**Do not treat Item 32 as fully complete yet.** Retain the current snapshot and history. Reconcile the item-numbering conflict without silently rewriting historical records.

A corrected candidate should:
1. define finite input and output domains explicitly;
2. reject NaN and ±Infinity consistently;
3. implement `barkToHz` with a deterministic monotonic root solver (for example, bounded bisection over a documented finite-frequency interval), or remove/defer the export until it is genuinely supported;
4. reject Bark values outside `[0, 8.25π)`;
5. add round-trip, boundary, non-finite, and broad monotonicity tests;
6. update the canonical state/evidence only after exact candidate tests run and the ledger is restored to valid, append-only JSONL records with source/test blob identities.

**Acceptance:** the new inverse round-trips representative frequencies within a documented tolerance; forward and inverse reject non-finite/out-of-domain values; all existing and new tests pass on the exact candidate SHA; the ledger record parses as JSON and points to exact blobs; and the roadmap mapping is explicitly resolved.

## 7. Verification boundary and coordination

- Audited exact main SHA: `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`.
- Exact source/test blob readback completed.
- Targeted Node.js reproduction completed as described above.
- No full repository test suite, DSP CI pass, performance benchmark, audio-host integration test, or perceptual evaluation is claimed.
- Claim #57 owns only this report path. Source, tests, state, ledger and other claims remain read-only.
- Separate active claims #56 (Control Center daily research), #4 (Control Center foundation), #20 (reference architecture), #21 (ledger recovery), #9/#17 (Oracle work), and #36 (lookahead review) were not taken over or modified.

**Final status: HOLD for implementation completion and evidence integrity.**
