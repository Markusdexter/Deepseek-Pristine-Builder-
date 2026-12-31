# Daily Control Center Research & Governance — 2026-12-31

## Scope and evidence boundary

Task: `CONTROL-CENTER-DAILY-RESEARCH-20261231`  
Claim: GitHub issue #62  
Lock ref: `locks/CONTROL-CENTER-DAILY-RESEARCH-20261231`  
Work branch: `workbench/control-center-daily-research-20261231`  
Exclusive output: this file only.  
Canonical baseline: `main@7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`.

This is a read-only research report. The only repository write is the creation of this uniquely named report on the dedicated work branch. No source, test, workflow, ledger, STATE, PR, or main-branch file was changed. No local checkout, browser automation, executable test run, or external agent launch was available; the report therefore distinguishes GitHub-observed evidence from recommendations and unverified behavior.

## 1. Canonical repository snapshot

**VERIFIED from GitHub API at this run:**

- Default branch: `main`; head commit: `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`.
- Recursive tree SHA: `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840` was the tree response's reported root SHA; `truncated=false`.
- Tree inventory: 100 entries = 94 blobs + 6 directories; GitHub-reported blob sizes sum to 8,560,711 bytes; 13 tracked HTML files.
- Main has no `.github/workflows/` entries and no root `LICENSE`, `LICENCE`, `COPYING`, or `NOTICE` file in this tree.
- `ledger.jsonl`: 11 bytes, blob `0f5920b8fedc6850a93cd66f6b063a7643aaf11b83a042db68e2623a5da5739f`, exact content `PLACEHOLDER`. It is not a three-record JSONL ledger in this current main snapshot.
- `STATE.md`: 1,062 bytes, blob `aa33de2da90c1e880c898ad0ae45b4138af89238f5503b693dfaed2f3f9d5431`. It says last updated 2026-12-28T21:20:00Z, step 32 (Bark Scale), next item 33. Those DSP status claims are recorded in the file; they were not rerun here.
- `src/oracle-harness.mjs`: 3,117 bytes, blob `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`.

**Important reconciliation:** the PR #5 workbench's 2026-12-26 truth register and older baseline records describe an earlier main snapshot and must not be used as current inventory facts. The current main ledger is literally a placeholder. Do not restore, rewrite, infer, or backfill ledger rows from historical reports. First establish when and why the file changed and preserve the current blob as evidence.

The active repository ruleset is `Dont delete` (ID 30527406), with `deletion` and `non_fast_forward` rules and no bypass actors. It does not show required PR approvals or CI checks. The connected integration was denied access (HTTP 403) to the branch-protection endpoint, so any additional branch-protection settings are **UNKNOWN**, not proven absent.

## 2. PR #5 — existing standalone Control Center

**VERIFIED:**

