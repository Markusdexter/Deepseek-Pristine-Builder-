# Independent review and reconciliation plan — Oracle Harness PR #47 and PR #13 — 2026-12-28

**Task:** `ORACLE-PR47-PR13-RECONCILIATION-REVIEW-20261228`  
**Claim:** issue #50  
**Lock:** `locks/ORACLE-PR47-PR13-RECONCILIATION-REVIEW-20261228`  
**Review branch:** `workbench/oracle-pr47-pr13-reconciliation-review-20261228`  
**Canonical baseline:** `main@101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28`  
**Scope:** read-only comparison of PR #47, PR #13 and current main. No source/test/PR/claim changes.

## 1. Executive decision

**Do not merge PR #47 or PR #13 independently as the final Oracle Harness integration. Create one reconciled candidate from current main.**

- **PR #47 is the stronger comparator repair.** It hardens `assertClose`, `errorMetric`, `spectralDelta`, reference validation in `runOracle`, and fixes the demo's red path so the mutation is actually compared against a reference.
- **PR #47 alone is incomplete for current main.** It removes neither nor adds the missing `computeDC` and `hasNaNOrInf` exports; in fact those exports remain absent. Existing root tests on current main import them, so the suite will fail at module linking if PR #47 alone is applied.
- **PR #13 supplies the missing diagnostics.** It adds `computeDC` and `hasNaNOrInf` with useful IEEE-754 behavior and tests, and its exact-head CI run passed the root DSP tests on its stacked branch.
- **PR #13 alone does not fix the numerical false-pass.** Its `assertClose`, `errorMetric`, and `spectralDelta` retain the defects from issue #18; its demo also calls `runOracle(input, mutator)` without a reference, so it never compares the mutation.
- The branches share the same source/test paths but have very different ancestry. PR #13 is stacked on the old Control Center workbench and includes many unrelated DSP/state/ledger paths; PR #47 is a focused branch from main. Do not merge or cherry-pick PR #13 wholesale into PR #47.

**Recommended integration:** start a new branch from current main `101c62df...`; use PR #47's comparator implementation and corrected demo; port only the two diagnostic exports and their explicit IEEE tests from PR #13; combine both test sets into one `src/test-oracle-harness.mjs`; run all root DSP tests; obtain exact-head CI and independent review. Preserve both original PRs and their evidence.

## 2. Exact PR and branch identities

### PR #47 — finite-comparator repair

- State: open, draft, unmerged; GitHub currently reports mergeable.
- Base: `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Head branch: `workbench/oracle-harness-finite-comparators-20261228`.
- Head: `fa782c8bd2bdcfab5769b3f48453fd70518233b1dae64c3bb5cc374499a0e2c4`.
- Compare to current main `101c62df...`: diverged, 6 commits ahead / 1 behind; merge base `fa13507b...`. The only intervening main commit adds the Ballistics audit report.
- Changed paths: `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, `coordination/evidence/ORACLE-HARNESS-FINITE-COMPARATORS-2026-12-28.md`.
- Source blob: `f95ed2be944be59ec3ed47b3af5441a7d163aaf30ac7a5b82614b7328552018a`; evidence raw SHA-256 `6ed02c97569e936f28b179062a71d0379ad5949557466c943075e65bc7fdc7ac`.
- Test blob: `d3dde99ff825f47867c1683d41747f318b48188a955d329a52a9d47fc5f32a60`; evidence raw SHA-256 `1c648a88fe7a58292f4f5d82b3a99ccbda1efec47a0d590b3b82c9816bc2cd36`.
- Evidence blob: `77603f5fa23def4ce84cc11339d0fc4af24c426f8f01a19ea14e6a2a1e5e4939`.
- Exact-head Actions lookup: no workflow runs.
- Author-reported local Node.js v22.16.0 checks: both `node --check` calls, `node src/test-oracle-harness.mjs` (47 explicit rejection cases plus valid/boundary/typed-array/identity cases), and `node src/oracle-harness.mjs` PASS. These are author-provided results, not independently reproduced here.

### PR #13 — DC diagnostics and regression coverage

