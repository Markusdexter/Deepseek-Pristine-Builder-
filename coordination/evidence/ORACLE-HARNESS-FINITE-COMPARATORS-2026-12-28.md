# Oracle Harness finite-comparator repair — 2026-12-28

## Status

**IMPLEMENTED; focused local verification PASS; independent review and repository-wide CI pending.**
This is a proposal on an isolated work branch. Canonical `main` was not changed.

## Provenance

- Canonical base: `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`
- Work branch: `workbench/oracle-harness-finite-comparators-20261228`
- Claim: issue #18, comment #8137443602.
- Source path: `src/oracle-harness.mjs`
  - GitHub content/blob identity: `f95ed2be944be59ec3ed47b3af5441a7d163aaf30ac7a5b82614b7328552018a`
  - Raw file SHA-256: `6ed02c97569e936f28b179062a71d0379ad5949557466c943075e65bc7fdc7ac`
- Regression path: `src/test-oracle-harness.mjs`
  - GitHub content/blob identity: `d3dde99ff825f47867c1683d41747f318b48188a955d329a52a9d47fc5f32a60`
  - Raw file SHA-256: `1c648a88fe7a58292f4f5d82b3a99ccbda1efec47a0d590b3b82c9816bc2cd36`
- Tested combined source/test revision: `060d7bdb07a0a1c673147e0b0fac2d4eb039274f1a465195e0570cf1d4129ab6`; evidence is bound to the exact file identities above.
- Runtime: Node.js v22.16.0.

## Contract implemented

1. `assertClose` accepts only finite numeric actual/expected values and a finite, non-negative tolerance.
2. `errorMetric` and `spectralDelta` accept only ordinary arrays or typed arrays (not DataView), require non-empty equal-length inputs, and reject every non-finite sample.
3. `errorMetric` rejects non-finite or negative tolerance.
4. `spectralDelta` rejects a non-finite dB threshold and refuses to return a non-finite computed result. Identical arrays return the finite floor (-240 dB), not negative infinity.
5. `runOracle` validates any supplied reference, including an empty array; null/undefined continue to mean no reference.
6. Existing `computeRMS`, `computePeak`, and `nullTest` implementations were left unchanged.
7. The existing demo's red mutation path was defective: it called `runOracle` without a reference, so the mutator was never compared. The demo now supplies the original input as its reference, making the red path meaningful.

## Local verification

All commands were run against the exact implementation content represented by the file identities above, in Node.js v22.16.0:

- `node --check src/oracle-harness.mjs` — PASS.
- `node --check src/test-oracle-harness.mjs` — PASS.
- `node src/test-oracle-harness.mjs` — PASS; 47 explicit rejection cases plus valid finite/boundary/typed-array/identity cases.
- `node src/oracle-harness.mjs` — PASS; identity null test remains green and the mutation is rejected by the reference comparison.

The regression matrix covers NaN, +Infinity and -Infinity on both scalar sides and in both compared buffers; negative/non-finite and non-numeric tolerances; non-finite and non-numeric spectral thresholds; unequal lengths in both directions; empty arrays and typed arrays; non-buffer values; DataView; runOracle with an empty reference; and finite extreme operands whose subtraction overflows.

## Boundaries and pending gates

- No full repository-wide DSP test suite is claimed.
- No GitHub Actions/CI pass is claimed. The canonical `main` tree currently has no workflow files; related workflow configuration exists on a separate Control Center proposal branch, not on this base.
- The existing `src/test-dc-blocker.mjs` and `src/test-foundations.mjs` import `computeDC` / `hasNaNOrInf`, which are proposed separately in PR #13 and are not exports on this canonical main snapshot. This pre-existing branch integration gap is not silently folded into this fix.
- PR #13 modifies the same Oracle Harness source on a different stacked base. Reconcile the two proposals deliberately; do not overwrite either branch or infer that either PR is merge-ready.
- Independent review must re-run the tests from the exact PR head and inspect overflow, typed-array, and contract behavior before approval.

## Safety

No writes to `main`; no force-push, merge, deletion, or unrelated path changes. The earlier read-only investigation (#26 / PR #27) and independent PR #13 review (#19) remain preserved as separate evidence.
