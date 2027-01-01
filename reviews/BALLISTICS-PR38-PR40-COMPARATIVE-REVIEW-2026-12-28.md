# Comparative independent review — Ballistics finite-input proposals PR #38 and PR #40

**Review status:** static comparative review complete; runtime replication and CI remain pending.  
**Issue:** #29.  
**Canonical base:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.  
**Reviewer claim:** #41 (`BALLISTICS-PR38-PR40-COMPARATIVE-REVIEW-20261228`).  
**Review branch:** `workbench/ballistics-pr38-pr40-comparative-review-20261228`.

## Disposition

**PR #38 is the stronger candidate for further verification. PR #40 should not be merged as-is. Neither proposal is approved for merge or production release.**

The decisive functional difference is block failure atomicity: PR #38 preflights every target gain before processing any sample; PR #40 processes sequentially without preflight. With PR #40, a block such as `[-6, -3, NaN, 0]` advances the envelope for the first two samples before throwing on the third. The caller receives an exception but the envelope state has already changed. PR #38's preflight prevents this partial update and includes a regression test for it.

## Exact revisions and path comparison

Both proposals target `main` at the same exact base SHA above.

| Item | PR #38 | PR #40 |
|---|---|---|
| Head SHA | `36bbf08ca040acdb42c747cee63d12f2e098de474747b1ef7200e3515b1f9e60` | `701c712b287793e081e5b9d0a7d0c52f7e993d513686673ba7d5896fb8ea3983` |
| Branch | `workbench/ballistics-tau-finite-inputs-20261228` | `workbench/ballistics-finite-input-guard-20261228` |
| Compare to main | 10 ahead / 0 behind | 5 ahead / 0 behind |
| Changed paths | Same four DSP source/test paths plus one evidence report | Same four DSP source/test paths plus one evidence report |
| Merge state | Draft, unmerged | Draft, unmerged |
| GitHub Actions for exact head | None found | None found |
| Independent PR review | None recorded | None recorded |

### PR #38 exact source/test blob IDs read from its current branch

- `src/ballistics.mjs`: `56b030c8f1ce48d27cdbceaf2a5fdc6f656a43ac87d991dfc65eb60708b4e113`
- `src/tau-coefficient.mjs`: `16cc08466513e6b9efca10be7901d44e773b533baee693d6d99619ca19ee449e`
- `src/test-ballistics.mjs`: `65f1659ec8e65b583efd4b37e65bcf5f7726027b945dd0d78acc43cbbe256a14`
- `src/test-tau-coefficient.mjs`: `f5f7dd13ab0b7fa52988e008e3c1c4e65edf5f45cd5cdbc29873ca7a4e1de3d1`
- Evidence report: `8123af747f5db83c2171256d12cdab690be8eec1112200fe4f02a2443aa59a77`

### PR #40 exact source/test blob IDs read from its current branch

- `src/ballistics.mjs`: `9a154c04d047034f4c36231273496609647751e3e10067012bce22be8553a054`
- `src/tau-coefficient.mjs`: `b20313902112e4e7d0d3570063c811e0880ee16b4c306a625f9a3573d1322e92`
- `src/test-ballistics.mjs`: `a58f1a795e1ee741d8b9f551e2323b7455a4be693dcf8c0e4298b738a90c7deb`
- `src/test-tau-coefficient.mjs`: `c6adf83c40289fcb02ac5be518964f034a13878f1a31c8b66e5fb603a3e65be8`
- Evidence report: `07fabb9ee28ed8b2740c0a7fffd8e04ced81e8f4b5b9b6f822af735befd6ce35`

All ten source/test blobs were read back from their respective branches. This review did not locally execute either branch's code; the test results below are reported by the respective implementation evidence, not independently replicated here.

## Functional comparison

### Findings in favour of PR #38

