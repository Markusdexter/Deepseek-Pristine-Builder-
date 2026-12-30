# Daily Control Center Architecture & Governance Review — 2026-12-30

## Scope and evidence boundary

Read-only review of the existing standalone Control Center proposed in PR #5. This report does not propose a competing dashboard and does not change application source, tests, workflows, the ledger, STATE, PR branches, or any pre-existing review/claim path.

**Canonical snapshot:** \`main@7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840\`  
**Main commit:** 2026-12-28T20:18:23Z; message: \`Item 32: Bark Scale Frequency Warping — oracles green, STATE updated\`; unsigned.  
**Main tree inventory:** 100 entries, 94 blobs, 6 directories, 8,560,711 reported file bytes; recursive tree response was not truncated.  
**Verification boundary:** GitHub API and public documentation only. No local checkout, browser automation, screen-reader run, local Node execution, or security scanner was available. No tests were run in this task.

Evidence labels: **VERIFIED** = directly observed in GitHub API/file content; **REPORTED** = stated in an issue, PR, or prior evidence record but not independently reproduced here; **INFERRED** = conclusion from cited observations; **PROPOSED** = future work, not an implemented fact.

## Executive decision

**Keep PR #5's single-file Control Center as the one proposed product. Do not create a second dashboard or merge PR #5 as-is.** Its zero-runtime-dependency, repository-backed design is a reasonable fit for the current repository and existing workflow. The highest-value work is integration and correctness hardening, not a framework rewrite.

The immediate blockers are:
1. PR #5 has diverged from current \`main\` (29 commits ahead / 30 behind) and its latest quality run failed in the root DSP oracle step.
2. PR #13's exact-head quality run passed, but PR #13 is stacked on PR #5's workbench branch and remains unmerged; the independent review claim #17 is explicitly protected.
3. Issue #18 has overlapping Oracle Harness repair/reconciliation work and lock refs. There is no confirmed unclaimed source scope, so this run did not inspect or edit Oracle Harness source/tests.
4. The dashboard's claims view does not faithfully distinguish completed, expired, and active claims; the current main ledger is a literal 11-byte \`PLACEHOLDER\`, while the dashboard assumes JSONL.
5. The repository has no root licence file or GitHub licence metadata; per-file provenance remains unresolved.

## 1. Canonical repository and inventory

### Current main

- **VERIFIED:** Default branch is \`main\`; head is \`7493739f669d768e7cbe01fd6853351e3c99305bf1f4b6d8babbbe169673a840\`.
- **VERIFIED:** Main's recursive tree contains 94 blobs and 6 tree entries (100 total), 8,560,711 bytes by the GitHub-reported per-file sizes.
- **VERIFIED:** \`STATE.md\` blob \`aa33de2da90c1e880c898ad0ae45b4138af89238f5503b693dfaed2f3f9d5431\`, 1,072 bytes. Its header says last updated 2026-12-28T21:20:00Z and reports step 32 (Bark Scale) green, with item 33 as next. This progress statement is **REPORTED**, not re-run in this audit.
- **VERIFIED:** \`ledger.jsonl\` blob \`0f5920b8fedc6850a93cd66f6b063a7643aaf11b83a042db68e2623a5da5739f\`, 11 bytes, content exactly \`PLACEHOLDER\`. It is not a valid JSONL ledger.
- **VERIFIED:** Main's \`src/oracle-harness.mjs\` blob is \`c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278\`, 3,121 bytes.
- **VERIFIED:** Repository metadata reports \`license: null\`; no root \`LICENSE\`, \`LICENCE\`, \`COPYING\`, or \`NOTICE\` candidate was present in the retrieved main tree.
- **VERIFIED:** The active ruleset \`Dont delete\` (ID 30527406) contains only \`deletion\` and \`non_fast_forward\` rules, with no bypass actors. The main branch API reports \`protected=false\`. A direct branch-protection read returned 403 (integration permission denied), so other effective protection settings could not be independently inspected.
- **VERIFIED:** The current main commit has no combined status entries and no push-triggered workflow runs returned for that SHA. The quality workflow is present on PR #5's workbench branch, not in the current main tree.
- **VERIFIED:** GitHub Pages run 52377483088 for main at the same SHA failed in the Jekyll build step; deployment was skipped. This is a Pages build result, not a root DSP quality-gate result.

### PR #5 and PR #13

| Item | PR #5 — Control Center | PR #13 — Oracle Harness |
|---|---|---|
| State | Open, draft | Open, non-draft |
| Head | \`482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1\` | \`7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0\` |
| Base | \`main\` | \`workbench/control-center-20261226\` |
| Changed files | 16 | 8 |
| Latest observed quality run | 52172704681 — failure | 52172793111 — success |

- **VERIFIED:** Compare current main to PR #5 head: diverged, 29 commits ahead and 30 behind. PR #5's branch therefore needs an explicit merge-base/conflict review against current main before integration. Do not force-push or overwrite its historical branch.
- **VERIFIED:** Compare PR #5 head to PR #13 head: PR #13 is 5 commits ahead and 29 behind the current main comparison base. PR #13 remains a stacked proposal, not a direct main integration.
- **VERIFIED:** PR #5's latest quality job passed checkout, whitespace, JS syntax, and Control Center inline-JS syntax, then failed root DSP tests because \`src/test-dc-blocker.mjs\` could not import \`computeDC\` and \`src/test-foundations.mjs\` could not import \`hasNaNOrInf\` from the PR #5 base's Oracle Harness. The remaining root test files shown in the log passed; the job exited 1.
- **VERIFIED:** PR #13's exact-head quality run passed checkout, whitespace, repository JS syntax, Control Center inline-JS syntax, and all five root DSP tests. Its AetherMix unit-test step was skipped because the workflow condition found no matching test files. Skipped is not a pass.
- **VERIFIED:** PR #5's proposal contains the standalone \`PRISTINE-BUILDER-CONTROL-CENTER.html\` (blob \`cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98\`, 51,236 bytes), \`index.html\` redirect (520 bytes), \`coordination/PROTOCOL.md\` (6,587 bytes), \`coordination/TRUTH-REGISTER.md\` (8,489 bytes), and \`.github/workflows/repository-quality.yml\` (2,484 bytes). The proposal branch tree contains 80 blobs and 11 directories.
- **VERIFIED:** PR #5's CI workflow pins \`actions/checkout\` to a full commit SHA, declares \`contents: read\`, sets a timeout and concurrency group, and runs syntax and root DSP tests. This is a useful baseline; its presence on the proposal branch does not protect main until integrated and required by repository rules.

## 2. Coordination claims, locks, and scope boundaries

### Protected review scope

- **VERIFIED:** Issue #17 remains open and its body marks \`PR13-ORACLE-HARNESS-REVIEW-20261227\` active. Its exclusive output is \`reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md\`; its read-only source paths include \`src/oracle-harness.mjs\`, \`src/test-oracle-harness.mjs\`, \`src/test-dc-blocker.mjs\`, \`src/test-foundations.mjs\`, \`src/dc-blocker.mjs\`, and \`src/foundations.mjs\`.
- **VERIFIED:** Claim #17's recorded lease expired 2026-12-27T22:45:00+01:00 and it has no issue comments/heartbeats in the fetched issue record. Its dependency SHA is \`e7795e8e...\`, while the current PR #13 head is \`7ef7c49f...\`. The user explicitly directed this review to respect #17 as active; this audit did so and did not write its review file or modify its read-only source paths. The differing recorded dependency SHA should be reconciled by the owner/reviewer before treating the review as tied to the latest PR head.
- **VERIFIED:** The prior daily Control Center claim #56 has a completion comment and final corrections, but the issue remains open and \`locks/CONTROL-CENTER-DAILY-RESEARCH-20261229\` remains present. The Control Center's current claims renderer would treat the open issue as an overdue heartbeat; it does not interpret the completion comment as completed state. This is a stale-state presentation problem, not evidence that the earlier work is still being performed.

### Issue #18 and Oracle work

- **VERIFIED:** Issue #18 remains open. Its report and comments describe a NaN false-pass in \`assertClose\` and related edge cases in \`errorMetric\` / \`spectralDelta\`. Those defect details are **REPORTED** from the issue and its prior investigation comments; this run did not re-open the source or run a reproduction.
- **VERIFIED:** Oracle-related branches/locks and open proposals exist, including \`locks/ORACLE-HARNESS-FINITE-COMPARATORS-20261228\`, \`locks/ORACLE-HARNESS-INTEGRATED-REPAIR-20261229\`, PR #47, and PR #59. Older Oracle claim/lock records also remain open. The issue comments explicitly say to keep the source fix separate until the PR #13 review and existing Oracle ownership are reconciled.
- **Decision:** no new issue #18 source investigation or source/test edit is authorized by this run. The separate-unclaimed-scope precondition is not met. A new task must first identify and resolve the current owner/claim overlap, then create its own atomic lock for exact source/test paths.

### Claim acquisition for this report

- **VERIFIED:** Created unique lock ref \`locks/CONTROL-CENTER-DAILY-RESEARCH-20261230\` at the exact current main SHA above.
- **VERIFIED:** Created work branch \`workbench/control-center-daily-research-20261230\` from that same SHA.
- **VERIFIED:** Claim issue #60 records this report as the only exclusive output path: \`reviews/CONTROL-CENTER-DAILY-RESEARCH-2026-12-30.md\`. No pre-existing file is overwritten.
- The connected GitHub tool surface used in this run does not expose a delete-ref operation. The report claim will be marked completed in an issue comment, but its lock ref will be retained and issue #60 will remain open rather than falsely claiming full lock release. This is an administrative limitation, not an active work lease after completion.

## 3. Existing Control Center: architecture and source inspection

### What is already sound

- **VERIFIED:** The proposal is one dependency-free HTML file with one inline script and seven views: overview, files, apps, agents, truth, reviews, and security. It fetches the repository's current default-branch tree, rejects a truncated tree, lists PRs/branches/claims, previews text as inert text, treats binaries as download-only, and computes Git blob hashes with Web Crypto.
- **VERIFIED:** The inspected code does not use \`localStorage\`, \`sessionStorage\`, or IndexedDB. The GitHub token is held in an in-memory variable and an input field, not intentionally persisted. No external script source was found.
- **VERIFIED:** Dynamic repository/issue/PR values in the inspected renderers are passed through the local \`esc()\` HTML-escaping function before being interpolated into \`innerHTML\`; file preview uses \`textContent\`. This is a positive source-level observation, not a complete XSS audit.
- **VERIFIED:** The app has responsive CSS breakpoints and explicit file search labelling. The source includes a restrictive-looking CSP meta element, blocks objects, disables base URI and form actions, and restricts fetch destinations.
- **VERIFIED:** File identity uses the Git blob framing (\`blob <byte-length>\\0<content>\`) before SHA-256 comparison, matching the 64-hex object IDs observed in this repository.

### Concrete correctness gaps

1. **Claim state is under-modelled.** \`renderClaims()\` builds cards from open issues and lock refs, but does not parse the claim JSON \`status\` or \`expires_at\`, nor reconcile completion/release comments. It calculates heartbeat age from issue \`updated_at\` and marks age over 10 minutes as “Heartbeat overdue”. Claim #56 demonstrates the mismatch: completion comments exist, but the issue remains open and the lock ref remains, so the UI cannot distinguish completed work from an active lease. Show separate states: active-within-lease, heartbeat-due, expired-needs-human-review, completed-lock-retained, missing-lock, and orphan-lock. Never auto-take over based only on age.
2. **Claim base can be stale.** The claim action uses the cached \`mainSha\` populated during the last dashboard refresh. If main advances between refresh and claim creation, the atomic lock can be created against an old base. Re-fetch the main head immediately before creating the lock and bind the claim to that exact SHA. A ref-create conflict must remain a hard “occupied” result.
3. **Ledger placeholder is not handled as a first-class state.** \`loadLedger()\` fetches the raw file and immediately parses every non-empty line as JSON. Current main's file is \`PLACEHOLDER\`, not JSONL, so the code catches a parse error and shows a generic read failure. Distinguish “placeholder/uninitialised”, “valid empty ledger”, “valid records”, and “malformed data”; never repair or rewrite the legacy file automatically.
4. **CSP defence is weaker than its label suggests.** The meta policy includes \`script-src 'unsafe-inline'\` and \`style-src 'unsafe-inline'\`. Since there is one static inline script, a hash-based script source is a practical future hardening option if the generated hash is updated with every script change. Do not claim CSP prevents injected inline script while \`unsafe-inline\` remains.
5. **Accessibility is not evidenced.** Static inspection found one explicit \`aria-*\` attribute (the file search label) and no explicit role attributes. Navigation is button-driven but has no observed \`aria-current\`/announced active-view state. Browser, keyboard, screen-reader, zoom/reflow, and contrast checks were not run. This is a verification gap, not a proven WCAG failure.
6. **Inventory pagination is absent.** The code requests up to 100 branches, PRs and issues in one page. This is enough for the observed current scale, but completeness is not guaranteed after growth. Expose pagination or an explicit incomplete indicator before presenting the list as exhaustive.
7. **No runtime test harness for dashboard behavior was observed.** The current workflow checks inline-script syntax, not API error paths, stale claims, ledger parse states, escaping regressions, file-hash edge cases, or keyboard interaction.

## 4. Architecture and workflow options

| Option | Correctness / coordination | Maintainability | Cost / complexity | Decision |
|---|---|---|---|---|
| Keep one standalone HTML file; strengthen its tested pure functions and state handling | High if atomic Git refs remain the arbitration point and state is derived from GitHub | Moderate; one source artifact | Lowest; no runtime/build dependencies | **Preferred now** |
| Split UI into modules and bundle back to one standalone HTML | Better unit-test boundaries and CSP options | Higher source clarity, but generated artifact needs traceable build | Adds tooling, build provenance and release steps | Defer until current file becomes a demonstrated maintenance bottleneck |
| Add a backend/database for claims and dashboard state | Can provide server-enforced leases and richer transactions | More operational components and another state source | Highest; hosting, auth, availability and maintenance | Not justified by current evidence; Git refs/issues already provide shared coordination |
| Use browser storage as the coordination database | Not a distributed lock; per-browser state diverges | Simple locally, incorrect for multi-agent authority | Low apparent cost, high correctness risk | Reject for canonical claims/evidence |

**Recommended architecture:** preserve the existing standalone HTML delivery and current GitHub-native source of truth. Keep the Git ref as the atomic lock, the issue as the human-readable claim/heartbeat record, and unique committed files as append-only evidence. Treat dashboard state as a projection of GitHub data, never as the authority. Use a single writer per claimed path; reviewers remain read-only on the relevant source paths.

The single-file design is adequate for the present size. The best immediate improvements are a small, dependency-free test harness for state/rendering logic and a clearer claim/ledger state model. A framework or server rewrite would add complexity without evidence that it solves a current blocker.

## 5. Security, licence, and provenance

- **VERIFIED:** No repository-level licence metadata or root licence file was found on current main. The existing Control Center branch adds no runtime package dependency; its workflow pins checkout by full SHA and requests read-only contents permission.
- **UNKNOWN:** Rights and provenance of the full repository inventory, including legacy HTML, binaries, PDFs, imported documents, datasets, audio and image assets, were not established by this review. A duplicate Git blob is evidence of byte identity only, not authorship, permission, licence, or semantic redundancy.
- **PROPOSED:** Keep a minimal, per-file provenance register only for material intended to be redistributed or incorporated into a release. Record source/author where known, exact licence/version, attribution, modification, and permission evidence. Unknown rights should block redistribution of that item; do not infer a licence from file extension, filename, project label, or a nearby document.
- **VERIFIED:** The source has 11 \`innerHTML\` occurrences. The inspected dynamic renderers escape their interpolated values, but every sink should remain covered by tests. Prefer \`textContent\`/DOM node creation for plain text and context-appropriate escaping for intentional markup.
- **PROPOSED:** Keep credentials ephemeral; clear the token field and in-memory variable on explicit disconnect/page hide; do not put tokens in URLs, logs, exports, or evidence. Consider a hash-based CSP for the inline script. Use least-privilege GitHub permissions for the actions actually required.
- **PROPOSED:** Validate keyboard focus visibility, semantic names/roles/states, current navigation state, status announcements, responsive reflow and contrast against WCAG 2.2 AA before calling accessibility complete.

## 6. Prioritised plan and acceptance criteria

### P0 — Preserve truth and avoid unsafe integration

1. **Reconcile PR #5 with current main.** Inspect the merge base and all conflicting paths; preserve the historical PR branch and all existing files. Do not force-push. If a merge commit or new integration branch is needed, retain PR #5 as the single source proposal rather than building a duplicate.
   - Acceptance: exact base/head/merge-base SHAs recorded; all conflicts explicitly resolved; no unreviewed path overwritten; diff reviewed; current-main ancestry visible; no direct main write.
2. **Complete independent PR #13 review on the exact current head.** Respect issue #17's exclusive review path and read-only source scope. Reconcile its recorded dependency SHA \`e7795e8...\` with current head \`7ef7c49...\`.
   - Acceptance: review names exact PR head and source/test blob SHAs; covers API semantics and regressions; independent review is submitted; exact-head CI remains green; skipped tests are labelled skipped.
3. **Keep issue #18 source work blocked until ownership is clear.** Existing Oracle locks/PRs #47 and #59 overlap the source/test area.
   - Acceptance: one explicit source owner, one exact scope, one atomic lock at current main, one isolated branch; red tests first; all root DSP oracles green; no edits to PR #13 review-owned paths without review completion.

### P1 — Correct the Control Center's projections

4. **Make claims state truthful.**
   - Acceptance: UI parses explicit claim status and lease expiry; heartbeat updates are structured and timestamped; completion/release is visible even if a historical lock ref is retained; expired claims require human review; no automatic takeover; a conflict on lock creation is surfaced as occupied.
5. **Make claim base current at acquisition.**
   - Acceptance: fetch current main SHA immediately before lock creation; store that SHA in claim; if main changes during acquisition, abort and retry only after re-reading.
6. **Handle ledger states without mutation.**
   - Acceptance: the current \`PLACEHOLDER\` displays as “not initialised / placeholder”; valid JSONL parses with line-level diagnostics; malformed content is shown as malformed; dashboard never repairs, rewrites, or normalises the file.

### P2 — Test security and accessibility

7. **Add dependency-free dashboard regression checks.**
   - Acceptance: test HTML escaping for filenames, PR titles, issue owners/scopes and malformed input; test claim state transitions and lease boundaries; test valid/placeholder/malformed ledger states; test Git blob hash match and mismatch; verify no storage API use or token leakage.
8. **Run real browser accessibility checks.**
   - Acceptance: keyboard-only navigation, visible focus, announced active view/status, usable labels/names, 200–400% zoom/reflow, contrast and screen-reader smoke tests on desktop and iOS Safari; record exact browser/OS versions and results.
9. **Harden CSP without breaking standalone delivery.**
   - Acceptance: remove \`unsafe-inline\` from \`script-src\` using an exact script hash (or equivalent tested mechanism); document remaining inline-style policy; confirm API/raw fetches still work and source preview stays inert.

### P3 — Governance and provenance

10. **Protect main after the workflow is integrated and stable.**
    - Acceptance: ruleset requires PRs, independent approval, the exact unique quality-check name, resolved conversations, and prohibits deletion/non-fast-forward; verify effective settings through an authorized admin read.
11. **Complete scoped rights review only for intended release material.**
    - Acceptance: each included artifact has traceable origin and rights evidence; unknown items remain excluded; no blanket licence claim is inferred.

## 7. Risk register

| Priority | Risk | Evidence / confidence | Mitigation |
|---|---|---|---|
| P0 | Oracle numerical false-pass may undermine test evidence | Issue #18 report/comments; **reported**, not re-run here | Resolve existing Oracle ownership; red regression tests and independent exact-head CI |
| P1 | PR #5 integration against current main may conflict or omit later main work | Compare: 29 ahead / 30 behind; **verified** | Explicit merge-base and conflict review; preserve all branches |
| P1 | Main has no visible required quality check or independent-review rule | Main unprotected; only deletion/non-fast-forward ruleset visible; **verified within API access** | Add reviewed rules after workflow integration; verify with admin access |
| P1 | Stale/completed claims may be shown as active or overdue | Issue #56 completion comments + open issue/lock; renderer ignores status; **verified** | Model lifecycle explicitly; retain human takeover |
| P1 | Issue #18 repair may overlap current source owners | Oracle locks and PRs #47/#59; **verified** | Do not open a second source claim until overlap reconciled |
| P2 | Ledger panel may show a parse error for placeholder | Main ledger is 11-byte \`PLACEHOLDER\`; parser expects JSONL; **verified** | Add explicit placeholder state; no automatic write |
| P2 | Inline CSP permits inline scripts | \`script-src 'unsafe-inline'\`; **verified** | Hash the single inline script; re-test |
| P2 | Accessibility and browser compatibility unknown | No browser/AT execution; **verified limitation** | WCAG 2.2 AA browser test plan |
| P2 | Rights/provenance unknown | No root licence metadata/file; full per-file audit not performed; **verified / unknown** | Item-level review only for release candidates |
| P3 | Branch/issue lists may truncate after 100 items | One-page API requests; **verified** | Paginate or show incomplete status |

## 8. Ambiguity register

| Question | Current evidence | Needed discriminator / owner |
|---|---|---|
| Should PR #5 be updated in place or integrated via a new branch from current main? | 29 ahead / 30 behind; 16 changed files | Owner decides after exact merge-base and conflict inventory |
| Is issue #17 still actively being worked despite its expired lease and no heartbeat? | Body says active; lease expired; user directs us to respect it | Claim owner confirms current state; no takeover by this report |
| Which Oracle repair candidate owns issue #18 now? | Existing locks and PRs #47/#59; older claims remain open | Reconcile issue/lock/PR owners before any new source work |
| What is the intended canonical ledger format and recovery boundary? | Main file is literal \`PLACEHOLDER\`; STATE says ledger hash lock pending | Owner-approved format and explicit genesis/legacy boundary; no reconstruction by guess |
| Which repository items are intended for redistribution? | No root licence; item provenance incomplete | Explicit release allowlist and per-item rights evidence |
| What browser/device support is required for the standalone page? | Responsive CSS; no browser test evidence | Owner-approved desktop/iOS matrix |

## 9. Next unclaimed work

**Best next work after this read-only report:** a narrow Control Center correctness task limited to a new, uniquely named report/test-plan path (not source changes) or, once separately claimed, a small PR #5 integration-preflight that inventories merge-base conflicts and verifies the exact current main tree. Do not claim PR #13's review file, Oracle source/tests, the existing ledger, STATE, or existing coordination documents. The immediate issue #18 source repair is not unclaimed and should remain blocked pending ownership reconciliation.

## Public references consulted

- GitHub, [Managing and standardizing pull requests](https://docs.github.com/en/pull-requests/reference/managing-and-standardizing-pull-requests) — templates, CODEOWNERS, protected branches, rulesets and automated checks.
- GitHub, [About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) — review, status-check, conversation-resolution and force-push/deletion controls.
- GitHub, [REST API endpoints for Git references](https://docs.github.com/en/rest/git/refs) — create-ref semantics and HTTP 409 conflict.
- GitHub, [Pull request reviews](https://docs.github.com/en/pull-requests/reference/pull-request-reviews) — approval/request-changes/comment review states.
- OWASP, [HTML5 Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html) — untrusted browser storage and safe message handling.
- OWASP, [Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) — do not store credentials/session tokens in localStorage or sessionStorage.
- W3C, [WCAG 2.2 Recommendation](https://www.w3.org/TR/2023/REC-WCAG22-20231005/) — focus visibility/obscuration and accessibility success criteria.

## Final status

**Read-only research complete.** No source, test, workflow, ledger, STATE, PR, or existing evidence files were changed. No local tests, browser tests, or security scans are claimed. This report is an evidence-led proposal, not approval to merge PR #5/#13 or to modify issue #18's source scope.
