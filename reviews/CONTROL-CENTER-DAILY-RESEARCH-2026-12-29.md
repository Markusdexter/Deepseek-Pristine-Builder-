# Daily Control Center architecture and governance research — 2026-12-29

**Task:** `CONTROL-CENTER-DAILY-RESEARCH-20261229`  
**Claim:** GitHub issue #56  
**Atomic lock:** `refs/heads/locks/CONTROL-CENTER-DAILY-RESEARCH-20261229`  
**Work branch:** `workbench/control-center-daily-research-20261229`  
**Canonical base:** `main@7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`  
**Scope:** Read-only architecture/governance research for the existing standalone Control Center proposed in PR #5. This report does not authorize or perform source changes.

## 1. Executive decision

**Continue PR #5 as the single Control Center proposal, but do not merge or stack more work onto its present head.** Its design is a useful starting point: one dependency-free HTML entry point, a live GitHub repository viewer, inert text previews, duplicate-blob visibility, a token held in memory, and explicit claim/evidence operations. It should be hardened rather than replaced by a competing dashboard.

The current proposal is materially stale against canonical main. PR #5 is 29 commits ahead and 30 behind, with a divergent merge base. PR #13's exact head has a recorded green workflow, but that run used an older target-branch SHA than the current PR #5 branch head. PR #47 is the stronger issue #18 comparator proposal but remains a draft with no exact-head Actions run and an active/stale source-ownership claim. Neither Oracle proposal is merge-ready independently.

The most important near-term decisions are:

1. Reconcile PR #5 from the current main SHA without overwriting its unique Control Center work or any historical branch.
2. Keep Oracle source/test paths read-only until stale claims #9 and issue #18's PR #47 claim are formally resolved; then prepare one combined candidate from current main, not a blind merge of either stale proposal.
3. Add structured file ownership, path-conflict detection, expiry and fencing semantics to the coordination design. The current task-ID lock is atomic for duplicate task IDs, but not for overlapping file scopes.
4. Prevent Control Center write operations from targeting `main` or any branch other than the verified branch recorded in the claim.
5. Establish release gates for CI, independent review, security, accessibility, and file-level licence/provenance before integrating or distributing the dashboard.

No source, test, workflow, ledger, or existing evidence file was changed in this run.

## 2. Source of truth and repository snapshot

### 2.1 Canonical main

**VERIFIED:** Repository metadata reports the default branch as `main`, public visibility, and repository ID `1507836510`.

- Main commit: `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840`
- Commit timestamp reported by the latest Pages run: `2026-12-28T20:18:23Z`
- Commit tree ID reported by that run: `f2c50948ebaf72d4a38c5e0c9615ee58e9c3c69b0c63768193cb1928661419cb`
- Recursive tree: 100 entries, 94 blobs, 6 trees; summed blob sizes 8,560,711 bytes.
- The recursive tree response was not truncated.
- Main remains canonical truth; all branches and historical artifacts remain preserved.

The previous daily report used main SHA `5b8449e76b14de5d1d61de3bf7b5a8febc7276279db1a47f3769b52640c85b0a`. That is no longer the current default-branch head. All older evidence must be explicitly rebound or marked historical before integration.

### 2.2 Important current-main inventory facts

| Path | Git blob SHA-256 object ID | Bytes | Observation |
|---|---|---:|---|
| `src/oracle-harness.mjs` | `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278` | 3,121 | Still contains comparator false-pass patterns; lacks `computeDC` and `hasNaNOrInf`. |
| `ledger.jsonl` | `0f5920b8fedc6850a93cd66f6b063a7643aaf11b83a042db68e2623a5da5739f` | 11 | Exact content read-back is `PLACEHOLDER`, not valid JSONL history. |
| `STATE.md` | `aa33de2da90c1e880c898ad0ae45b4138af89238f5503b693dfaed2f3f9d5431` | 1,072 | Says step 32 / Bark Scale green and “Hash lock: pending ledger update”. |
| `Top_featured_skills_SKILL.md_collection.md` | `eebee1432262f423e838425fb7cf44c4961b894a74d48083d8edecf73394407e` | 1,570,029 | Third-party skill collection; upstream licence/provenance remains a distribution blocker. |
| `REA-SEM-BLY_v45.fmx` | `8badb775611b1793b8fd84234a5227ca2c97e7956bfc1121bd706a4bde7520b4` | 536,300 | Opaque plugin/project export; embedded payload provenance remains unresolved. |
| `iOS Game Kernel.pdf` | `f2ea3203805cde241a758abe87290dcdaad8b6072af9a6cc32aa9e12d50134c2` | 4,372,969 | Source author and redistribution rights remain unresolved. |

The current main tree has no root `LICENSE`, `COPYING`, `NOTICE`, `README.md`, `docs/` directory, `.github/workflows/` directory, root package manifest, or SBOM. It does contain two nested application README files. The absence of a root licence is not a licence grant and does not prove that the owner lacks rights; it means redistribution permissions are not established by the repository snapshot.

