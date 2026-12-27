# Oracle Harness numerical false-pass investigation — 2026-12-27

**Task:** `ORACLE-HARNESS-ASSERT-CLOSE-INVESTIGATION-20261227`  
**Claim:** GitHub issue #26; atomic lock `locks/ORACLE-HARNESS-ASSERT-CLOSE-INVESTIGATION-20261227`  
**Base:** `main@e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`  
**Inspected source:** PR #13 head `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`  
**Source blob:** `src/oracle-harness.mjs` — `7a6813e6291c25a26ed4417bf2860bc04314f3f4256a1f178f0d4773ba229d01`  
**Regression test blob:** `src/test-oracle-harness.mjs` — `bad122aada443de2f0c69835accc90910d76b1a821448915eb00957c82aaad87`  
**Mode:** read-only source investigation; no repository source/test edits.

## 1. Executive finding

**VERIFIED:** The current PR #13 Oracle Harness contains a false-pass in `assertClose`. The finite-DC regression test also relies on this helper without independently asserting that the computed DC value is finite. Thus a NaN result from `computeDC` can satisfy the test's numeric comparison.

**VERIFIED:** The same file contains related false-pass conditions in `errorMetric` and `spectralDelta`: NaN comparisons can bypass their threshold checks, and both functions compare only the common prefix of unequal-length arrays. Empty-array behavior is also misleading.

This is a test-oracle integrity defect, not evidence that the DSP algorithms themselves are wrong. It must be fixed before PR #13's regression suite can be treated as a reliable correctness gate.

## 2. Exact source observations

### `assertClose(actual, expected, tol = 1e-6)`

The implementation computes `Math.abs(actual - expected)` and throws only when `diff > tol`. For NaN, the difference is NaN and the greater-than comparison is false. Equal infinities also produce NaN when subtracted. A NaN tolerance makes every comparison against it false.

### `errorMetric(actual, expected, tol = 1e-5)`

The implementation sets `n = Math.min(actual.length, expected.length)`, checks only those `n` elements, and initializes `maxErr = 0`. Consequences:
- NaN element differences do not update `maxErr`.
- Unequal-length tails are ignored.
- Empty inputs return 0.

### `spectralDelta(a, b, maxDb = -60)`

The implementation also compares only `Math.min(a.length, b.length)`. Consequences:
- NaN in the common prefix propagates to a NaN dB result; `db > maxDb` is false, so it returns NaN without throwing.
- Empty common prefixes return `-Infinity`, which can be misread as a perfect/exceptional match.
- Unequal-length tails are ignored; a matching common prefix can return the floor value `-240 dB` despite unmatched samples.

### Existing regression-test gap

`src/test-oracle-harness.mjs` contains:

```js
assertClose(computeDC(samples), 0.1 / 3, 1e-12, 'DC is arithmetic mean');
```

It does not first assert `Number.isFinite(computeDC(samples))`. The same test separately confirms that `computeDC` propagates NaN and infinities; that is a valid diagnostic contract and should remain distinct from finite-value comparison assertions.

## 3. Reproduction evidence

**VERIFIED — isolated reproduction of the exact comparison logic**, using Node.js v22.16.0. The functions below were transcribed from the fetched PR #13 source blob; this was not a checkout or execution of the repository's complete test suite.

| Case | Observed result |
|---|---|
| `assertClose(NaN, 0)` | Returns without throwing |
| `assertClose(0, NaN)` | Returns without throwing |
| `assertClose(+Infinity, +Infinity)` | Returns without throwing |
| `assertClose(1, 1, NaN)` | Returns without throwing |
| `errorMetric([NaN], [0])` | Returns 0 |
| `errorMetric([1, 2], [1])` | Returns 0 |
| `errorMetric([], [])` | Returns 0 |
| `spectralDelta([NaN], [0])` | Returns NaN without throwing |
| `spectralDelta([], [])` | Returns -Infinity |
| `spectralDelta([1, 2], [1])` | Returns -240 |

