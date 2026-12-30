# Integrated Oracle Harness repair — 2026-12-29

## Status
**Implementation candidate created from current canonical main.** Local Node.js checks passed for the integrated Oracle regression, DC Blocker, Foundations, RBJ Biquad, SVF, and the standalone demo. Exact-head GitHub Actions and independent review remain pending. No merge or main write performed.

## Provenance
- Canonical base: `main@7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`
- Base tree: `f2c50948ebaf72d4a38c5e0c9615ee58e9c3c69b0c63768193cb1928661419cb`
- Work branch: `workbench/oracle-harness-integrated-repair-20261229`
- Lock ref: `locks/ORACLE-HARNESS-INTEGRATED-REPAIR-20261229`
- Related artifacts preserved: issue #18; PR #13; PR #47; PR #53.
- Scope limited to `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, and this evidence file.

## Integrated changes
1. Ported PR #47 finite scalar and buffer validation: reject NaN, infinities, invalid tolerances/thresholds, empty buffers, unequal lengths, invalid buffer types, and non-finite comparison results.
2. Kept the PR #47 repaired mutation demo, comparing mutated output against the original input.
3. Preserved PR #13's `computeDC` arithmetic-mean helper and `hasNaNOrInf` diagnostic helper, including their documented IEEE-754 behavior and empty-input semantics.
4. Hardened `nullTest`: requires a function and finite non-empty input/output buffers, and rejects both truncated and extended outputs.
5. Added finite over-tolerance and spectral threshold-crossing regression cases that were missing from PR #47.
6. Combined the diagnostic and comparator regression coverage into one test file.

## Local verification
Runtime: Node.js v22.16.0.
- `node --check src/oracle-harness.mjs` — PASS.
- `node --check src/test-oracle-harness.mjs` — PASS.
- `node src/test-oracle-harness.mjs` — PASS.
- `node src/test-dc-blocker.mjs` — PASS; DC mean 0.000096, RMS 0.070857, tail delta -51.35 dB.
- `node src/test-foundations.mjs` — PASS; RMS 0.176939, peak 0.250000, NaN=false.
- RBJ Biquad core oracle reproduction — PASS.
- SVF core oracle reproduction — PASS.
- `node src/oracle-harness.mjs` — PASS; identity green and mutation correctly rejected.

The local DC Blocker and Foundations scripts reproduce the current-main test assertions. RBJ and SVF checks were locally reconstructed from the current-main test/source content. These are local results, not GitHub Actions evidence. No full repository-wide suite is claimed.

## Pending gates
- Verify the exact remote branch file contents against this candidate.
- Run exact-head CI if a workflow is available on the current-main base; otherwise record the absence and retain the local evidence boundary.
- Obtain independent review of the integrated branch, especially empty/null behavior, typed arrays, overflow, threshold boundaries, and the diagnostic helper semantics.
- Do not merge until those gates are satisfied.

## Safety and integration
- No writes to canonical main.
- No edits to PR #13, PR #47, or PR #53.
- No deletions, force-pushes, merges, or unrelated DSP changes.
- Earlier review/coordination artifacts remain unchanged.


## Append-only execution provenance clarification

The three remote branch blobs were fetched after the commit and their Git blob SHAs exactly matched the three blob IDs created for this candidate. This verifies remote readback of the submitted source, regression test, and evidence files.

The Node.js executions were performed in a local working directory containing a reconstruction of the submitted implementation and regression logic. The local environment could not resolve github.com, so it could not check out and execute the exact remote branch commit. The RBJ and SVF checks were also reconstructed from the current-main source/test content rather than run as byte-identical repository files.

Accordingly, the local PASS results are implementation-level supporting evidence, **not an exact-commit execution claim**. Exact-head execution and independent review remain mandatory before merge. No GitHub Actions workflow exists on the base commit and no Actions run exists for this branch.


## Append-only follow-up audit — optional-reference output validation

A further read-through found that `runOracle(input, chain)` could return a non-finite output when called without an optional reference. The comparator helpers rejected non-finite values, but the no-reference path did not inspect the chain or output. The candidate now validates the chain function and finite, non-empty input/output buffers even when no reference is supplied. Regression cases cover the no-reference valid path, NaN output, invalid chain, and empty input.

This is an additional candidate change only. It has not been executed from an exact checkout of the remote head; the existing verification boundary remains in force.