- PR #5 remains open and draft, unmerged; head branch `workbench/control-center-20261226`, head `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`.
- PR base is `main`; recorded base SHA is `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`, not current main.
- Current comparison `main...workbench/control-center-20261226`: **diverged**, 29 commits ahead / 30 behind; merge base `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.
- PR #5 has 16 added paths. Existing Control Center file: `PRISTINE-BUILDER-CONTROL-CENTER.html`, 51,122 bytes, blob `cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98`.
- The standalone HTML remains the only Control Center proposal. Keep improving this artifact; do not create a second dashboard or replace it with a framework rewrite without evidence that the current single-file approach cannot meet a requirement.
- PR #5's exact-head quality run #52172704681 (job #161331321778) failed. The log shows JS syntax and Control Center inline-JS syntax passed, but two root tests failed at ESM import time because the PR #5 merge checkout lacked exports `computeDC` and `hasNaNOrInf`. Six other root test files passed. AetherMix tests were skipped. This is a real failure, not a Control Center syntax failure.
- The failed job checked out merge ref `a94917ff3dd96c208b73ec53b058d0c2f85068e19fbeed2384b81519e7dd8809`; the run's PR head was `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`.

**Integration consequence:** PR #5 is 30 commits behind current main and its quality workflow is not present on main. Do not merge it as-is. Reconcile its existing Control Center and governance work against current main with a reviewed, non-destructive integration plan. Preserve the PR branch and all historical branches. The final candidate should retain one Control Center, not duplicate it.

## 3. PR #13 and independent review boundary

**VERIFIED:**

- PR #13 remains open, non-draft, and unmerged. Head branch `workbench/oracle-harness-contract-20261226`; head SHA `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`.
- Its base is `workbench/control-center-20261226`, recorded base SHA `64df807585a7b588b32e09731ea800d2a6f5f2f5f86f2c880d442b8883df7c5a`.
- Exact-head Actions run #52172793111, job #161331612746, completed SUCCESS. It passed pinned checkout, whitespace checks, repository JS syntax, Control Center inline JS syntax, and five root DSP tests. AetherMix tests were skipped because no matching test files were present.
- The PR #13 source blob for `src/oracle-harness.mjs` is `7a6813e6291c25a26ed4417bf2860bc04314f3f4256a1f178f0d4773ba229d01`; its new test blob is `bad122aada443de2f0c69835accc90910d76b1a821448915eb00957c82aaad87`.
- PR #13 review submissions returned COMMENTED states, not an APPROVED review. The review comments record that the two added diagnostics passed and separately note issue #18.

Claim #17 is open and records an active independent review claim with exclusive write scope `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md`; its source paths are explicitly read-only. Its recorded lease timestamp is old/expired, but this run treats the claim and scope as protected per the repository owner's explicit instruction. Do not edit its review file, source paths, claim, or lock; do not take over the review or represent a COMMENTED review as approval.

## 4. Issue #18 — Oracle false-pass and ownership

**VERIFIED on current main:** the 3,117-byte Oracle Harness blob still contains the vulnerable scalar comparison:

```js
const diff = Math.abs(actual - expected);
if (diff > tol) throw new Error(...);
```

For NaN, `diff > tol` is false. Current main also has array comparators using `Math.min(actual.length, expected.length)`, which can ignore unmatched tails; `spectralDelta([], [])` returns `-Infinity`. The issue's PR #13 snapshot and prior recorded reproductions identify these related cases. This report did not execute a new reproduction.

Issue #18 remains open. Conflicting Oracle ownership/proposals remain visible:

- Claim #9 is still recorded open/active and retains `locks/ORACLE-HARNESS-CONTRACT-20261226`; its original source/test scope overlaps Oracle paths.
- Claim #17 protects the independent PR #13 review and read-only source boundary.
- Claim #26 is recorded `completed_lock_retained`; its lock remains, but it is not an active work lease.
- PR #47 remains open/draft at `fa782c8bd2bdcfab5769b3f48453fd70518233b1dae64c3bb5cc374499a0e2c4`; it is a focused finite-comparator proposal from an older main base and has no exact-head Actions pass recorded in its body.
- PR #59 remains open/draft at `45d1a00fd75131fb11bcf777aef25fdabb6945dc503c6144cf3cd46d68e8d688`, based on current main `7493739f...`. Its description combines PR #47's finite comparisons with PR #13's diagnostics. Its recorded Node checks were reconstruction-based and explicitly not exact-head execution; no Actions run is claimed.

**Decision:** do not open another Oracle source-fix task, edit Oracle source/tests, or touch existing Oracle claims. The current set of open claims, locks and candidate PRs is a real conflict. Reconcile ownership and independently review one integrated candidate first. The current main defect remains a serious correctness issue; the lack of a safe unclaimed source scope is the blocker.

## 5. Control Center implementation review

Source inspection of the existing 51,122-byte HTML found:

**Positive properties observed:**
- No external script source; the application is a standalone HTML file.
- Repository source preview is assigned through `textContent`, not executed.
- Dynamic values inserted into generated markup are passed through an `esc()` routine that escapes `& < > " '`.
- The GitHub token is held in an in-memory variable and attached only to authenticated requests; no `localStorage`, `sessionStorage`, or IndexedDB use was found.
- File inventory checks for truncated recursive trees before presenting an inventory.
- Hash verification uses SHA-256 over Git blob framing (`blob <byte-length>\0<content>`), matching the repository's SHA-256 object format.
- Atomic claim acquisition uses Git ref creation before issue creation; the protocol correctly treats ref creation as the arbitration point.

