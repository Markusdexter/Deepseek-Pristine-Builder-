# Daily QA & Evidence Audit — 2026-12-28

**Role:** Independent quality, security and evidence auditor  
**Claim:** [Issue #55](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/55)  
**Lock:** `locks/DAILY-QA-EVIDENCE-AUDIT-20261228`  
**Review branch:** `workbench/daily-qa-evidence-audit-20261228`  
**Canonical base inspected:** `main@e13327a4c5c5612901608ea251d4454d67323a592b0a8de6e101eeb35eef9fc2`  
**Repository object format:** Git SHA-256 (confirmed in Actions runner log)  
**Disposition:** READ-ONLY AUDIT; no source, test, workflow, ledger, STATE, PR, or main changes.

## 1. Executive disposition

The existing standalone Control Center in draft PR #5 remains the correct single UI proposal; its root redirect points to `PRISTINE-BUILDER-CONTROL-CENTER.html`. Do not create a competing Control Center. However, **PR #5 is not merge-ready**: its branch is 29 commits ahead and 28 behind current main, its last exact-head quality run failed, and the PR #13 / PR #47 Oracle work is not safely reconciled.

The highest-priority live blockers are:

1. **P0 — Evidence ledger is currently unusable.** At current main, `ledger.jsonl` is exactly 11 bytes containing `PLACEHOLDER`; it parses as zero JSONL records. Git history contains an earlier valid 11-record / 6,426-byte version, but later commits replaced it with placeholders. No repair was attempted.
2. **P1 — Main's numerical oracle can false-pass invalid values.** `assertClose(NaN, 0)` is accepted by the current comparison logic; `errorMetric` and `spectralDelta` have analogous NaN, empty-input and unequal-length defects. Main's existing test imports also require two missing exports.
3. **P1 — Neither Oracle proposal is independently merge-ready.** PR #13 adds `computeDC` and `hasNaNOrInf` and has a successful exact-head Actions run, but retains comparator false-passes and has no submitted PR review. PR #47 hardens comparators and adds strong regression cases, but omits those two exports and has no CI run. The two branches diverge from different bases.
4. **P1 — Control Center claim lifecycle is not safe enough yet.** Same-ID lock creation is atomic, but different IDs can claim overlapping files; heartbeat comments do not renew expiry; the UI's stale threshold conflicts with the 30-minute lease; release lacks owner checks; and the active repository ruleset blocks branch deletion, including lock refs.
5. **P1 — GitHub Pages still fails on current main.** The newest Pages run fails because the configured source is `./docs`, which is absent.
6. **P1/P2 — Item 30 de-clicking validation has non-finite-input holes.** NaN parameters pass the current range checks and can silently disable detection; non-finite sample data is not rejected. The committed tests do not cover these cases or edge-position/maximum-length clicks.

No PR was approved or merged. No branch was force-pushed or deleted. No source was edited.

## 2. Canonical repository state

- Default branch: `main`.
- Current main: `e13327a4c5c5612901608ea251d4454d67323a592b0a8de6e101eeb35eef9fc2`, commit time `2026-12-28T16:39:34Z`.
- Recursive main tree: 96 entries; `truncated=false`.
- Main branch API reports `protected=false`.
- One active repository ruleset, **“Dont delete”** (ID `30527406`), applies to branches with no ref-name exclusions. It prohibits branch deletion and non-fast-forward updates; no bypass actors are configured and the current user cannot bypass it. It does **not** require pull-request review or CI checks.
- Current branch inventory: 52 branches, including 24 `locks/*` refs. Historical branches were preserved.

Main does not currently contain `.github/workflows/repository-quality.yml`, root `index.html`, a `docs/` directory, or a root `LICENSE`. Repository metadata reports `license: null`.

## 3. Findings

### F-01 — P0: Current evidence ledger is a placeholder, not JSONL

**Verified current state**

- `main/ledger.jsonl`: 11 bytes; blob `0f5920b8fedc6850a93cd66f6b063a7643aaf11b83a042db68e2623a5da5739f`; exact content: `PLACEHOLDER`.
- Parsing the single line as JSON fails; valid record count is zero.
- Current `STATE.md` is 1,267 bytes, blob `7de7c8966d55e4d6a26a80bc890867d18a1205b07c2da1de2ade81e2b4e24bc2`. It says “Hash lock: pending ledger update” and directs contributors to read `ledger.jsonl`.

**History evidence**

- Commit `ac0a9fea1e259bd70dd28a0379f4399f80efff5a66940385ee25dff5002e0a99` held a valid 11-record ledger: 6,426 bytes, blob `774c3225ef3279142c3b2baad6f13e021666f373a1bbe30de8a8a6958b099fe9`. The 11 JSON records parsed successfully and included KB-0001 through KB-0007 plus steps 24, 26, 27 and 28.
- Commit `593ba691c994b19ec669fded81e9b9371473762025c690366404df9dc751398e` replaced that ledger with the 18-byte literal `PLACEHOLDER_LEDGER`.
- Commit `f5ad832f3d9b64b7e545d7b83e0ec7e00e84b1bbacd8fd4f5d5656b5d22527c1` then replaced it with the current 11-byte `PLACEHOLDER`.
- The current main head inherits the latter content. The latest valid ledger snapshot is recoverable from Git history, but the current main file is not a valid evidence stream.

This is a repeated corruption after the earlier incident documented in [issue #16](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/16). That issue's original 45-byte shell-expression observation at commit `e86931d...` does not describe the current 11-byte placeholder. The new replacement sequence needs to be appended to the incident record; it must not be silently treated as already covered.

**Impact / confidence:** Critical evidence-integrity failure; high confidence. Current ledger consumers cannot parse records. Step 29/30 ledger evidence is absent from the current file.

**Acceptance criteria:** Preserve all existing commits and the current placeholder as incident evidence. Prepare a separate recovery proposal from the exact valid historical blob, document missing/unknown entries explicitly (including the earlier missing KB-0008 payload), verify record count, byte size, Git blob SHA-256 and provenance, and obtain independent review before any main change. Do not rewrite history or backfill guessed hashes.

### F-02 — P1: Main numerical oracles can falsely accept invalid comparisons

**Verified source identity**

- Main `src/oracle-harness.mjs`: 3,121 bytes; blob `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`.
- The scalar helper calculates `Math.abs(actual - expected)` and throws only when `diff > tol`. For NaN, `diff` is NaN and the comparison is false, so the helper returns normally. This is a direct consequence of the inspected code; no local Node execution is claimed in this run.
- `errorMetric` compares only `Math.min(actual.length, expected.length)`; NaN errors do not raise `maxErr`, unequal tails are ignored, and empty arrays return zero.
- `spectralDelta` likewise truncates to the shorter length, returns `-Infinity` for empty input, and can return NaN without throwing.

Main's existing tests also import absent exports:
- `src/test-dc-blocker.mjs` (1,648 bytes; blob `9f011ce6e54ff5d9a80d57b37a35e0a3db9c20cdb7f13a24cd51ed866431c476`) imports `computeDC`, which is not exported by the current main harness.
- `src/test-foundations.mjs` (1,791 bytes; blob `9cbccce9e633c33b02072124025eee1e9547b33eb9dff45560fa56c0aa6b1d8b`) imports `hasNaNOrInf`, also absent from the current main harness.

**Proposal comparison**

- [PR #13](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/13), head `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`, adds both diagnostic exports and tests their IEEE-754 behavior. Exact-head Actions run [#52172793111](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/actions/runs/52172793111) succeeded. However, PR #13 retains the old `assertClose` logic and its test file does not add NaN/Infinity rejection cases for that comparator.
- [PR #47](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/47), head `fa782c8bd2bdcfab5769b3f48453fd70518233b1dae64c3bb5cc374499a0e2c4`, adds finite scalar/buffer validation, equal-length and non-empty requirements, tolerance checks, overflow handling, and focused regression tests. Its evidence reports 47 rejection cases, but that is author-reported; no exact-head Actions run or local reproduction was available here. PR #47 does not supply `computeDC` or `hasNaNOrInf`.

**Disposition:** Neither PR is independently merge-ready. The prior draft [PR #53](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/53) records a similar reconciliation proposal. Build one candidate from current main that preserves PR #47's comparator hardening and ports only the required PR #13 diagnostic exports/tests; run all root DSP tests and exact-head CI, then obtain independent review. Do not cherry-pick blindly or merge either proposal as-is.

### F-03 — P1: Control Center coordination protocol has lifecycle and overlap gaps

The existing [PR #5 Control Center](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/5) contains a single standalone HTML app (51,236 bytes; blob `cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98`). Its root `index.html` (520 bytes; blob `9c1472f1ec374e80e6162dd11deb6b836ebcef2470c8bdd1f2798408ee740357`) redirects to that app. This is the correct integration direction; do not create a second UI.

**Positive:** lock acquisition calls GitHub's create-ref endpoint first. Creation of a unique `locks/<TASK-ID>` ref is the atomic arbitration point for duplicate claims using the same task ID.

**Defects / risks found in static inspection**

1. Different task IDs can claim overlapping files. The claim form stores a free-text scope; it does not require or compare `files_exclusive` / `files_read_only` path lists. The protocol's no-overlap rule is therefore not enforced by the UI.
2. Heartbeat appends an issue comment but does not extend the claim's `expires_at`. The claim creation code records a 30-minute lease but no expiry timestamp. The UI labels a claim stale after 10 minutes (`age > 10`) rather than evaluating the 30-minute lease.
3. Release accepts an arbitrary issue number, reads its task ID, then attempts to delete the corresponding lock and close the issue. It does not verify that the token owner matches the claim owner, that the lease is expired, or that the caller owns the lock; no separate confirmation/ownership check is present.
4. If issue creation fails after the lock ref is created, rollback attempts to delete the ref but suppresses rollback errors. This can leave an orphan lock.
5. Claims are loaded from open issues only. A completed/closed claim whose lock ref remains is displayed as an “orphan lock”, even if the retained ref is intentional.
6. Branch and issue collection calls use `per_page=100` without pagination. Current inventory is below that limit, but the dashboard can silently become incomplete as the repository grows.
7. **Repository ruleset conflict:** active ruleset “Dont delete” applies to branches without ref exclusions, forbids deletion and non-fast-forward updates, and has no bypass actors. The UI's release and rollback paths issue DELETE requests against `locks/*`; those deletions conflict with the active ruleset. This explains why retained locks can accumulate and means the current release path cannot be assumed to work.

The ruleset protects deletion/non-fast-forward only. Main itself reports `protected=false`; there is no verified required-review or required-check gate on main.

**Acceptance criteria:** Add normalized path-level exclusive/read-only scopes and reject overlapping claims before work; renew expiry atomically with heartbeats; display lease state from `expires_at`; require owner/lease validation before release; distinguish closed/completed claims from true orphan locks; paginate all listings; and explicitly reconcile the “Dont delete” ruleset with lock lifecycle without weakening protection for historical/work branches.

### F-04 — P1: GitHub Pages fails on current main

Newest observed run: [Pages build #52338977051](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/actions/runs/52338977051), for main head `e13327a4c5c5612901608ea251d4454d67323a592b0a8de6e101eeb35eef9fc2`, created `2026-12-28T16:39:36Z`, conclusion **failure**.

The job configured `source: ./docs` and `destination: ./docs/_site`. The build log reports:

```
No such file or directory @ dir_chdir0 - /github/workspace/docs
```

Current main has no `docs/` directory and no root `index.html`. This reconfirms [issue #34](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/34). The PR #5 root redirect is only on its proposal branch and is not deployed from main.

**Acceptance criteria:** Choose one deployment model (curated root site or a real `docs/` site), make Pages source match tracked content, pass the build on an exact commit, and verify published links. Reuse the existing Control Center once approved; do not duplicate it.

### F-05 — P1/P2: Item 30 de-clicking accepts invalid numeric inputs and lacks boundary coverage

Main commit `e13327a4c5c5612901608ea251d4454d67323a592b0a8de6e101eeb35eef9fc2` adds:
- `src/de-clicking.mjs`: 4,287 bytes; blob `5a8d18390fc815fc513a530a68c9f3fee5e364e6c86554f8f083ab5dd716b4f6`.
- `src/test-de-clicking.mjs`: 2,426 bytes; blob `3639af4c6e06e071b72bc3a0ebe68f8c7b8de1e27cb7bbd6ba8ac891256b66bd`.

The constructor checks ordinary inequalities but not `Number.isFinite`. Consequently NaN values pass checks such as `threshold <= 0`; `threshold: NaN` makes the outlier comparison false, and `windowHalf: NaN` makes `detectHalf` NaN so the detection loop never runs. Positive Infinity is also accepted as a threshold and disables the threshold-based detector. The input buffer is not checked for finite samples; NaN in the local window makes `sigma` NaN, causing both detector branches to be false.

The detector also leaves the first and last `detectHalf` samples untouched (`detectHalf` is at least 11). The current tests cover clean identity, one isolated click, one three-sample click, interpolation, and three ordinary invalid parameters. They do not cover NaN/±Infinity parameters, non-finite input samples, clicks near either boundary, short buffers, or the claimed maximum 20-sample click length.

**Confidence:** High for the validation/control-flow deductions; no local runtime test was possible. The latest main commit and STATE report the test as green, but no main repository-quality workflow run exists to verify that claim.

**Acceptance criteria:** Reject non-finite/non-numeric parameters and non-finite input samples explicitly; test NaN/±Infinity/strings/zero/boundaries; cover 1-, 3-, and 20-sample click runs and clicks at both edges; prove unaffected samples remain bit-exact; run the suite on an exact commit with captured Node version and output.

### F-06 — P2: Control Center security, accessibility, offline and browser boundary

**Positive observations**
- Token is held in the page's JS variable and password input; no `localStorage` or `sessionStorage` use was found.
- No `eval` or `new Function` use was found.
- The inspected dynamic `innerHTML` sinks escape repository/issue-derived text; file previews use `textContent`.
- Links opened in new tabs use `rel=noopener` (and, where present, `noreferrer`).
- No third-party JavaScript dependency is bundled in this standalone HTML.

**Hardening gaps**
- CSP explicitly allows `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`. No exploitable XSS was demonstrated in this static pass, but the policy provides weak protection if a future sink is missed. Prefer a nonce/hash-based script policy and minimize inline styles.
- Only one `aria-` attribute was found; there are no `aria-live` status regions or explicit roles. Connection, sync, claim and evidence status changes may not be announced to assistive technology. Focus handling for preview/navigation was not demonstrated.
- Two responsive media queries are present, but no actual viewport/device testing was available.
- The app depends on live GitHub API and raw.githubusercontent.com requests. There is no service-worker/offline data mode. The code has no explicit rate-limit/backoff/retry handling; repeated unauthenticated refreshes can exhaust GitHub's public API quota.
- Browser behavior requiring `crypto.subtle`, `TextEncoder`, `fetch`, `Blob` and file input relative paths was not exercised across Safari/Firefox/Chromium. Secure-context availability should be documented; no compatibility matrix is supplied.

**Acceptance criteria:** Add browser-driven tests for current supported browsers and mobile widths; keyboard/focus/screen-reader checks; status live regions; CSP nonce/hash; rate-limit and offline states; and safe token clearing on explicit sign-out/page teardown.

### F-07 — P2: Licence and provenance remain unresolved on main

Repository metadata reports `license: null`; no root `LICENSE` file is present on main. The licence/provenance inventory is still a draft proposal ([PR #32](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/32)). The requested copyright attribution is also still a draft ([PR #52](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/52)); an ownership notice is not an open-source licence grant and does not resolve third-party rights.

The Control Center itself appears self-contained and uses browser-native APIs plus GitHub endpoints; this does not establish provenance/licensing for the wider repository's imported HTML, PDFs, datasets, models or bundled applications.

**Acceptance criteria:** Complete a path-level provenance inventory, distinguish original work from third-party material, record licence/permission and source URLs, exclude unknown-rights assets from redistribution, and make any licence decision explicit. Do not infer a licence from a copyright notice.

### F-08 — P2: State timestamp and verification claim are inconsistent

The latest main commit is timestamped `2026-12-28T16:39:34Z`, but its `STATE.md` content says `Last updated: 2026-12-28T17:45:00Z`, later than the commit that contains it. STATE also reports `node src/test-de-clicking.mjs → ALL PASS`; this run did not independently execute that command, and main has no repository-quality workflow. Treat the result as **REPORTED**, not independently verified.

## 4. PR, claim and lock disposition

| Item | Current observation | Audit disposition |
|---|---|---|
| PR #5 | Draft; head `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`; 29 ahead / 28 behind main; merge base `ae78065...`; exact-head run #52172704681 failed in root DSP tests | Keep draft; no merge |
| PR #13 | Open, non-draft; head `7ef7c49...`; base is old Control Center workbench commit `64df807...`; 5 ahead / 29 behind current PR #5 branch | No merge; reconcile explicitly |
| PR #47 | Draft; head `fa782c8...`; 6 ahead / 14 behind main; no check runs found | No merge; CI and export reconciliation required |
| PR #53 | Draft reconciliation report; base is older main `0bee759...` | Useful proposal, but refresh against current main |
| PR #23 / #49 | Ledger recovery and independent review proposals use old bases | Revalidate against current ledger incident and current main |
| Claim #17 | PR #13 review claim says active; lease expired `2026-12-27T22:45+01:00`; lock ref still exists | Explicitly respected; no takeover and no write to its exclusive review file |
| Issue #18 / PR #47 claim | Finite-comparator claim comment #8137443602 remains active; lock ref exists | No source/test writes; source paths are claim-owned |
| Claim #26 | `completed_lock_retained`; dedicated report exists; lock ref remains | Completed, not treated as an active lease |
| Claim #4 | Control Center claim says active but expiry was `2026-12-27T00:04+01:00`; lock ref remains | Stale; not treated as released |
| Claim #54 | Daily Control Center research claim is completed with retained lock | Existing report preserved |

PR #13 currently has zero submitted review records in the API. Its successful run is not an independent review. The current main branch has no repository-quality workflow, and the latest main push lookup returned no quality workflow runs.

## 5. Verification boundary

- **Performed:** GitHub API inspection of current main, recursive tree, current file contents/blob IDs/sizes, open PRs/issues, relevant claim bodies/comments, branch/lock refs, compare results, check runs, Actions jobs/logs, ruleset detail, and static source inspection.
- **Not performed:** local checkout, Node execution, browser execution, screen-reader testing, fuzzing, dependency scanning, licence verification of every repository asset, or performance benchmarking. No local repository/runtime was available through this run.
- **No claim of test reproduction is made.** Author-reported test results remain labelled REPORTED unless supported by exact-head Actions or independent reproduction.
- The Pages failure is directly evidenced by run #52338977051 and its job log. PR #13's passing CI is directly evidenced by run #52172793111. PR #5's failing CI is directly evidenced by run #52172704681.

## 6. Ordered next actions

1. **Ledger recovery:** open a new isolated recovery claim based on current main; preserve the 11-byte placeholder and all history; recover only the exact 11-record historical snapshot and mark missing records explicitly; independently review before proposing any update.
2. **Oracle integration:** do not touch claim #17's exclusive review file or PR #47's source/test paths. Once claim ownership is reconciled, produce one current-main candidate containing the finite-comparator fix plus the required diagnostic exports, then run all root DSP tests and exact-head CI.
3. **Control Center:** keep PR #5 as the single UI proposal. Refresh its integration plan against current main; do not assume PR #13 is a clean stack. Fix path overlap, lease renewal, owner-authorized release and the ruleset/lock lifecycle conflict before calling coordination safe.
4. **Pages:** resolve the `docs/` versus root deployment model and verify a successful exact-head build without copying the Control Center.
5. **Item 30:** add finite guards and missing edge/maximum-run tests, then capture an exact reproducible Node test run.
6. **Governance:** add required review/check gates for main while retaining deletion/non-fast-forward protection; complete the licence/provenance inventory.

## 7. Changes made by this audit

Only this report was created on the separately claimed review branch. The claim and lock were acquired through GitHub. No source, test, workflow, ledger, STATE, existing review, PR, historical branch, or main ref was changed.