Environment: Linux container, Node.js v22.16.0. The exact commands were an inline Node ESM script reproducing the three fetched function bodies and printing each return/throw outcome. No repository files were written or modified by this reproduction.

The issue #18 description independently reports the `assertClose(NaN, 0)` reproduction. A PR #13 reviewer comment also reports the `errorMetric` and `spectralDelta` cases. Those reports are corroborating evidence, not substitutes for the source inspection above.

## 4. Recommended contract (proposal, not implemented)

1. **Finite scalar comparison:** `assertClose` should require numeric, finite `actual` and `expected` values and a finite, non-negative tolerance. Reject invalid arguments with a descriptive error before calculating the difference.
2. **Explicit exceptional-value assertions:** tests that intentionally expect NaN or infinity should use explicit helpers/assertions (for example, `assertIsNaN` or `assertEqual` with a clearly documented `Object.is` policy). Do not make the normal approximate comparator silently accept non-finite values.
3. **Array shape:** `errorMetric` and `spectralDelta` should require equal lengths. A prefix comparison, if ever needed, should be a separately named API with explicit semantics.
4. **Empty inputs:** reject empty comparisons by default. If empty buffers are valid for a particular diagnostic, define and test that behavior explicitly rather than returning a value that resembles a perfect match.
5. **Finite samples and options:** reject non-finite samples in normal numeric-comparison APIs; validate tolerance/threshold arguments as finite and within their documented domains.
6. **No threshold weakening:** preserve existing DSP tolerances and thresholds unless a separately reviewed mathematical argument supports a change.

## 5. Required regression matrix

| Area | Red cases required | Green/boundary cases required |
|---|---|---|
| `assertClose` | NaN actual; NaN expected; +Infinity; -Infinity; equal infinities; NaN/±Infinity tolerance; negative tolerance | finite exact equality; finite within tolerance; finite exactly at tolerance; finite just outside tolerance |
| `errorMetric` | NaN/±Infinity in either input; unequal lengths in both directions; empty arrays; invalid tolerance | equal-length finite arrays; exact match; within/outside finite tolerance |
| `spectralDelta` | NaN/±Infinity samples; unequal lengths both directions; empty arrays; non-finite threshold | identical finite arrays; known finite difference; just below/above documented threshold |
| DC regression | mutate `computeDC` to return NaN while finite input is supplied | explicit `Number.isFinite(dc)` assertion before approximate comparison |

Use mutation testing to prove each defective behavior is caught. The red tests must fail against the current implementation before the fix and pass after it. Then run all root `src/test-*.mjs` tests and exact-head GitHub Actions CI.

## 6. Scope and ownership

- This investigation did not modify `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, or any other source/test file.
- PR #13 independent-review claim #17 owns `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md`; this report uses a different path.
- The older claim #9 names Oracle Harness source/test files as exclusive. Its lease is stale relative to this audit date; stale does not mean released. Do not edit those files until the owner/lock state is explicitly reconciled.
- Issue #26 claims only this report path. The source/test paths above are read-only for this task.
- PR #13 exact-head CI run #52172793111 is green for its stated tests, but it does not cover these false-pass cases. A green run cannot validate a missing regression.
- No local run of the full repository suite, no browser test, no performance benchmark and no security scan are claimed here.

## 7. Decision and next safe action

**Decision:** retain PR #13 as unmerged; do not treat its new finite-DC regression as sufficient until it cannot pass on NaN. Keep issue #18 as a separate defect from the helper-addition task.

**Next safe action:** after the active PR #13 review is completed and the stale claim #9 ownership is reconciled, acquire a new exact-path source/test claim for the numerical comparator fix. Implement the contract and regression matrix in that isolated branch, run all root DSP oracles, obtain exact-head CI, and request independent review. Do not merge automatically.

## 8. Limitations

This report is based on the exact GitHub-fetched source/test blobs identified above and an isolated Node reproduction of their relevant function logic. The repository checkout and full suite were not run locally. The report does not certify the correctness of any DSP implementation or license/provenance of other repository assets.