**Verified improvement opportunities from source inspection (not runtime-tested):**
1. **Claim-state accuracy:** the UI computes heartbeat age from issue `updated_at` and marks stale after 10 minutes. It does not evaluate the claim's `expires_at` or explicit `status`. An ordinary issue edit/comment can refresh `updated_at` without being a heartbeat. A completed claim with a retained lock may be presented as active or as an orphan lock. Separate states are needed: active heartbeat, heartbeat overdue but lease valid, expired/stale, completed with retained lock, released, and truly orphaned lock.
2. **CSP:** the meta policy permits `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`. For a static standalone page, hash the exact inline script and allow that hash rather than all inline scripts. Recompute the hash whenever the script changes. Preserve standalone operation and do not introduce a runtime server solely for nonce generation. Inline style can be separately evaluated; do not broaden script permission to solve styling.
3. **Accessibility:** the inspected source has one `aria-label`, no explicit `aria-current`/selected state on navigation, no skip link, and no explicit live region for asynchronous status changes. These are inspection findings, not a WCAG conformance verdict. Add semantic navigation state, keyboard-visible focus, skip navigation, status announcements, and reduced-motion behavior; verify with keyboard-only testing and an automated accessibility scan.
4. **Evidence semantics:** distinguish source metadata, a successful blob-hash check, test evidence, review approval, and merge readiness. A verified blob hash proves bytes match a Git object; it does not prove correctness, authorship, permission, or test execution.
5. **Pagination and failure state:** retain explicit incomplete/error states for tree truncation and API failures. If pagination is introduced, show the fetched range and never present a partial list as complete.

No browser or screen-reader tests were run. These are source-review findings and proposals, not claims of a reproduced exploit or measured usability defect.

## 6. Licensing, provenance and project scope

- Current main has no root licence/notice file. This does not establish that every file is unlicensed, nor does it grant any rights.
- The project is non-commercial. Do not add commercial monetisation or commercial-release assumptions. Still preserve per-file author/source, exact licence or permission, attribution, modification history and redistribution permission where a file is imported, displayed, bundled or redistributed. Unknown provenance should remain labelled unknown; do not infer ownership from a filename or matching blob.
- The earlier licence/provenance inventory is a proposal on a workbench branch, not canonical main. Re-check any claim against current file content and exact blob.
- No dependency manifest or external script import was observed in the Control Center HTML; no full repository dependency/SBOM/security scan was run. Do not claim one.

## 7. Architecture/workflow options

| Option | Correctness / governance | Productivity / cost | Decision |
|---|---|---|---|
| Keep and harden existing single-file HTML | Good fit if claim state and evidence semantics are fixed; easy to audit and distribute | Lowest runtime/dependency cost; maintainable at current scope | **Preferred** |
| Rewrite as framework SPA | Could improve component tests only if complexity warrants it; adds build/runtime/dependency surface | Higher setup and maintenance cost; weakens standalone simplicity | Not justified by current evidence |
| Separate backend service | Could centralise identity and lease policy, but creates an availability/security boundary and operational cost | Highest cost and deployment burden | Not justified now |
| GitHub refs + issues + isolated branches | Ref creation is the atomic arbitration point; issues provide durable scope/heartbeat/evidence links | Low infrastructure cost; depends on GitHub API and permissions | **Preferred coordination model** |
| Browser local storage as lock | Not shared or atomic across agents/devices | Easy locally but incorrect for coordination | Reject as a lock; local state may be display cache only |

GitHub's create-reference documentation specifies a 409 Conflict when a ref cannot be created because of conflict; use successful ref creation as the arbitration result, not a prior read. The existing protocol's deterministic lock-ref pattern is directionally correct. For branch updates, use expected-head checks and stop on mismatch; never force-push.

## 8. Prioritised dependency-aware plan

### P0 — Preserve and reconcile canonical evidence
- Keep `main@7493739f...` unchanged during research.
- Investigate the 11-byte `ledger.jsonl` placeholder against earlier snapshots and commits. Do not overwrite or reconstruct it from old reports.
- Correct the Control Center's current-truth presentation only after the discrepancy has an evidence-backed disposition.

Acceptance: exact before/after commit and blob identities, byte sizes, Git timestamps where available, and a reviewed decision explaining whether the placeholder is intentional or a regression. No historical row is rewritten.

### P1 — Reconcile PR #5 without duplicating the Control Center
- Review all 16 PR #5 paths against current main; resolve the 29-ahead/30-behind divergence using a non-destructive integration candidate.
- Preserve the existing standalone HTML and unique historical artifacts. Resolve conflicts explicitly; do not select a branch by timestamp.
- Re-run the quality workflow on the exact candidate commit after the Oracle dependency is reconciled.

Acceptance: one Control Center artifact; all existing main paths preserved; no unexplained deletions/renames; exact tree diff and hashes recorded; every required check passes on the exact candidate head.

### P2 — Complete Oracle ownership/review before source integration
- Keep claim #17's exclusive review path and read-only source paths protected.
- Reconcile PR #13, #47 and #59 into one reviewed candidate only after ownership is explicit.
- Do not use PR #13's passing CI as evidence for PR #47/#59 or current main.