- State: open, non-draft, unmerged; GitHub currently reports mergeable.
- Base: `workbench/control-center-20261226@64df807585a7b588b32e09731ea800d2a6f5f2f5f86f2c880d442b8883df7c5a`.
- Head branch: `workbench/oracle-harness-contract-20261226`.
- Head: `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`.
- Compare to current main `101c62df...`: diverged, 5 commits ahead / 15 behind; merge base `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.
- PR #13 changes 20 paths, including Oracle Harness source/test, STATE, ledger and many DSP modules. It is not a focused patch suitable for wholesale merge into main.
- Source blob: `7a6813e6291c25a26ed4417bf2860bc04314f3f4256a1f178f0d4773ba229d01`.
- Diagnostic test blob: `bad122aada443de2f0c69835accc90910d76b1a821448915eb00957c82aaad87`.
- Exact-head Actions run: #52172793111, job #161331612746, conclusion SUCCESS.
- The job log confirms the following passed on the PR #13 branch: `src/test-dc-blocker.mjs`, `src/test-foundations.mjs`, `src/test-oracle-harness.mjs`, `src/test-rbj-biquad.mjs`, and `src/test-svf.mjs`, plus JavaScript syntax and static checks. This is real CI evidence for that exact PR #13 snapshot; it is not CI for PR #47 or the future combined candidate.
- Claim #17's exclusive review report path remains untouched.

### Current main

- Commit: `101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28`.
- `src/oracle-harness.mjs` blob: `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`.
- Current source exports `assertClose`, `nullTest`, `computeRMS`, `computePeak`, `spectralDelta`, `errorMetric`, `runOracle`, and the demo. It does **not** export `computeDC` or `hasNaNOrInf`.
- `src/test-dc-blocker.mjs` blob `9f011ce6e54ff5d9a80d57b37a35e0a3db9c20cdb7f13a24cd51ed866431c476` imports `computeDC`.
- `src/test-foundations.mjs` blob `9cbccce9e633c33b02072124025eee1e9547b33eb9dff45560fa56c0aa6b1d8b` imports `hasNaNOrInf`.
- **Static integration finding:** the current main Oracle Harness module lacks two named exports imported by existing root tests. Node ESM will reject those imports before test execution. PR #13 adds both exports and its CI log demonstrates those tests pass on that branch. PR #47 does not add them.

## 3. What PR #47 correctly fixes

### Scalar comparator

`assertClose` now requires finite numeric `actual` and `expected` values and a finite non-negative tolerance before comparing. This closes NaN, infinity and invalid-tolerance false passes. Finite operands whose subtraction overflows to Infinity still fail the comparison.

### Array comparators

`errorMetric` and `spectralDelta` now:
- accept ordinary arrays and typed arrays, but not DataView;
- reject empty buffers;
- reject every non-finite sample;
- require equal lengths rather than silently truncating to the common prefix;
- validate tolerance/threshold values;
- reject a non-finite computed spectral result.

The -240 dB floor for identical non-empty arrays is consistent with the existing `Math.max(rms, 1e-12)` calculation; the prior `-Infinity` result applied to empty inputs, which are now rejected.

### runOracle and demo

The explicit `reference !== null && reference !== undefined` check correctly distinguishes “no reference supplied” from an empty reference. An empty reference is now passed into validation and rejected. The demo passes the original input to the mutator run, so the red-path comparison actually executes.

## 4. Required integration: preserve PR #13 diagnostics

PR #13 adds these functions:

```js
export function computeDC(buf) {
  if (!buf || buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  return sum / buf.length;
}

export function hasNaNOrInf(buf) {
  if (!buf || buf.length === 0) return false;
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) return true;
  }
  return false;
}
```

These have deliberate semantics:
- `computeDC` returns 0 for absent/empty buffers and naturally propagates NaN/±Infinity for diagnostic tests.
- `hasNaNOrInf` detects NaN/±Infinity; absent/empty buffers return false.

Keep these IEEE-754 diagnostic tests separate from finite approximate comparisons. With the hardened PR #47 `assertClose`, the ordinary finite DC mean assertion is protected from NaN false-pass while explicit NaN/Infinity behavior remains tested by `Number.isNaN` and direct equality assertions.

**Do not copy PR #13's entire branch.** Port only the two helper exports and their diagnostics tests, because PR #13 includes many other files and a stale stacked base. Merge its diagnostic tests into the new comparator test file rather than retaining two competing versions of `src/test-oracle-harness.mjs`.

## 5. Review findings and remaining test gaps

| ID | Severity | Finding | Required action |
|---|---|---|---|
| OI-01 | Critical integration | PR #47 lacks `computeDC` and `hasNaNOrInf` required by existing root tests | Port these exports and tests from PR #13 |
| OI-02 | Critical integration | PR #13 leaves comparator false-passes and the demo's reference-less red path | Use PR #47 comparator guards and demo fix |
| OI-03 | High | PR #13 is stacked on old PR #5 base and modifies 20 paths | Do not merge/cherry-pick wholesale |
| OI-04 | Medium | PR #47 tests do not test a finite `errorMetric` difference above tolerance | Add a known over-tolerance red case and exact-boundary green case |
| OI-05 | Medium | PR #47 tests do not test a finite non-identical `spectralDelta` above `maxDb` | Add known below/at/above threshold cases |
| OI-06 | Low / follow-up | `nullTest` checks only input length; a chain returning a longer output with the same prefix can pass | Consider a separate length-equality guard and regression; do not silently broaden this PR without owner agreement |

Additional review notes:
- Mixed Float32/Float64 arrays are accepted intentionally by the current tests.
- BigInt typed arrays and DataView are rejected through the finite-sample/type checks.
- Empty and unequal-length semantics are deliberately stricter and should be documented as an API change.
- The 47 rejection-case count is author-reported and visible in the test file; this review did not execute it locally.
- No full root suite is claimed for PR #47.

## 6. Recommended single-candidate integration sequence

1. Start a fresh branch from current main `101c62df...`; do not rebase or force-push either existing PR.
2. Port PR #47's comparator guards, equal-length/non-empty buffer contract, finite-result checks, `runOracle` reference semantics and corrected red demo.
3. Port only PR #13's `computeDC` and `hasNaNOrInf` exports, preserving their documented IEEE behavior.
4. Combine both test sets into one `src/test-oracle-harness.mjs`; include explicit finite DC mean, empty/absent buffer, NaN and ±Infinity propagation/detection tests.
5. Add finite errorMetric mismatch and spectralDelta threshold red/green tests.
6. Confirm `src/test-dc-blocker.mjs` and `src/test-foundations.mjs` import successfully and pass.
7. Run every root `src/test-*.mjs` test on the exact candidate. Record command, Node version, exit status, output, exact source/test blob IDs and raw SHA-256.
8. Add/enable a reviewed repository-quality workflow on the canonical path before relying on CI; current main has no workflow file. Do not copy the whole stale PR #5 branch just to obtain a workflow.
9. Obtain exact-head Actions results and independent review; only then consider integration. Keep PR #13 and #47 open/unmerged until the combined candidate is accepted.

## 7. Governance and safety status

- Active issue #18 implementation claim comment #8137443602 owns `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, and its evidence path. This review did not edit those paths.
- Claim #17 owns `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md`; this report uses a separate path.
- PR #13 remains open and unmerged; its successful CI run does not approve the current PR #47 source.
- PR #47 remains open, draft and unmerged; no exact-head Actions run.
- Main remains unchanged.
- No source/test execution was performed by this review; the PR #13 CI evidence and PR #47 author-reported local results are clearly distinguished above.
- No merges, force-pushes, deletions, or writes to other claims occurred.

