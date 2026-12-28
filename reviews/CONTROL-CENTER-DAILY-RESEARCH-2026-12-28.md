# Daily Control Center Research & Governance Report — 2026-12-28

**Task:** `CONTROL-CENTER-DAILY-RESEARCH-20261228`  
**Claim:** [issue #54](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/54)  
**Lock:** `locks/CONTROL-CENTER-DAILY-RESEARCH-20261228`  
**Report branch:** `workbench/control-center-daily-research-20261228`  
**Base / canonical snapshot audited:** `main@5b8449e76b14de5d1d61de3bf7b5a8febc7276279db1a47f3769b52640c85b0a`  
**Scope:** read-only research of the existing PR #5 Control Center, current governance, claims, CI, security, rights and integration dependencies. No source, test, workflow, ledger, STATE, PR or main files changed.

## 1. Executive decision

**Continue improving the existing standalone Control Center proposed in [PR #5](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/5). Do not create a second Control Center. Do not merge or rebase PR #5 in its current state.**

The current UI is a useful prototype: one HTML artifact, responsive navigation, repository inventory, inert source preview, PR/evidence views, duplicate-blob display, local-folder import, and GitHub-backed claim/evidence operations. It is not yet a reliable multi-agent coordinator or verified repository-integrity tool.

Three blockers dominate:

1. **Integration divergence:** PR #5 is 29 commits ahead and 17 behind current main; its merge base is the old `ae78065...` baseline. It is currently draft and GitHub reports `mergeable=false`. PR #13 is also based on an older PR #5 head, not current main.
2. **Control-plane correctness:** the Control Center's Git-object verifier computes SHA-256 and compares it with GitHub's 40-hex Git object IDs. Its claim workflow arbitrates duplicate task IDs, but not overlapping file paths; heartbeat and release semantics are not sufficiently transactional or fenced.
3. **Release gates:** main has no required PR review/status checks; the latest Pages build fails because its configured `docs/` source directory is absent; the main Oracle Harness still contains the numerical false-pass defect; rights/provenance remains incomplete.

Recommended architecture: retain the single-file Control Center as the user-facing delivery artifact, develop it from maintainable modular source with a deterministic build, and use a transactional coordinator service as the authoritative multi-agent lock/event system. Keep GitHub issues, refs, commits, PRs and CI as durable audit/review surfaces. Do not describe the current GitHub-only workflow as collision-proof.

## 2. Canonical repository state — verified

### Main and repository inventory

- Repository: `Markusdexter/Deepseek-Pristine-Builder-`; public; default branch `main`; repository API metadata size 9,656 KB.
- Current main: `5b8449e76b14de5d1d61de3bf7b5a8febc7276279db1a47f3769b52640c85b0a`; commit message: “Item 27 Lookahead: aligned delay + gain, oracles green. Continue loop.”
- The commit object reports signature verification `false` / unsigned. This is an attestation gap, not evidence that the source is incorrect.
- Recursive tree at this exact commit: **90 entries, 84 blobs, 6 directories**, API `truncated=false`. The tree contains 13 HTML files.
- Current main has no root `index.html`, no `docs/` directory, no `.github/workflows/` directory, and no root `LICENSE`, `COPYING`, `NOTICE`, package manifest/lockfile, or SBOM visible in this tree.
- The standalone Control Center, its root redirect, coordination protocol, truth register and repository-quality workflow exist on the PR #5 workbench branch, not on main.

### Branch protection and checks

- Branch API reports `main.protected=false`; required status-check enforcement is off and the check-context list is empty.
- The repository lists an active ruleset named **“Dont delete”** (ID `30527406`). This does not substitute for required independent PR review or CI checks.
- Combined commit status for main `5b8449e...` returned no statuses.
- Main has no repository-quality workflow at this snapshot. The workflow added by PR #5 is still only a proposal until integrated and reviewed.

### Current progress ledger / state mismatch

- `ledger.jsonl`: 752 decoded bytes; blob `47f25c7fa187fd51871f00aaa52fa635bffbdff278ec7c9fc8d6e7b628ea183b`. It parses as three JSONL rows for steps 24, 26 and 27.
- `STATE.md`: blob `401f8622cf8bc044b4c723232673ab4c843ac15cf4a72c2cf3032f496a450b5b`; reports step 27 as current and step 25 as GREEN in its evidence summary.
- **Discrepancy:** step 25 is reported in STATE but is absent from the current three-row ledger. The ledger rows have no parent hashes or before/after hash pairs, so they do not form a verified cryptographic chain. This is distinct from the earlier 45-byte corruption recorded at older main snapshots: current main now has a parseable 752-byte ledger, but historical continuity and step-25 evidence remain unresolved.
- Preserve the existing rows. Any correction should be a separately evidenced, reviewed append-only record; do not silently reconstruct missing history.

## 3. PR #5 and #13 integration audit

### PR #5 — existing Control Center proposal

- [PR #5](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/5): open, draft, unmerged; head `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`; base SHA `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.
- Current compare `main...PR5`: **29 ahead / 17 behind**, status `diverged`; merge base remains `ae78065...`. GitHub reports `mergeable=false`.
- It adds 16 files, 1,421 lines and zero deletions. The existing Control Center HTML is 51,122 decoded characters. The root `index.html` redirects to that same standalone app.
- The proposal includes a responsive shell, seven main views, dynamic tree inventory, source preview as inert text, PR/claim/evidence/security panels, local folder import, manifest export and GitHub write operations. Binary content remains download-only; this is not a complete offline repository package.
- Keep this as the one Control Center proposal. Preserve the older competing workbench branch and all historical branches; resolve differences by review, never deletion or timestamp preference.

### PR #13 — Oracle diagnostics stacked on old Control Center base

- [PR #13](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/13): open, non-draft; head `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`; targets `workbench/control-center-20261226` at old base `64df807...`.
- Compare PR #5 head to PR #13 head: PR #13 is **5 commits ahead / 29 behind**; they diverged from `ae78065...`. Do not assume it is a clean current stack.
- Exact-head Actions run [#52172793111](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/actions/runs/52172793111) succeeded. Its review record is COMMENTED, not APPROVED.
- Claim issue #17 still says `active`, and its lock ref `locks/PR13-ORACLE-HARNESS-REVIEW-20261227` exists, but its recorded lease expired at 2026-12-27 22:45 CET. Per the task boundary, continue to respect its exclusive output path `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md` and do not write to its read-only source paths or claim-owned report.
- PR #13 adds `computeDC` and `hasNaNOrInf` diagnostics, but it does not repair the numerical comparison false-pass. Its green run proves only that exact PR #13 merge-ref/test suite passed; it does not prove PR #5 or current main is green.

### Issue #18 and PR #47 — critical numerical dependency

- [Issue #18](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/18) reports that `assertClose(NaN, 0)` returns without throwing because `NaN > tol` is false. Current main's `src/oracle-harness.mjs` blob is `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278` (3,117 decoded bytes); static inspection confirms the same vulnerable comparison remains on main.
- The current main source also has related gaps: `errorMetric` and `spectralDelta` compare only `Math.min(lengths)`; empty `spectralDelta` inputs return `-Infinity`; and `runOracleHarnessDemo` calls the mutator without a reference, so the intended red-path is not actually asserted. Prior issue comments record isolated Node reproductions; this run did not execute local Node tests.
- [PR #47](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/47) is the separate draft repair from old main base `fa13507...`, head `fa782c8...`. Its claim (issue #18 comment #8137443602) owns `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs` and its evidence path. It reports 47 focused rejection cases and local Node PASS, but exact-head CI and independent review remain pending. The current main has advanced since its base.
- The existing [PR #53 reconciliation report](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/53) recommends one candidate from current main: PR #47 comparator hardening plus only PR #13's two diagnostic exports/tests, with a combined regression suite. This is the sensible dependency direction; neither PR should be merged independently without the current-base reconciliation and exact-head validation.

## 4. Control Center implementation findings

### Strengths to preserve

- One standalone HTML artifact and a small root entry point, rather than a second competing dashboard.
- Clear separation between canonical main and proposal branches.
- Inert source preview and explicit binary/download handling.
- Token is held in page memory; no localStorage, sessionStorage or IndexedDB token persistence was found in the reviewed source.
- Responsive layout, visible repository/PR/evidence views, local folder import, and preservation of duplicate-content paths.
- No imported repository HTML/JavaScript is executed by the source viewer.

### Verified defects / design gaps

1. **Git object hash algorithm mismatch — high confidence.** `verifySelected()` constructs the correct Git blob framing but calls `crypto.subtle.digest("SHA-256", ...)`, then compares the 64-hex digest with `selected.sha`. The live GitHub tree returns 40-hex Git object IDs. This comparison cannot match for the current repository. The UI can therefore report a mismatch for correct files and cannot truthfully claim Git blob verification. Use the repository's actual object format and raw bytes; for the current 40-hex GitHub object IDs, compute SHA-1 over `blob <byte-length>\0<raw bytes>`. Keep a separate SHA-256 file digest if desired, with a distinct label and field. Reject undecodable binary/text conversions rather than hashing replacement characters.
2. **No path-level claim exclusion.** Claim input is free-text `scope`; claim creation validates identity/task ID/scope/branch, then creates `locks/<TASK-ID>` and an issue. It does not store a normalized exact path list or test overlap against existing claims. Different task IDs can reserve the same file.
3. **Heartbeat is not a lease renewal record.** The heartbeat action adds a comment with timestamp and owner, but no machine-readable expiry, monotonic lease version or fencing token. The UI marks stale from issue `updated_at` age rather than parsing a validated heartbeat. A comment's recency is not proof of a valid lease.
4. **Multi-step claim/release partial failures.** Claim acquisition creates a lock ref, then an issue; if the request times out after GitHub creates the issue but before the client receives the response, compensating deletion of the ref can leave a live issue without a lock. Release comments, deletes the ref, then closes the issue; a failure between steps leaves inconsistent state. These are failure-mode risks inferred from the current code path, not a reproduced incident.
5. **No fencing.** An expired or disconnected worker can continue writing after another worker assumes the task is free. GitHub does not validate a lease token on each file write.
6. **XSS/CSP hardening.** The app uses a meta CSP with `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`; multiple dynamic `innerHTML` rendering sites remain. Several paths use an escaping helper, which is positive, but the pattern creates context-sensitive risk for repository names, issue bodies, paths, links and imported content. Prefer DOM construction plus `textContent`, URL allowlists, and a build-generated CSP hash for the embedded script/style. Do not execute Markdown or imported HTML.
7. **Offline boundary is easy to misunderstand.** The single HTML shell requires network access to GitHub API/raw endpoints for live data. Folder import is session-local inspection, not offline write authority or a complete portable repository bundle.
8. **Verification gap.** Syntax and mock checks are not browser E2E, iOS Safari, keyboard/screen-reader, accessibility, security, load/performance or offline tests. No such test evidence was found for this run.

The PR #5 coordination protocol itself correctly states that Git object IDs require Git framing and the repository's configured object format. The current SHA-256 comparison contradicts that protocol.

## 5. Multi-agent coordination options

| Option | Correctness / scope | Cost & operations | Appropriate role |
|---|---|---|---|
| GitHub refs + issues only | Atomic create-ref prevents duplicate task IDs, not overlapping file scopes or issue/ref multi-step races; no fencing | Lowest infrastructure; API limits and reconciliation burden | Interim audit mirror / low-concurrency manual process |
| One Cloudflare Durable Object per repository + SQLite | Single coordinator can serialize claims and atomically persist path reservations, lease state, events and outbox; strong consistency | Low operations; Cloudflare coupling and object-level throughput considerations | Preferred hosted v1 if owner accepts provider dependency |
| API + PostgreSQL SERIALIZABLE | Transactional overlap checks and event/lease writes; serializable conflicts require full-transaction retry | More deployment, backups, migrations and monitoring; portable | Preferred self-host / provider-neutral backend |
| Web Locks + BroadcastChannel | Coordinates same-origin tabs/workers only; not independent remote agents or different browsers/devices | Very low cost | Local UX optimization only |
| GitHub Actions concurrency | Serializes matching workflow runs, not file ownership or interactive agent work | Already available in CI | CI de-duplication only |

**Recommendation:** define a provider-neutral coordinator interface (`acquireClaim`, `heartbeat`, `releaseClaim`, `listClaims`, `appendEvent`, `subscribe`). Use one transaction boundary for normalized path overlap checks, lease creation/renewal, fencing-token increment, event append and outbox creation. Mirror committed events to GitHub issues/PRs with idempotency keys; do not claim a database and GitHub update are one distributed transaction. A single repository-scoped Durable Object with SQLite is the lower-operations hosted candidate; PostgreSQL SERIALIZABLE is the more portable candidate and must retry SQLSTATE `40001` by rerunning the whole transaction. Until this exists, label GitHub-only claims as provisional coordination, not guaranteed mutual exclusion.

For GitHub-only interim operation, require exact `files_exclusive` and `files_read_only` arrays, normalized case-sensitive repo-relative paths, explicit directory-prefix semantics, unknown-scope fail-closed, and manual reconciliation of stale claims. This improves visibility but does not make the multi-ref/issue sequence transactional.

## 6. Standalone app architecture recommendation

Keep the user-facing deliverable as one dependency-light HTML file, but stop treating a 51 KB hand-authored HTML blob as the only maintainable source:

1. Author UI, data adapters, Git-object verification, claim logic, and renderers as small, testable modules in a dedicated source directory after claim reconciliation.
2. Build one deterministic self-contained HTML artifact. Pin build dependencies and lockfile; no runtime CDN scripts. Record build input/output hashes and reproducibility.
3. Keep the root entry point minimal and link/redirect to the existing artifact. Do not publish the entire repository tree just to expose the cockpit.
4. Use a curated Pages artifact/allowlist after rights and security review. The current Pages configuration targets `./docs`, but main has no `docs/` directory. Latest run [#52230552144](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/actions/runs/52230552144), job `161517158007`, failed at Jekyll's SCSS converter with `No such file or directory ... /github/workspace/docs`. This is confirmed by the job log and current tree. The existing Pages investigation is recorded in [PR #45](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/45); do not create a second Control Center or change Pages settings from this task.
5. Keep GitHub live operations online-only and fail closed on network/auth ambiguity. A separate export can provide a read-only offline snapshot if later required; do not imply the single HTML file is an offline copy of every asset.

### Security, accessibility and performance requirements

- No persistent PAT/token storage, logs, manifests or telemetry. Prefer a GitHub App/short-lived least-privilege token broker for production; if the direct token-entry model remains, warn clearly and clear it on explicit logout/page close.
- CSP without `unsafe-inline`; no `eval`/dynamic code generation; render untrusted values as text; validate all URLs and API response schemas; restrict `postMessage` origins if introduced.
- Semantic landmarks, skip link, keyboard-complete navigation, visible focus, focus restoration for dialogs/views, live-region status, reduced-motion support, responsive zoom/reflow, and WCAG 2.2 AA automated plus manual checks.
- Paginate and cache repository/issue/PR data with ETags; lazy-load previews; bound concurrent requests; surface rate-limit and partial-data states explicitly.
- Use deterministic fixtures and hostile-input tests (HTML filenames, PR titles, issue bodies, path traversal, malformed UTF-8, unsafe URLs, API errors, stale cache). Add browser tests on desktop Chromium/Firefox and Safari/iOS before claiming compatibility.

## 7. Rights and provenance

- Current main tree contains no root `LICENSE`, `COPYING` or `NOTICE`, and no dependency manifest/SBOM. This does not prove infringement or ownership; it means redistribution permission is not established by the tree.
- Draft [PR #32](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/32) records a per-file inventory for older `main@fa13507...` (80 files). Current main has 84 blobs, so the old inventory must be refreshed against `5b8449e...` before relying on its counts or conclusions.
- The earlier inventory flags mixed-origin material, including an imported skill collection, compiled/generated HTML, a compressed VST/effect export, a Google Docs/Gemini-linked PDF and embedded third-party notices. Treat these as review candidates, not as adjudicated ownership findings.
- Copyright attribution is not a licence grant. Preserve existing third-party licence notices and source attributions. Do not add a blanket licence or distribute unknown-rights assets until provenance and permission are verified.

## 8. Prioritized, dependency-aware plan

| Priority | Work | Dependencies | Measurable acceptance |
|---|---|---|---|
| P0 | Reconcile Oracle Harness fix on current main | PR #47 + PR #13 + PR #53 review; source claim handoff | One current-main candidate contains comparator guards plus required diagnostic exports; 100% root DSP tests pass locally and exact-head CI; independent review; false-pass red tests fail before/fix-pass after |
| P0 | Reconcile stale claims/locks before UI edits | Issues #4, #17, #9, #20, #21 and retained lock refs | Every stale/active claim has owner-confirmed status, exact path list, last heartbeat, expiry and handoff; no lock is silently treated as free |
| P1 | Establish current-base PR #5 integration branch | P0 Oracle candidate; PR #5 branch conflict comparison; current main SHA | Branch starts from exact current main; preserves all 16 PR #5 additions and unique history; no unrelated deletions; diff reviewed file-by-file; no merge to main |
| P1 | Repair Control Center integrity and claim workflows | Claim #4 reconciliation; accepted coordinator choice | Git blob verifier passes known-good fixtures and rejects altered bytes; exact/path-prefix overlap tests pass; lease expiry and fencing tests pass; ambiguous acquire/release recovery is idempotent |
| P1 | Main CI and protection policy | Workflow reviewed; exact check names and reviewer policy approved | Required independent review and named CI checks enforced on main; branch protection/ruleset read-back verified |
| P1 | Rights/provenance refresh and curated deployment | PR #32 inventory refreshed; owner-approved publish allowlist | Every published file has source, owner, licence/permission and attribution evidence; no unknown-rights binary shipped; Pages build/deploy succeeds at exact SHA |
| P2 | Accessibility, browser and performance qualification | Stable integration candidate | WCAG 2.2 AA review; desktop and iOS Safari E2E; no critical console errors; agreed load-time and request-count budgets measured |
| P2 | Optional offline snapshot export | Stable manifest and rights gates | Snapshot clearly marked read-only/stale-at-SHA, integrity-checked and contains only approved files |

## 9. Risk register

- **Critical — false numerical passes:** issue #18 affects current main's trust gate. Mitigation: reconcile PR #47/#13 through PR #53's single-candidate plan; exact-head CI and independent review.
- **High — stale/overlapping claims:** issues #4/#17 and other old active-status claims have expired leases but retained refs. Mitigation: inspect, contact/confirm owner and explicitly hand off; never infer completion from age alone.
- **High — divergent Control Center branch:** PR #5 is 29 ahead/17 behind current main and not mergeable. Mitigation: new claimed integration branch from current main; preserve both histories.
- **High — non-transactional coordination:** overlapping tasks and ambiguous API failures can create split-brain claims. Mitigation: authoritative transaction service, fencing tokens, idempotency/outbox.
- **High — release/redistribution rights:** current main has no root licence/SBOM and the prior inventory is stale. Mitigation: refreshed file-level provenance and explicit publish allowlist.
- **High — Pages unavailable:** current Pages source `docs/` is absent. Mitigation: adopt curated build artifact after review; no emergency root publishing.
- **Medium — false hash mismatch:** SHA-256 vs Git's current 40-hex object ID. Mitigation: Git object format + raw-byte framing test vectors.
- **Medium — XSS/token exposure:** inline CSP and dynamic HTML sinks increase impact of any rendering bug. Mitigation: strict CSP, safe DOM APIs, short-lived least privilege credentials.
- **Medium — accessibility/performance unknown:** no E2E, iOS, accessibility or benchmark evidence. Mitigation: make these explicit release gates, not assumptions.

## 10. Ambiguity register

1. **Deployment target:** publish a curated public Control Center, a repository-root project site, or a private/local-only cockpit? Current Pages configuration is inconsistent with main.
2. **Coordinator hosting:** Cloudflare Durable Objects or PostgreSQL/self-host? The decision changes auth, operational ownership, cost and deployment.
3. **Credential model:** direct fine-grained PAT entry for a personal cockpit or a GitHub App/short-lived broker for multi-user operation?
4. **Scope grammar:** are directory-prefix claims allowed; are globs forbidden; is case sensitivity always Git path semantics? The protocol must state this unambiguously.
5. **Offline meaning:** offline UI shell only, read-only snapshot, or full offline repository mirror? These are different deliverables.
6. **Rights:** which original-authored source and binaries are approved for public redistribution, and which embedded third-party materials must remain excluded?
7. **Claim ownership:** issue #4 and #17 remain marked active after their lease expiries. Their refs still exist. Owner confirmation is required before reclaiming their broad or exclusive scopes.

## 11. Next unclaimed work and stop boundaries

**Safe next action:** after stale claim #4 is reconciled, acquire a new exact-path claim for a current-main Control Center integration/design task. First deliver a path-by-path integration map between current main, PR #5 and the older competing workbench branch. Then fix the verifier and coordination model on an isolated branch; do not edit the existing PR #5 head in place.

**Do not touch:** PR #13's exclusive review output under issue #17; Oracle Harness source/tests/evidence reserved by issue #18 / PR #47; PR #5 Control Center source and protocol while broad claim #4 remains unresolved; ledger/STATE paths reserved by the ledger recovery claim; any existing claim's output path.

No files were deleted, renamed, moved or overwritten. No source was edited, no tests were run locally, no browser was launched, no agents were started, and no PR was merged. All implementation and browser-verification work remains proposed, not completed.

## 12. Research sources

- [GitHub REST API — Git references](https://docs.github.com/en/rest/git/refs): create-ref conflict behavior and Git reference object identifiers.
- [GitHub Pages — create a Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site): static-file publishing and custom build workflow options.
- [OWASP HTML5 Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html): browser storage threat model, untrusted data and safe DOM handling.
- [OWASP Content Security Policy Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html): CSP defense-in-depth and removal of unsafe inline execution.
- [OWASP Web Frontend Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Web_Frontend_Security_Cheat_Sheet.html): avoid `eval`, use safe DOM sinks, validate untrusted client data.
- [Cloudflare Durable Objects overview](https://developers.cloudflare.com/durable-objects/): globally addressable objects with strongly consistent attached storage for coordination.
- [Cloudflare Durable Objects best practices](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/): SQLite-backed Durable Objects recommendation and initialization/concurrency guidance.
- [PostgreSQL transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html) and [serialization failure handling](https://www.postgresql.org/docs/18/mvcc-serialization-failure-handling.html): serializable transactions and full-transaction retries.
- [MDN Web Locks API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) and [BroadcastChannel](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel): browser-context coordination limits.

**Confidence:** high for GitHub metadata, commit/tree/file identities, PR ancestry, workflow results/logs and source-level patterns inspected directly; medium for architecture trade-offs (evidence-backed, but no deployment benchmark); low/unknown for untested browser UX, performance, accessibility and licensing permissions.


---

## 13. Append-only correction — Git object hash algorithm (supersedes section 4 finding 1)

**Correction recorded 2026-12-28 after checking current GitHub SHA-256 repository support.** The earlier statement that the Control Center's SHA-256 verifier necessarily mismatches 40-hex Git object IDs was incorrect. I incorrectly assumed this repository used the traditional SHA-1 object format.

The live repository's main commit and blob IDs observed in this audit are 64 hexadecimal characters (for example main `5b8449e76b14de5d1d61de3bf7b5a8febc7276279db1a47f3769b52640c85b0a` and `src/oracle-harness.mjs` blob `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`). This is consistent with GitHub's SHA-256 repository public preview announced on 2026-12-03. GitHub documents that SHA-256 object IDs are 64 hex characters and that tools must support both object formats. Therefore the Control Center's `crypto.subtle.digest("SHA-256", gitBlobFraming)` is **consistent with the observed object IDs**, not a proven algorithm defect.

The earlier report's hash-mismatch claim is withdrawn. Do not change the verifier to SHA-1 based on the previous finding.

**Remaining verification, not yet performed:** GitHub explicitly advises checking the repository's `GET /repos/{owner}/{repo}/hash-algorithm` endpoint rather than inferring the format from ID length. The endpoint could not be read through the available GitHub connector in this run. Before modifying the verifier, obtain that endpoint result and test known-good fixtures against the exact object format. Also verify that the bytes hashed are the original blob bytes: the current implementation hashes a UTF-8 re-encoding of a fetched text string. That should round-trip valid UTF-8 text, but malformed UTF-8, BOM handling or non-text content should be rejected or handled as raw bytes. This is a byte-fidelity test requirement, not evidence that the current text path is broken.

Updated disposition for the hash verifier:
- **VERIFIED:** observed repository object IDs are 64 hex; the current code uses SHA-256 and Git blob framing.
- **INFERRED (high confidence):** the repository uses SHA-256 object format.
- **UNKNOWN:** authoritative `hash_algorithm` endpoint response and byte-for-byte fixture validation.
- **PROPOSAL:** retain SHA-256 unless the endpoint says otherwise; make the algorithm explicit/configured from the authoritative endpoint; add 40-hex SHA-1 and 64-hex SHA-256 test fixtures so future repositories are handled correctly.

Sources: [GitHub Changelog, 2026-12-03 — SHA-256 Git repositories public preview](https://blog.github.com/changelog/2026-12-03-sha-256-git-repositories-are-now-in-public-preview/); [GitHub REST API — repository hash algorithm endpoint](https://docs.github.com/en/rest/repos/repos#get-the-hash-algorithm-for-a-repository); [Git hash-function transition design](https://git-scm.com/docs/hash-function-transition).


## 14. Small measurement correction — current ledger size

The main-tree API reports `ledger.jsonl` as **754 bytes**. The decoded text returned by `fetch_file` has 752 JavaScript string code units; the report's section 2 phrase “752 decoded bytes” should be read as 752 decoded characters, not the authoritative file byte size. Use the Git tree's 754-byte value for the exact repository blob size. The blob SHA and three-row content remain unchanged.
