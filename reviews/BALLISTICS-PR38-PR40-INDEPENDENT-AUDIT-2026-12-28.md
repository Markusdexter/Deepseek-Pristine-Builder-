# Independent audit — overlapping ballistics finite-input patches (#38 and #40)

**Task:** `BALLISTICS-PR38-PR40-INDEPENDENT-AUDIT-20261228`  
**Claim:** [issue #43](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/43)  
**Lock:** `locks/BALLISTICS-PR38-PR40-INDEPENDENT-AUDIT-20261228`  
**Review branch:** `workbench/ballistics-pr38-pr40-independent-audit-20261228`  
**Canonical base:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Review mode:** read-only source review plus independent targeted Node.js reproductions. Only this review report was written.

## Executive disposition

**Do not merge PR #38 and PR #40 together.** They are separate, divergent branches that modify the same four source/test paths. Both are draft, neither has an exact-head Actions run, and neither has an independent GitHub review.

- **PR #38 is the stronger safety starting point** because it preflights every sample in `processBallisticsBuffer` before advancing envelope state, and it has broader numeric rejection coverage. However, it removes the existing public `timeConstantSeconds` export from `src/tau-coefficient.mjs`. Restore that API and add a regression test before accepting it.
- **PR #40 preserves `timeConstantSeconds`**, but its `processBallisticsBuffer` does not preflight input. A later invalid sample throws after earlier samples have already changed the state. This was independently reproduced. PR #40 needs the block-level state-safety guard and regression from PR #38.
- A single reconciled candidate should retain PR #38's preflight and broader boundary coverage, restore `timeConstantSeconds`, and receive exact-head CI plus independent review. This is a recommendation, not an edit or merge authorization.

No source or test files were changed. No implementation branch was modified. No merge, deletion, force-push or main write occurred.

## 1. Exact snapshots and ancestry

Both PRs target `main` at the same canonical base:

`fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.

### PR #38 — `workbench/ballistics-tau-finite-inputs-20261228`

- Current PR head: `36bbf08ca040acdb42c747cee63d12f2e098de474747b1ef7200e3515b1f9e60`.
- PR metadata: open, draft, mergeable; 10 commits, 5 changed paths.
- Exact source/test identities read from the current branch:
  - `src/ballistics.mjs`: `56b030c8f1ce48d27cdbceaf2a5fdc6f656a43ac87d991dfc65eb60708b4e113`
  - `src/tau-coefficient.mjs`: `16cc08466513e6b9efca10be7901d44e773b533baee693d6d99619ca19ee449e`
  - `src/test-ballistics.mjs`: `65f1659ec8e65b583efd4b37e65bcf5f7726027b945dd0d78acc43cbbe256a14`
  - `src/test-tau-coefficient.mjs`: `f5f7dd13ab0b7fa52988e008e3c1c4e65edf5f45cd5cdbc29873ca7a4e1de3d1`
  - Evidence report: `8123af747f5db83c2171256d12cdab690be8eec1112200fe4f02a2443aa59a77`
- The evidence report's tested source/test revision is `5f7b96636f62c8661a8fbdcb6d03457f8ad218e95b648adaf481a69553bddee9`. Compare of that revision to current PR head shows exactly one commit ahead and only the evidence file modified. Thus the current source/test blobs remain the tested source/test snapshot.
- Exact-head Actions lookup: no workflow runs.
- Submitted PR reviews: none.

### PR #40 — `workbench/ballistics-finite-input-guard-20261228`

- Current PR head: `701c712b287793e081e5b9d0a7d0c52f7e993d513686673ba7d5896fb8ea3983`.
- PR metadata: open, draft, mergeable; 5 commits, 5 changed paths.
- Exact source/test identities read from the current branch:
  - `src/ballistics.mjs`: `9a154c04d047034f4c36231273496609647751e3e10067012bce22be8553a054`
  - `src/tau-coefficient.mjs`: `b20313902112e4e7d0d3570063c811e0880ee16b4c306a625f9a3573d1322e92`
  - `src/test-ballistics.mjs`: `a58f1a795e1ee741d8b9f551e2323b7455a4be693dcf8c0e4298b738a90c7deb`
  - `src/test-tau-coefficient.mjs`: `c6adf83c40289fcb02ac5be518964f034a13878f1a31c8b66e5fb603a3e65be8`
  - Evidence report: `07fabb9ee28ed8b2740c0a7fffd8e04ced81e8f4b5b9b6f822af735befd6ce35`
- Exact-head Actions lookup: no workflow runs.
- Submitted PR reviews: none.

### Branch relationship

Comparing PR #38 head `36bbf08c...` to PR #40 head `701c712b...` returns **diverged**, with PR #40 five commits ahead and PR #38 ten commits behind; their merge base is the canonical `fa13507b...`. Both independently modify the same four source/test paths plus their own evidence file. These are competing implementations, not a clean stacked sequence. Reconcile into one new candidate rather than merging both branches.

## 2. Finding B-01 — PR #38 removes an existing exported API

**Severity:** Medium / compatibility regression.

Canonical main exports:
`coeffFromTau`, `alphaFromTau`, `tauFromCoeff`, `tauFromAlpha`, and `timeConstantSeconds`.

PR #38's `src/tau-coefficient.mjs` exports only the first four. It drops the existing convenience function:

```js
export function timeConstantSeconds(coeff, sampleRate) {
  return tauFromCoeff(coeff, sampleRate);
}
```

PR #40 retains this export and adds a regression assertion for it. PR #38's replacement test imports only the four conversion functions and does not detect the API removal.

Independent module inspection under Node.js v22.16.0 confirmed:
- PR #40 module: `typeof timeConstantSeconds === "function"`.
- PR #38 module: `typeof timeConstantSeconds === "undefined"`.

**Required correction:** preserve `timeConstantSeconds` as a named export and test its delegation/round-trip behavior. Do not silently remove a public export while hardening numeric inputs.

## 3. Finding B-02 — PR #40 block processing partially mutates state before rejection

**Severity:** High / state consistency.

PR #40 correctly rejects a non-finite scalar target before that individual `process()` call mutates state. But `processBallisticsBuffer()` loops over the block and calls `ballistics.process()` sample by sample without first validating all values.

Node.js v22.16.0 reproduction using the fetched PR #40 source snapshot:

```js
const b = createBallistics();
const before = b.getGainDb(); // 0
try {
  processBallisticsBuffer(b, [-6, -3, NaN, 0]);
} catch (error) {
  // RangeError: targetGainDb must be finite
}
console.log(before, b.getGainDb());
// 0, -0.03731824970207396
```

The function throws on the third sample, but the first two valid samples have already advanced the envelope. A caller that catches the error cannot assume the rejected block left the state unchanged. This violates the stronger all-or-nothing block behavior that PR #38 explicitly implements and tests.

**Required correction:** preflight the complete block for finite values and valid length before processing any sample; add a regression that snapshots state, passes a valid prefix followed by NaN/±Infinity, asserts rejection, and asserts state is unchanged.

## 4. Comparative numerical and test coverage

Both branches:
- reject non-finite and non-positive constructor tau/sample-rate inputs;
- reject non-finite scalar target gain before scalar state mutation;
- guard forward/inverse coefficient conversion against non-finite or unrepresentable endpoints;
- preserve normal attack/release timing in the targeted checks.

PR #38 adds:
- block-level finite preflight and state-preservation test;
- checks for alpha rounding to exactly 1;
- inverse tau underflow and overflow cases;
- 53 explicit tau/coefficient rejection cases, plus constructor and scalar-state cases.

PR #40 adds:
- explicit `timeConstantSeconds` export and delegation test;
- a shorter tau rejection matrix of 36 cases;
- no block-level preflight or partial-mutation regression.

Independent targeted checks were run under Node.js v22.16.0 against locally reconstructed source/test snapshots from the fetched exact GitHub contents:
- PR #38 ballistics response: PASS; attack to 50% = 3.4583 ms, release recovery = 103.9583 ms.
- PR #38 tau/conversion matrix: PASS; 53 rejection cases.
- PR #40 ballistics response: PASS; attack to 50% = 3.4583 ms, release recovery = 103.9583 ms; 18 constructor/scalar rejection cases in the copied targeted check.
- PR #40 tau/conversion matrix: PASS; 36 rejection cases.
- PR #40 block partial-state mutation: reproduced as described above.
- PR #38 missing export: confirmed by module namespace inspection.

**Verification boundary:** these are targeted independent checks/reproductions, not a full checkout or full repository-wide `src/test-*.mjs` run. No CI pass is claimed. No iOS/DAW callback or real-time performance validation was performed.

## 5. Evidence and governance

- PR #38's evidence source/test revision is internally consistent with its current source/test blobs; the one later commit changes only the evidence report.
- PR #40's evidence report records the same source/test blob identifiers returned by the current branch read-back. Its UTF-8 byte counts also match the fetched file contents.
- Both implementation claims (#29 comment #8136465541 and issue #33) are marked completed with retained lock refs. The retained refs are historical evidence, not active leases.
- Both PRs remain draft; neither has exact-head Actions runs or submitted independent reviews.
- Main's Oracle Harness false-pass issue #18 remains separate and unresolved; neither ballistics branch touches it.

## 6. Final recommendations

| Item | Disposition | Reason |
|---|---|---|
| PR #38 | **HOLD pending API restoration** | Stronger block transaction safety and broader boundary coverage, but removes `timeConstantSeconds` |
| PR #40 | **HOLD pending block preflight** | Preserves API, but partial state mutation remains in block processing |
| Integration | **One reconciled candidate only** | Branches diverged from the same base and overlap the same paths |
| CI/review | **Required before merge** | No exact-head Actions runs and no independent reviews |
| Main | **Preserve** | No changes made |

Recommended path: use PR #38's block preflight and broader rejection coverage as the base for a single reconciled candidate; restore and test `timeConstantSeconds`; compare all existing finite-input behavior against main; run the full root DSP suite and exact-head CI; then obtain an independent review. Keep both original PR branches and evidence intact for historical comparison. No merge is authorized by this report.