## 8. Final disposition

**PR #47: accept as the preferred comparator-hardening source, subject to diagnostics integration and added threshold tests.**  
**PR #13: preserve its two diagnostic exports and IEEE regression evidence; do not merge its stacked branch wholesale.**  
**Integration: one new candidate from current main is required.**

This review is a decision document, not an implementation or merge authorization.


## 9. Append-only wording correction

Section 1's PR #47 bullet contains a wording typo: “It removes neither nor adds the missing `computeDC` and `hasNaNOrInf` exports.” The intended and verified statement is: **PR #47 does not add or export `computeDC` or `hasNaNOrInf`; those exports are absent from its source snapshot.** The root-test imports and PR #13 source additions are recorded in sections 2 and 4. No source or test files were changed.


## 10. Governance incident — documentation commit landed on canonical main

**Verified incident:** the initial `create_file` operation for this report was called with the dedicated work branch name, but the resulting commit `0bee7599e3ecb3c61aa9e04b2e962f17619e8f9932a1419fc20905784c4a7c9a` has parent `101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28` and is now the canonical `main` ref. A subsequent live tree read confirms that this commit added only this report path:
- Main report blob: `6bc59572b1bed780b2963ba4ed087d79317504fa4674429ec671449325dffc0e`.
- Main report Git-tree size: 12,650 bytes.
- Commit diff: one added documentation file, 158 lines; no source, test, workflow, ledger, Control Center, PR #13, or PR #47 files changed.

The intended dedicated branch was then fast-forwarded from the exact previous main head to the report commit and contains this report plus the append-only wording correction. Draft PR #53 contains only the correction/addendum relative to the now-current main.

This was an unintended direct documentation commit to main and is a process violation. The operation's branch-routing behavior is not explained by the available evidence; do not assume the branch argument was honored. No revert, reset, deletion, or history rewrite was attempted, because those would introduce further unapproved changes and could remove the only copy of the report from canonical history. The current canonical main is therefore `0bee7599...` until the repository owner decides otherwise.

**Mitigation:** record the incident, preserve the commit and both report copies, keep PR #53 draft/unmerged, and use only a verified fast-forward ref update after inspecting the exact target parent for any future report writes. No further source or main changes were made by this review.