Acceptance: independent review on exact candidate source/test blobs; red tests for NaN, ±Infinity, invalid tolerances, empty and mismatched buffers; valid finite boundary tests; every root `src/test-*.mjs` run on exact head; exact-head Actions pass.

### P3 — Make CI and review gates canonical
- Review the quality workflow from PR #5 before integrating it; main currently has no workflow.
- After stable unique check names are established, configure a ruleset requiring PR review, exact required checks, conversation resolution and up-to-date branch state. Preserve the existing no-deletion/non-fast-forward rules.
- Confirm settings via an authorized GitHub API or repository settings UI; current connector received 403 on branch-protection read.

Acceptance: main ruleset demonstrably enforces independent approval and exact required checks; skipped/absent checks remain distinct from pass.

### P4 — Harden Control Center behavior
- Fix claim-state classification against explicit claim status, lease expiry and heartbeat events.
- Replace broad inline-script CSP permission with a static script hash; retain the standalone HTML and safe DOM output.
- Add keyboard, focus, skip-link, live-region, responsive layout and reduced-motion checks.

Acceptance: automated and manual accessibility checks recorded; no source preview executes; token never persists; claim states match issue/lock evidence in fixtures covering active, expired, completed-retained and orphan cases; CSP allows only the intended inline script.

## 9. Risk register

| Risk | Severity | Evidence / status | Mitigation |
|---|---|---|---|
| Oracle false-pass on non-finite values | Critical | Current main source still has NaN comparison defect; ownership conflicts remain | No edits until ownership reconciled; exact red/green tests and independent review |
| PR #5 stale/diverged from main | High | 29 ahead / 30 behind; old base SHA | Non-destructive integration candidate, conflict inventory, exact CI |
| Ledger placeholder contradicts historical baseline | High | Current blob is 11-byte literal `PLACEHOLDER` | Preserve blob; trace history; no inferred restoration |
| Claim dashboard misclassifies leases | High | Source ignores claim status/expiry; uses issue update age | Explicit state model and deterministic fixtures |
| Main lacks canonical quality workflow | High | No workflow path on main; current main statuses empty | Review and integrate workflow; configure required checks |
| Inline script CSP too permissive | Medium | `unsafe-inline` in script-src | Static hash for exact script |
| Rights/provenance uncertainty | Medium | No root licence; per-file audit incomplete | Track provenance only for files used/redistributed; no assumptions |
| Accessibility not verified | Medium | Source-level gaps; no browser test | Keyboard + automated checks |

## 10. Ambiguity register

1. **Ledger state:** Is `PLACEHOLDER` an intentional reset, an interrupted write, or an accidental replacement? Unknown. Inspect commit history and exact prior blobs before any proposed repair.
2. **PR #5 integration target:** Should the existing branch be advanced with a merge from main, or should a fresh integration branch be created from main using reviewed PR #5 commits? Decide only after full path-level conflict analysis. Both options must preserve the existing PR branch.
3. **PR #13 review completion:** Claim #17 is explicitly protected by owner instruction; its timestamped lease is stale, and review submissions are COMMENTED rather than APPROVED. The authorised owner/coordinator must reconcile the claim state; this report does not take it over.
4. **Oracle candidate:** PR #47 and PR #59 propose overlapping fixes with different evidence levels. No exact-head CI for #59 is established here.
5. **Rights:** No root licence does not answer per-file ownership/permission. Do not infer either unrestricted rights or a blanket prohibition.

## 11. Next work and stop conditions

**No Oracle source/test work is safe to claim now.** Issue #18's source area is covered by unresolved Oracle claims/locks and overlapping PRs. Do not create a duplicate source task.

The next useful bounded work is a read-only, exact-history investigation of the current `ledger.jsonl` placeholder and its prior blob history, but first inspect claim #61's exact scope and heartbeat because its open daily QA claim includes ledger-integrity review. If that claim remains active or its ownership is ambiguous, do not overlap it; select a different unclaimed path.

For Control Center implementation, wait for the PR #13 independent review disposition and the current QA claim's scope to be reconciled before taking any source path. Keep this report as the only output of claim #62.

## Public technical references

- GitHub REST API — create a reference and 409 conflict behavior: https://docs.github.com/en/rest/git/refs
- GitHub — protected branches and required reviews/status checks: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches
- OWASP — CSP hashes for static inline scripts; hashes must match exact script bytes: https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html
- MDN — CSP script-src hash and nonce behavior: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src