**Integrity anomaly:** `STATE.md` embeds “Last updated: 2026-12-28T21:20:00Z”, while the current main commit timestamp reported by Actions is `20:18:23Z` on the same date. The embedded time is about 61 minutes later than the commit timestamp. Treat this as a provenance/time inconsistency until the source of the timestamp is explained.

**Integrity blocker:** `ledger.jsonl` is exactly 11 bytes and contains `PLACEHOLDER`. Do not append to, overwrite, or interpret it as a valid ledger. Preserve the existing recovery proposals and prior history; establish the intended recovery source and verify it independently before any ledger repair.

File-level last-modified timestamps were not exposed by the Git tree response. Do not invent them. The Git commit timestamp and exact tree blob sizes above are available evidence, not filesystem timestamps.

## 3. PR #5 — existing Control Center proposal

**VERIFIED current PR state:** [PR #5](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/5) is open, draft, unmerged, and reported mergeable.

- Head branch: `workbench/control-center-20261226`
- Head commit: `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`
- Original base SHA: `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`
- 29 commits, 16 changed files, 1,421 additions, zero deletions.
- Compare current main → PR #5 branch: **diverged, 29 ahead / 30 behind**, merge base `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.

The PR adds:

- `PRISTINE-BUILDER-CONTROL-CENTER.html`: blob `cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98`, 51,236 bytes in the Git tree.
- `index.html`: blob `9c1472f1ec374e80e6162dd11deb6b836ebcef2470c8bdd1f2798408ee740357`, 516 bytes, redirecting to the standalone Control Center.
- `.github/workflows/repository-quality.yml`, coordination protocol/truth/evidence files, and README.

The current main tree does not contain a root `index.html`, so PR #5's redirect is not overwriting an existing root index at this snapshot. This is a useful entry-point proposal, but the root route must be validated against GitHub Pages configuration before integration.

### 3.1 Positive design elements to preserve

- Single-file, no external script dependency, portable entry point.
- Live repository tree retrieval with truncation detection.
- Git blob hash verification.
- File previews rendered as text rather than executing imported source.
- Explicit duplicate-blob grouping with “preserve all copies” semantics.
- Application inventory that does not automatically execute HTML modules.
- GitHub token input is held in page memory; no localStorage, sessionStorage, or IndexedDB persistence was found in the inspected source.
- Claim creation uses a Git ref creation request as the arbitration point for duplicate task IDs.
- Evidence events are uniquely named and submitted as new files rather than updating an existing event.
- The UI itself says browser-local review checkboxes are not canonical approvals.

These are valuable foundations. Keep the existing visual system and navigation rather than making a parallel dashboard.

### 3.2 Control Center gaps found by static source inspection

The following are source-level observations, not browser-test findings.

**Coordination correctness**

1. The claim form stores a free-text `scope`; it does not require structured `files_exclusive`, `files_read_only`, or path patterns. A lock on `locks/TASK-ID` prevents two claims with the same task ID, but two different task IDs can still claim the same file.
2. Claim records generated by the UI include `lease_minutes` and `heartbeat_minutes`, but do not include an explicit `expires_at`, fencing token, structured path ownership, or a compare-and-swap claim version.
3. The UI lists up to 100 branches and 100 open issues but does not paginate. A larger repository can have unseen locks or claim issues.
4. Staleness is inferred from `issue.updated_at` age greater than ten minutes. This is a heartbeat-overdue signal, not the 30-minute lease expiry. The UI does not distinguish “heartbeat late”, “lease expired”, “completed”, “blocked”, and “lock orphaned” as separate states.
5. Claim creation uses the cached `mainSha` read during the last refresh. It does not re-read and compare the default branch immediately before creating the lock.
6. Release posts a comment, deletes the lock ref, and then closes the issue. Those are separate API operations, so a partial failure can leave an open issue without a lock or an orphan lock. It does not verify the current lock head against the claim's recorded lock SHA before deletion.

**Write-target safety**

7. The evidence form accepts an editable target branch. The current default is the workbench branch, but the code does not prevent a user from entering `main`. The API write is a GitHub Contents API PUT. Add a hard fail-closed guard: evidence writes must target the exact work branch attached to the active claim; `main` is never an allowed target from this UI.
8. The task claim UI asks for a work branch but does not verify that the branch exists, is owned by the claim, or is based on the recorded base commit.
9. The UI has broad repository Contents and Issues write permissions when a user supplies a fine-grained token. Memory-only handling is good, but the permission boundary is still broad enough to write repository contents and close issues. Keep token lifetime short, scope it to this repository, and require an explicit confirmation showing the exact operation, branch, and path before each write.

**Rendering and security**

10. The source uses `innerHTML` for several dynamic list renderers and an `esc()` helper for interpolation. Many visible dynamic fields are escaped, and previews use `textContent`; this is better than raw HTML insertion. However, the security invariant depends on every future dynamic field being escaped in the correct HTML/attribute/URL context. Prefer DOM construction plus `textContent` for untrusted strings, and validate URL schemes/hosts separately.
11. The meta CSP includes `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`. There are no external scripts in the inspected file, which reduces supply-chain exposure, but `unsafe-inline` weakens the script policy. A deterministic build can emit a hash-based script CSP for the inline script; retain the self-contained HTML output.
12. The app does not execute imported HTML/JS modules. Preserve that boundary. Any future execution must use an isolated origin/sandbox, restrictive CSP, network disabled by default, explicit permissions, and a separate review gate.

**Accessibility and UX**

13. The navigation uses buttons and the layout has semantic `main`/navigation regions, but active view state is class-based and not exposed with an explicit current-state attribute. Add `aria-current`/appropriate tab semantics only if the interaction model genuinely follows tabs; otherwise keep navigation links/buttons with a clear active state.
14. Several status regions update dynamically; they should use appropriate `aria-live`/status semantics so assistive technology announces connection, claim, error, and evidence outcomes.
15. The `.field:focus` rule removes the outline and changes border color. That needs a measured contrast/focus review and a strong `:focus-visible` indicator.
16. No WCAG 2.2 AA audit, keyboard-only run, screen-reader run, zoom/reflow test, or iOS Safari test is evidenced. Responsive CSS is present, but responsive styling is not an accessibility verification.
17. The current standalone HTML depends on live GitHub API and raw.githubusercontent.com requests for repository data and previews. It is a single-file web client, not a fully offline repository package. Show “offline / cached / live” states accurately and fail clearly when network requests are unavailable.

**Inventory semantics**

18. The overview's `statFiles` is set from `tr.tree.length` (which includes tree entries/directories), while the manifest count is based on filtered blobs. The UI should use explicit labels and counts for blobs, directories, and total entries.
19. `statSize` is derived from GitHub repository `repo.size * 1024`; that is repository storage metadata, not the sum of tracked blob byte sizes. Do not label it as the total source-file size. If total tracked bytes are desired, sum `size` across non-tree entries in the recursive tree.
20. The current ledger loader expects JSONL, but main's ledger is the literal `PLACEHOLDER`. It catches the parse error, which is fail-safe, but the view should identify the exact blob, byte size, and invalid format rather than presenting a generic load failure.

### 3.3 Architecture options for the Control Center

| Option | Correctness / governance | Cost / operations | Performance | UX / portability | Maintainability | Recommendation |
|---|---|---|---|---|---|---|
| A. Existing single HTML + direct GitHub REST | Good for read-only; task-ID locks only; weak path arbitration and lease enforcement | Lowest; no service | Good for current small tree; API pagination/rate limits matter | Excellent one-file portability; network required for live data | Moderate; 51 KB monolith needs stronger tests | Keep as immediate UI, harden before writes |
| B. Modular source + deterministic single-file build | Stronger testability, separation of concerns and CSP hashing; still requires a real coordination authority | Low-to-medium; pinned build tool and lockfile | Good; build-time bundling, lazy runtime fetch | Final artifact remains one HTML file | High if module contracts/build reproducibility are maintained | Best frontend architecture |
| C. Static UI + GitHub Actions / GitHub App write broker | CI and policy can centralize privileged writes; GitHub remains audit surface | Medium; workflow/app setup and latency | Adequate for low-volume coordination | Static UI remains portable; writes require online GitHub | Good if API contracts are versioned | Best GitHub-native intermediate step |
| D. Cloudflare Worker + Durable Object coordinator | Strong serialization, durable shared state, leases and fencing can be implemented centrally | Medium; service deployment/monitoring | Strong for many concurrent agents; single object serializes one coordination atom | UI still static; backend adds availability dependency | High if object boundaries and state schema are kept small | Best lightweight coordinator if concurrency grows |
| E. PostgreSQL transactional coordinator | Strongest general relational constraints, transactions, audit queries and multi-resource locking | Highest operational burden unless already hosted | Strong; row-level locks/transactions | Requires backend; UI unchanged | High; migrations and operations are real responsibilities | Best when coordination becomes a durable multi-project service |

**Decision:** choose B for the front-end structure and keep the output as one HTML file. Use the existing GitHub atomic-ref mechanism as an interim duplicate-task-ID guard, but do not claim it provides file-level mutual exclusion. For multi-agent work that regularly overlaps, choose D or E rather than layering fragile client-side lock conventions on top of GitHub.

Suggested coordination data model:

- `TaskClaim`: immutable task ID, owner, base SHA, work branch, status, created time, expiry, heartbeat time, monotonically increasing fencing token.
- `ClaimPath`: canonical repository-relative path, access mode (`exclusive` or `read_only`), optional glob, normalized case and separator rules.
- `EvidenceEvent`: append-only event ID, task ID, actor, exact commit/blob IDs, path list, command, environment, exit code, output/artifact reference, result and limitations.
- `ReviewDecision`: reviewer identity, exact PR head SHA, disposition, timestamp, required checks and unresolved threads.

The coordinator must reject overlapping exclusive path claims, including ancestor/descendant collisions and conservatively overlapping globs. A claim must be bound to one exact base commit and one work branch. Every write must carry a valid fencing token so an expired owner cannot continue writing after another owner acquires the resource.

## 4. Multi-agent coordination and claims/locks

### 4.1 Protocol assessment

PR #5's `coordination/PROTOCOL.md` has the right governance principles: main is canonical; claims use a deterministic Git ref; contributors record exact base SHA and path ownership; heartbeats and leases are explicit; conflicts stop writes; evidence is append-only; unknown licence is restricted; and completion requires review and reproducible evidence.

**Gap:** the current atomic lock key is task ID, not resource/path. It cannot stop two distinct task IDs from editing the same file. The issue body is human-readable JSON, but the protocol does not define a schema-enforced path-conflict algorithm or fencing-token check.

### 4.2 Live claim observations

- **Issue #17 — PR13 independent review:** open claim with exclusive output `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md` and read-only Oracle source paths. Its recorded lease expired `2026-12-27T22:45:00+01:00`. The issue remains open and says active. A matching-refs query for its named lock returned an empty array. Treat it as stale/ambiguous; do not touch its exclusive review file or its read-only source paths.
- **Issue #9 — Oracle Harness contract:** open claim, status text still says active, owns `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, and an evidence path. Its last issue update is `2026-12-27T21:17:57Z`; the recorded claim is old and no current heartbeat is evidenced. Treat the source paths as occupied pending explicit reconciliation, not as free.
- **Issue #18 — finite comparator repair / PR #47:** issue comment `8137443602` claims exclusive ownership of `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, and its evidence path. Later comments say implementation complete and draft PR #47 opened; the latest claim-related comment is `2026-12-28T03:14:54Z`. The named lock-ref lookup returned empty. PR #47 remains open/draft. Treat the source ownership as unresolved and do not edit those paths.
- **Issue #26 — completed read-only investigation:** status is `completed_lock_retained`; output report is recorded and verified. Its named lock lookup returned empty. It is not an active source-write claim.
- **Issue #54 — prior daily research:** marked `completed_lock_retained`; report output verified. Its named lock lookup returned empty. It is not an active work lease.
- **Issue #55 — daily QA evidence audit:** issue is closed. Its exclusive report path was separate from this report.
- **This run — issue #56:** atomic lock and dedicated branch were created from current main before writing this report. Exact exclusive path: `reviews/CONTROL-CENTER-DAILY-RESEARCH-2026-12-29.md`.

**Important distinction:** a stale issue, missing lock ref, and an open PR are not equivalent states. The repository currently has claim/lock inconsistencies. Do not silently reclaim or “repair” them by deleting refs or closing issues. Require an owner decision or a new explicit handoff with exact path scope.

### 4.3 Recommended protocol changes

1. Require a machine-readable claim schema with exact `files_exclusive`, `files_read_only`, normalized globs, base SHA, branch SHA, expiry, heartbeat and status.
2. Reject a claim if any exclusive path overlaps another active claim. Read-only overlap is allowed only when the read is pinned to an immutable commit SHA; otherwise flag read/write conflicts.
3. Use a single coordinator transaction for multi-path claims. If GitHub refs remain the only coordinator, document that per-path multi-ref acquisition is not one atomic transaction and use sorted acquisition plus rollback; do not describe it as a fully atomic multi-resource lock.
4. Make expiry explicit. Heartbeat must extend expiry and increment/update a version; the UI must distinguish overdue heartbeat from expired lease.
5. Add monotonically increasing fencing tokens and require them on write operations. Reject stale tokens server-side.
6. Add idempotency keys for claim create, heartbeat, release and evidence append.
7. Make release a guarded state transition: active → releasing → released; verify owner, exact lock ref, expected lock head and final evidence before releasing.
8. Paginate every GitHub API collection and expose “partial inventory” if pagination fails.
9. Keep an append-only event stream for claim, heartbeat, blocked, handoff, completion, release and orphan-lock events.
10. Add a reconciliation view for claim issues whose lock refs are missing and lock refs whose issues are missing/closed.

## 5. Oracle Harness / issue #18 boundary

This section is read-only. Source/test paths remain claimed by the stale/open Oracle work claims above. No issue #18 source fix was started in this run.

### 5.1 Canonical-main observation

Current main source blob `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278` (3,121 bytes) contains:

- `assertClose`: computes `Math.abs(actual - expected)` and throws only when `diff > tol`. If `actual` is NaN, `diff` is NaN and the comparison is false; the function can return without throwing.
- `errorMetric`: compares only `Math.min(actual.length, expected.length)`; an unmatched tail is ignored. A NaN element produces a NaN error, and `NaN > maxErr` is false, so it may be ignored.
- `spectralDelta`: compares only the minimum length; empty inputs return `-Infinity`; NaN propagates to a NaN dB result and `db > maxDb` is false.
- `computePeak`: a NaN sample yields NaN from `Math.abs`; the `a > peak` condition is false, so the invalid sample can be silently ignored when another finite peak is returned.

These are static source-level deductions. The issue #18 comments also record Node.js v22.16.0 reproductions for `assertClose`, `errorMetric`, and `spectralDelta`; those are reported prior-run tests, not tests executed in this run.

### 5.2 Proposal comparison

**PR #13** — [fix: complete Oracle Harness DC diagnostics and regression coverage](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/13)

- Head: `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`.
- Adds `computeDC` and `hasNaNOrInf`, dedicated tests, and source syntax correction.
- Exact head Actions run #52172793111 is recorded PASS.
- Run metadata shows base branch SHA `64df807585a7b588b32e09731ea800d2a6f5f2f5f86f2c880d442b8883df7c5a`, while the current PR #5 target branch ref is `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`. The successful run therefore does not prove the current PR #13 + current PR #5 merge combination.
- PR #13 review records are COMMENTED, not APPROVED. The recorded comments are not a substitute for a fresh independent approval on the exact current merge candidate.
- It does not fix issue #18 comparator false-passes.

**PR #47** — [fix(oracle): reject invalid numerical comparisons](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/47)

- Current branch head: `fa782c8bd2bdcfab5769b3f48453fd70518233b1dae64c3bb5cc374499a0e2c4`.
- Three changed paths: `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs`, and its evidence report.
- Compare current main → PR #47 branch: diverged, 6 ahead / 16 behind, merge base `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- No exact-head Actions run was returned for the current PR #47 head.
- The PR description reports Node.js v22.16.0 focused local verification with 47 explicit rejection cases and a corrected demo red-path. This is reported local evidence, not a current CI result.
- PR #47 does not supply `computeDC` or `hasNaNOrInf`, which are still needed by existing test imports documented in PR #13.

**Recommendation:** neither proposal should merge independently. After the source claims are reconciled, create one candidate from current main that includes PR #47's finite-comparison contract and tests plus PR #13's two diagnostic exports and tests. Preserve both original branches and PRs. Do not cherry-pick blindly; manually reconcile the source and tests, include a `computePeak` NaN regression, and run every `src/test-*.mjs` file on the exact combined head.

### 5.3 Required oracle acceptance

- Scalar comparisons reject non-finite actual/expected values by default and reject non-finite or negative tolerance.
- Array comparisons require valid numeric arrays/typed arrays, non-empty equal lengths, and finite samples unless an explicitly named IEEE-754 test mode is requested.
- Empty reference handling is explicit; `runOracle` must not silently skip an empty but supplied reference.
- Tests cover NaN, ±Infinity, invalid tolerance/threshold, unequal lengths in both directions, empty arrays/typed arrays, DataView/non-buffer values, finite boundary values, subtraction overflow, and `computePeak` with NaN.
- `computeDC`'s documented IEEE-754 propagation remains separate from finite-comparator policy.
- Run syntax checks and every root DSP test on the exact candidate commit; capture exact runtime, OS, command, exit code, and output.
- Run exact-head GitHub Actions after rebasing/reconciling onto current main. No CI pass may be inherited from an older base.

## 6. CI, deployment, and repository protections

### 6.1 Current evidence

- PR #5 quality workflow run #52172704681 tested exact PR #5 head `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1` and **failed** in “Root DSP oracle tests”. The earlier syntax and Control Center inline-JS steps passed; AetherMix tests were skipped because the workflow found no matching test files.
- PR #13 run #52172793111 tested head `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0` and **passed** its workflow, including five root DSP test files. The run's base SHA is stale relative to current PR #5 head as described above.
- Latest main Pages run #52377483088, created `2026-12-28T20:18:30Z`, **failed**. Job #162009182132 log gives the exact error: `No such file or directory @ dir_chdir0 - /github/workspace/docs`. The workflow source path is `docs/`; current main has no `docs/` directory. This is a deployment configuration/source-path mismatch, not evidence that the standalone Control Center code failed.
- Main currently has no tracked `.github/workflows/` directory. The repository-quality workflow exists on PR #5's workbench branch, not on canonical main.
- Active repository ruleset ID `30527406`, name “Dont delete”, has only `deletion` and `non_fast_forward` rules, no bypass actors. It does not show required PR reviews or status checks. The branch-protection endpoint did not return readable settings in this audit; do not infer additional protection from an empty response.

### 6.2 Recommended release gates

Adopt a main-targeted ruleset after confirming exact check names and reviewer policy:

- Require at least one independent approving review; require latest-push approval if appropriate.
- Require conversation resolution.
- Require named, unique CI checks from the expected GitHub Actions source.
- Require strict up-to-date branch checks or a merge queue for shared integration.
- Keep deletion and non-fast-forward restrictions.
- Disallow bypass for routine actors; document any emergency bypass process separately.
- Add security scanning and licence/provenance gates as required checks only after they are stable and consistently available.

The quality workflow should include:

1. JavaScript syntax and all `src/test-*.mjs` root DSP tests.
2. HTML validation and inline-script syntax.
3. Browser tests in Chromium and WebKit; a real iOS Safari smoke pass for mobile-critical controls.
4. Accessibility automation (axe-core or equivalent) plus keyboard-only and screen-reader spot checks.
5. Secret scanning, dependency review, pinned actions and licence/SBOM validation.
6. Deterministic artifact build and hash manifest check.
7. Deployment smoke check that matches the actual Pages source configuration.

Pin Actions to verified full-length commit SHAs or a supported dependency lockfile; audit the action source and keep permissions least-privilege. The PR #5 workflow's pinned checkout is a good starting point, but the workflow itself must be reviewed and moved into main only through a PR.

## 7. Security, licensing and provenance

### 7.1 Control Center security

Positive: no external script source was found in the standalone file; token is memory-only; preview content uses text rendering; module execution is not automatic.

Required hardening:

- Prefer `textContent` and DOM node construction over interpolated `innerHTML` for all API/issue/branch/file data.
- Where HTML templating remains, add adversarial tests for filenames, PR titles, issue bodies, owners and branch names containing markup, quotes, event attributes and URL schemes.
- Restrict outbound links to known HTTPS hosts; use `noopener noreferrer` for every new-tab link.
- Replace `unsafe-inline` script policy with a build-generated hash-based CSP while retaining a single-file output.
- Do not persist tokens, include them in URLs, write them to logs, or include them in evidence snapshots.
- Require exact target branch/path confirmation for every write; never allow evidence or claim operations to write to main from the dashboard.
- Keep preview rendering inert. If imported modules are ever run, isolate them on a separate origin/sandbox with no access to the parent token or repository-write APIs.

### 7.2 Licensing / provenance

The current main tree re-confirms the presence and exact blob identities of the high-risk skill collection, FMX export, and PDF described in the 2026-12-27 licence/provenance inventory. The inventory was based on an older main snapshot, so its conclusions should be refreshed against current main before any release, but these exact files remain present.

No root licence, third-party notices, dependency lockfile, SPDX manifest, or SBOM was found in current main. The standalone Control Center must not imply that viewing, cataloguing, or bundling a file grants redistribution rights.

**Release policy:** preserve all originals internally. Use an explicit allowlist for any future public package. Unknown or restricted rights mean excluded pending review. Each included file needs source/author, immutable revision, licence, required notices, modifications, and permission evidence. Keep code, datasets, model weights, audio, images, fonts, compiled bundles, and copied skill text as distinct provenance classes.

## 8. Prioritized dependency-aware plan

| Priority | Work | Dependencies | Acceptance criteria |
|---|---|---|---|
| P0 | Reconcile source of truth and stale branches | Current main SHA captured | Every proposal names exact base/head; no branch deleted or force-pushed; all path collisions documented; current-main tree manifest verified. |
| P0 | Resolve Oracle source claims and create one safe candidate | Owner/handoff for claims #9 and issue #18/PR #47; PR #13 review scope respected | No overlapping active claim; exact path lock acquired; one combined candidate based on current main; all oracle tests green; exact-head CI green; independent approval. |
| P0 | Guard all Control Center writes | PR #5 branch reconciliation | Evidence/claim writes to main are rejected; writes require matching claim ID, work branch, path and fencing token; tests cover malicious/incorrect branch input. |
| P1 | Upgrade structured claims/path arbitration | P0 source-of-truth decisions | Structured path sets; overlap tests for same path, ancestor/descendant and glob; expiry/heartbeat/fencing behavior documented and tested; no silent stale-lock takeover. |
| P1 | Reconcile PR #5 to current main | P0 current-main and Oracle decisions | Clean merge base or explicitly reviewed rebase; zero unexplained deletions; all original branches preserved; full diff review and green exact-head CI. |
| P1 | Control Center browser, accessibility and security verification | PR #5 reconciled | Chromium + WebKit pass; iOS Safari smoke pass; WCAG 2.2 AA audit has no critical blockers; keyboard-only navigation and focus visible; no token persistence/leak; XSS payload tests pass. |
| P1 | Fix Pages source configuration | Confirm repository Pages settings | Build source path exists; latest Pages deployment passes; deployed entry point resolves to the same verified artifact SHA. |
| P2 | Licence/SBOM gate | Current inventory refresh | Every packaged file allowlisted with source/licence/provenance; unknown-rights assets excluded; notices complete; SBOM generated and verified. |
| P2 | Coordinator service decision | Measure actual claim contention | If path collisions or stale-lock incidents persist, prototype Durable Object and PostgreSQL options with a race test and operational cost comparison. |

### Measurable Control Center acceptance targets

- Repository inventory counts and byte totals exactly match the GitHub recursive tree; report blobs, directories and total entries separately.
- 100% of API collections paginate to completion or visibly report partial results.
- Every active claim displays owner, task ID, exact base SHA, work branch, exclusive paths, read-only paths, heartbeat time, expiry, lock SHA and status.
- Two simultaneous overlapping claims: exactly one succeeds; disjoint claims both succeed; expired-owner writes with old fencing token are rejected.
- No path can be written on main through the dashboard; no write may target a branch other than the active claim's work branch.
- No API-sourced or user-supplied string is inserted into HTML without context-safe handling; XSS regression corpus produces no script execution.
- Token is absent from local/session storage, IndexedDB, URLs, logs and exported evidence.
- Keyboard navigation covers every control; focus is visible; status updates are announced; responsive layout works at 320 CSS px and 200% zoom.
- Performance target: initial shell renders without waiting for GitHub; 100-file inventory renders within 250 ms after data receipt on a reference desktop; large trees use pagination/virtualization rather than unbounded DOM growth.
- Offline behavior is explicit: when offline, no “live” status is shown; the app reports network failure and does not treat cached data as canonical.

## 9. Risk register

| ID | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | Oracle false-pass contaminates DSP evidence | High / Critical | Keep issue #18 open; combine comparator and diagnostic contracts; require red-before-green regression tests and exact-head CI. |
| R2 | PR #5 stale base introduces integration conflicts | High / High | Reconcile from current main; compare exact paths/blobs; preserve branch history; no merge until independent review. |
| R3 | Different task IDs claim overlapping paths | High / High | Structured path ownership, overlap rejection, fencing tokens, coordinator transaction. |
| R4 | Dashboard writes evidence to main or wrong branch | Medium / Critical | Hard-coded main deny rule; bind target to active claim; exact branch/path confirmation and tests. |
| R5 | Stale or missing lock refs cause false ownership assumptions | High / High | Reconciliation state machine; no silent reclaim; owner handoff and append-only orphan-lock events. |
| R6 | DOM XSS through future dynamic repository data | Medium / High | DOM APIs/textContent, URL allowlist, adversarial input tests, hash-based CSP. |
| R7 | Broad fine-grained token is misused or leaked | Medium / Critical | Short-lived repo-only token, memory-only, no logging/storage, explicit confirmation, optional write broker. |
| R8 | Pages remains broken due docs/ source mismatch | High / Medium | Align Pages source and workflow; deploy smoke test. |
| R9 | Unknown rights enter a distributable package | High / Critical | Allowlist, provenance/SBOM, restricted-by-default policy, legal review for uncertain assets. |
| R10 | Ledger placeholder is mistaken for valid history | High / Critical | Treat as invalid; recover only from verified immutable source; preserve old records and record incident. |
| R11 | UI metrics misrepresent tree size/count | Medium / Medium | Define metrics precisely; calculate from recursive tree; unit-test counts and byte sums. |
| R12 | Mobile/screen-reader usability is assumed from responsive CSS | Medium / High | WCAG 2.2 AA, keyboard, screen-reader, zoom/reflow, iOS Safari testing. |

## 10. Ambiguity / open-issue register

| ID | Unknown or conflict | Why it matters | Discriminating next check |
|---|---|---|---|
| A1 | Why is `ledger.jsonl` 11-byte `PLACEHOLDER` on current main? | Canonical history is not currently a valid ledger. | Compare immutable parent/branch snapshots and establish a byte-for-byte recovery source. |
| A2 | Why does STATE's embedded timestamp post-date the current main commit timestamp? | Evidence chronology may be unreliable. | Inspect commit author/committer timestamps and original generation log. |
| A3 | Is issue #17's stale PR13 review claim still owned by the same reviewer? | Exclusive review file remains protected by user instruction. | Obtain explicit owner handoff; do not edit the path meanwhile. |
| A4 | Is issue #9's Oracle contract claim formally released? | Source path overlaps PR #13 and PR #47. | Confirm final status, owner, exact lock ref and handoff. |
| A5 | Is issue #18/PR #47's implementation claim formally released? | Source/test paths remain claimed and PR #47 is open. | Confirm owner handoff and exact branch/lock state before any new source work. |
| A6 | Why did PR #13's passing run use base SHA `64df...` while current PR #5 head is `4824...`? | Exact merged result has not been tested. | Recompute current PR merge ref and run CI on the current combined head. |
| A7 | Is GitHub Pages configured to build from `docs/` intentionally? | Latest Pages build fails before deployment. | Inspect Pages settings and choose a source path that exists; do not add a duplicate site blindly. |
| A8 | Does the owner intend a fully offline package or a single-file online dashboard? | These are different deliverables and security/performance constraints. | Decide whether “standalone” means one HTML file or zero-network operation. |
| A9 | Which files are original, copied, generated, or third-party-derived? | Public distribution cannot rely on repository visibility. | Refresh file-level licence/provenance inventory at current main. |
| A10 | How many simultaneous agents and how much path contention are expected? | Determines whether GitHub refs suffice or a coordinator service is justified. | Measure claims, overlaps, stale leases and failed acquisitions over a defined period. |

## 11. Next unclaimed work

**Safe now:** continue read-only Control Center architecture and PR integration planning on this report branch. The report path is uniquely claimed and does not overlap issue #17's exclusive review file or Oracle source/test paths.

**Not safe now:** editing `src/oracle-harness.mjs` or `src/test-oracle-harness.mjs`. Issue #9 and issue #18/PR #47 still have unresolved source-ownership records. Their named lock refs were not found in matching-ref lookups, but missing refs do not by themselves establish that the owners have released their work. PR #13's independent review claim #17 is stale and its review-file scope remains protected.

**Next engineering task after explicit handoff:** create one Oracle integration candidate from current main, combine PR #47 comparator hardening with PR #13 diagnostic exports, and validate the combined candidate with the full root test suite and exact-head CI. Keep PR #5 as the only Control Center proposal; integrate the candidate there only after its current-main reconciliation and review.

## 12. Public technical references

- GitHub, [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets): rulesets can layer and enforce reviews/checks on protected refs.
- GitHub, [Available rules for rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets): required checks, expected source and review requirements.
- GitHub, [Status checks](https://docs.github.com/en/pull-requests/reference/status-checks): status checks are evidence for merge readiness; skipped jobs can report success, so required jobs must fail closed when tests are absent.
- GitHub, [REST API endpoints for Git references](https://docs.github.com/en/rest/git/refs): create-ref and non-force update semantics; a ref creation can arbitrate one exact lock key, but it does not provide path-overlap semantics by itself.
- GitHub, [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use): prefer workflow dependency lockfiles or verified full-length action commit SHAs.
- Cloudflare, [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/): single-threaded, persistent coordination objects and modelling around the unit of coordination.
- Cloudflare, [Architecture guidance](https://developers.cloudflare.com/durable-objects/best-practices/architecture-guidance/): choose a coordination atom and separate control-plane work from resource traffic.
- PostgreSQL, [Explicit locking](https://www.postgresql.org/docs/18/explicit-locking.html): row-level locking and transactional coordination.
- OWASP, [DOM-based XSS Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html): use safe DOM sinks such as `textContent` for untrusted text.
- W3C, [Web Content Accessibility Guidelines 2.2](https://www.w3.org/TR/2023/REC-WCAG22-20231005/): accessibility acceptance baseline.

## 13. Verification boundary and completion

- GitHub repository metadata, current main ref, recursive tree, PR #5/#13/#47, issue #18, claim issues, relevant lock refs, workflow run metadata, job steps/logs, Control Center source, Oracle source and licence/provenance report were inspected through connected GitHub access.
- Public technical documentation was searched on 2026-12-29.
- No local checkout, browser automation, local Node runtime, full security scan, SBOM generation, or executable tests were available in this run. No such tests are claimed.
- No source/test/workflow/ledger/STATE file was edited.
- No existing branch was force-pushed, merged, deleted or overwritten.
- Main remained canonical and unchanged by this report.
- The only intended file output is this new report path on the dedicated work branch.
- The atomic claim lock is retained as coordination evidence because the connected GitHub action surface used in this run does not expose a delete-ref operation. This is a completed report claim, not an active engineering lease after the completion comment is recorded.


## 14. Append-only correction — lock-ref namespace verification (2026-12-29)

**Correction to Sections 4.2 and 11:** the first lock lookup used the incomplete matching-ref prefix `locks/<TASK-ID>`. GitHub's matching-refs endpoint requires the branch namespace prefix `heads/locks/<TASK-ID>` for these refs. The initial empty arrays therefore did **not** establish that the refs were missing. The correct lookups were completed after the report was first committed.

Correctly verified live refs:

| Claim | Exact ref | Ref target SHA | Corrected interpretation |
|---|---|---|---|
| #17 PR13 review | `refs/heads/locks/PR13-ORACLE-HARNESS-REVIEW-20261227` | `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3` | Ref exists; lease is stale/expired, but lock is still held. Preserve review-file scope; do not treat as free. |
| #9 Oracle contract | `refs/heads/locks/ORACLE-HARNESS-CONTRACT-20261226` | `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0` | Ref exists; claim is stale/open and source paths remain locked pending explicit handoff. |
| #18 / PR #47 finite comparators | `refs/heads/locks/ORACLE-HARNESS-FINITE-COMPARATORS-20261228` | `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c` | Ref exists; source/test paths remain locked. No source edit or takeover is authorized. |
| #26 completed investigation | `refs/heads/locks/ORACLE-HARNESS-ASSERT-CLOSE-INVESTIGATION-20261227` | `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3` | Ref exists and is retained as historical coordination evidence; claim is marked completed. |
| #54 prior daily research | `refs/heads/locks/CONTROL-CENTER-DAILY-RESEARCH-20261228` | `5b8449e76b14de5d1d61de3bf7b5a8febc7276279db1a47f3769b52640c85b0a` | Ref exists and is retained as historical coordination evidence; claim is marked completed. |
| #55 daily QA audit | `refs/heads/locks/DAILY-QA-EVIDENCE-AUDIT-20261228` | `e13327a4c5c5612901608ea251d4454d67323a592b0a8de6e101eeb35eef9fc2` | Ref exists; issue #55 is closed and the claim is completed/stale historical state. |
| #56 this report | `refs/heads/locks/CONTROL-CENTER-DAILY-RESEARCH-20261229` | `7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840` | Ref exists and points to the exact base SHA used for this report. |

This correction supersedes only the earlier statements that these lock refs were absent. The lease/status distinctions, exact claim scopes, and no-takeover decisions remain unchanged. In particular, issue #17's expired lease does not authorize edits to its exclusive review file while its lock ref remains present; issue #9 and issue #18/PR #47 still block Oracle source/test writes.

**Protocol implication:** lock inspection must query the full ref namespace (`refs/heads/locks/` or the matching-refs prefix `heads/locks/`). A query against `locks/` alone is not a valid existence test. The Control Center's reconciliation logic should use the exact ref namespace and show “lock exists / claim stale” separately from “lock missing”.