1. **Block atomicity:** `processBallisticsBuffer` validates the array-like length and scans every target for finiteness before mutating the envelope. Its test passes a valid prefix followed by NaN and asserts the envelope state is unchanged.
2. **More complete numerical edge coverage:** rejects finite extreme products and inverse conversions that overflow/underflow; checks the alpha endpoint where a representable coefficient still makes `1 - coefficient` round to exactly 1.
3. **Input contract:** validates the block's array-like length before allocation/processing.
4. **Reported test coverage:** evidence records 53 tau/coefficient rejection cases, 15 constructor rejection cases, 3 scalar target/state cases and 1 invalid-block state case (72 explicit rejection/state-safety cases total), plus finite response and round-trip oracles.

### PR #40 limitations relative to PR #38

1. **Partial state mutation:** its `processBallisticsBuffer` directly loops and calls `ballistics.process` without preflight. An invalid later sample throws after earlier samples have advanced the envelope. Its current tests do not cover block-level atomicity.
2. **Less comprehensive edge matrix:** evidence records 36 tau/coefficient rejection cases and 15 constructor plus 3 scalar target/state cases; it has no invalid-block regression.
3. **Evidence size mismatch:** PR #40's evidence table reports UTF-8 byte sizes of 2,340 / 2,501 / 3,156 / 3,255 for the four source/test files. The current branch read-back strings are ASCII and have lengths 2,327 / 2,486 / 3,154 / 3,243 respectively. Blob identities match the PR's reported IDs, but the stated byte counts do not match the current read-back content and should be corrected before relying on the size ledger.

### Evidence consistency item in PR #38

The PR #38 evidence report names `5f7b96636f62c8661a8fbdcb6d03457f8ad218e95b648adaf481a69553bddee9` as the exact source/test revision tested, while the current PR head is `36bbf08ca040acdb42c747cee63d12f2e098de474747b1ef7200e3515b1f9e60`. A later PR comment says the alpha-endpoint correction was retested and the evidence was updated, but the fetched report still names the earlier revision. Update the report to identify the current exact head and explicitly map the post-correction test run to that head. This is an evidence-record inconsistency, not proof that the reported tests failed.

The issue #29 coordination trail also records a concurrent branch-activity event with unknown actor attribution on the PR #38 work branch. The event says the observed commits were preserved and later changes were appended without force-push/reset/deletion. This warrants retaining the commit history and rechecking the final branch blobs (done for the four source/test files in this review); it is not evidence of malicious action or data loss.

## Verification boundary

- Both branches are based on the same canonical main SHA.
- Exact source/test blob IDs were fetched from both current branches.
- No Actions run was found for either exact head.
- No independent review record was found on either PR.
- PR #38's author reports Node.js v22.16.0 syntax and targeted oracle tests passed, including the block preflight test and 72 explicit rejection/state-safety cases.
- PR #40's author reports Node.js v22.16.0 syntax and targeted oracle tests passed, including 54 invalid/non-representable cases and adjacent gain-computer tests.
- This comparative review performed static inspection only; it does not claim independent runtime replication, full repository suite success, CI, DAW/iOS real-time performance, or production readiness.

## Recommended next actions

1. Keep PR #38 as the preferred candidate for independent runtime verification; first update its evidence report to name the exact current head `36bbf08...` and attach the post-alpha-endpoint test output to that revision.
2. Have an independent reviewer reproduce all four syntax checks, both targeted tests, the invalid-block state-preservation test, and the complete root `src/test-*.mjs` suite on the exact PR #38 head. Record exact commands and outputs.
3. Do not merge until the separate Oracle Harness/root-suite integration blocker is resolved and an appropriate exact-head CI gate exists.
4. Keep PR #40 unmerged and do not merge both proposals. The repository owner should decide whether to close the superseded draft after PR #38 passes independent review; this review does not close either PR.

## Preservation

No source files, tests, main, ledger, STATE, PR #38, PR #40 or other agent-owned files were changed. No PR was closed or merged. No files were deleted, moved or overwritten. The only output of this task is this independent review report on its isolated branch.
