# Pristine Builder — Control Center Governance & Architecture Audit

**Audit timestamp:** 2026-12-27 22:20 CET  
**Repository:** `Markusdexter/Deepseek-Pristine-Builder-`  
**Canonical branch:** `main`  
**Audited main commit:** `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`  
**Audit task:** `CONTROL-CENTER-GOVERNANCE-AUDIT-20261227`  
**Status:** Read-only audit; findings recorded, no source changes or merges.

## 1. Executive decision

Continue from draft PR #5; do not create a competing Control Center. Keep the Control Center as a safe, responsive project cockpit and make the complete offline package a separate deterministic build product. Keep `main` as canonical source-code truth. Use a transactional coordinator service for live multi-agent ownership; GitHub issues/refs/PRs should remain the durable review and audit mirror, not be mistaken for a path-level distributed lock.

**Release is BLOCKED** by the ledger integrity incident (#16), the still-failing PR #5 exact-head CI, unresolved oracle false-pass defects (#18), missing independent review/integration gates, and incomplete licensing/provenance.

## 2. Evidence and current state

### Canonical repository

- GitHub repository metadata confirms public repository, default branch `main`, repository metadata size 9,146 KB.
- Current `main` head observed: `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`.
- `STATE.md` at main has blob SHA `dcb69b58d43fffd4e0d07cec4fd138a402413cf96e16bcffc67418ede67f272c`; it reports step 23 (Peak+RMS combo) green and item 24 as the next step. This is a file assertion, not a fresh local DSP test.
- The current main `src/oracle-harness.mjs` blob SHA is `c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`.
- The current Control Center workbench file `PRISTINE-BUILDER-CONTROL-CENTER.html` blob SHA is `cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98`; fetched decoded content was 51,122 characters / 169 lines. The connector did not expose exact byte size or per-file modification time in this fetch, so neither is inferred here.
- The root `LICENSE` path and `coordination/PROTOCOL.md` / `TRUTH-REGISTER.md` do not exist on main at the audited paths; the latter governance files exist on the PR #5 workbench branch. No verified root licence was found in the reviewed baseline. Per-file licence review remains necessary.

### Pull request graph and CI

- PR #5 is draft/open, targets main, head branch `workbench/control-center-20261226`, head SHA `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`, base SHA `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`. It has 29 commits and 16 changed files. Comparison with current main: 29 commits ahead, 12 behind; merge base remains `ae78065...`.
- PR #5 exact-head workflow run #52172704681 failed at “Root DSP oracle tests”. Checkout, environment, whitespace, repository JS syntax and Control Center inline-JS syntax passed. AetherMix tests were skipped because the workflow condition found no matching test files.
- PR #13 is open and non-draft, targets `workbench/control-center-20261226`, head SHA `7ef7c49f180e2e820ce141c95c58bde41de0163951726dab536308888c9b06e0`, base SHA `64df807585a7b588b32e09731ea800d2a6f5f2f5f86f2c880d442b8883df7c5a`. Compared with the current PR #5 branch it is 5 commits ahead and 29 behind.
- PR #13 exact-head workflow run #52172793111 succeeded. All five root DSP test files passed; AetherMix tests were skipped. This is evidence for PR #13 head only, not for PR #5 or main.
- PR #13 has a COMMENTED review, not an APPROVED review. The review hold required exact-head CI, which is now present; however, claim #17 remains active and its dependency SHA in the claim is older than the current PR #13 head. A fresh review must explicitly bind to `7ef7c49...`.
- PR #19 is a draft review-document PR containing only `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md`; it is not itself an approval or a source fix.
- Do not use the historical successful CI from duplicate PR #11 as evidence for PR #13.

Links: PR #5 https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/5 ; PR #13 https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/13 ; PR #19 https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/19 .

### P0 ledger incident

Issue #16 records a verified corruption at main commit `e86931d...`: `ledger.jsonl` is exactly 45 bytes containing the literal `$(cat /workspace/artifacts/full_ledger.jsonl)`. Its parent commit `04ea667c912c180fea9581d4f633e37ec10fc95db59f56f3ccc0f976d469de1e` contains 5,443 bytes and seven records KB-0001 through KB-0007. The bad main blob SHA-256 is `3989ce2fe1cf521ed6a9f3219bfe70d0db9875b0315da9959852be5dcf1bdf04`; the parent blob SHA-256 is `a1e76abb30dfca3d2519dbd6329d42fc793f664dc6245b33c505177b0b45517a`.

Issue #21 now owns a separate ledger-recovery task, exclusive to `ledger.jsonl` and its recovery evidence file. Do not edit either path. Do not invent KB-0008 or backfill unknown historical hashes. The release/package pipeline must fail closed until the exact recovery candidate and chain boundary are verified.

## 3. Multi-agent coordination audit

### Current implementation facts

The PR #5 Control Center:
- Creates a Git ref `locks/<TASK-ID>` before creating a claim issue.
- Stores the claim's scope as free text, not structured file paths.
- Appends heartbeat comments but does not store a machine-readable renewed expiry in the claim body.
- Uses issue `updated_at` age to show a stale warning.
- Attempts a compensating lock deletion if issue creation fails.
- Releases by commenting, deleting the lock ref, then closing the issue.
- Keeps the GitHub token in page memory; no localStorage/sessionStorage/IndexedDB persistence was found.
- Previews source using text content rather than executing imported HTML/JS.

### Confirmed gaps (issue #12)

1. Different task IDs can claim overlapping paths because scope is free text and no overlap check exists.
2. Missing/unknown scope is not a hard acquisition blocker.
3. Lease renewal is not based on a validated heartbeat payload with owner, token and expiry.
4. Two-step ref + issue creation is not a single transaction. A timeout after GitHub creates the issue but before the client receives the response can make compensating rollback unsafe.
5. Release has partial-failure states: deleting the lock before successfully closing the issue can leave a stale open claim.
6. No fencing token prevents an expired worker from writing after another worker has taken ownership.
7. GitHub branch locks arbitrate one deterministic task ID; they do not prove exclusive file ownership across different IDs.

**Recommendation:** a claim must contain normalized exact paths and directory prefixes, dependencies, owner/agent, base SHA, branch, lease, heartbeat, fencing token and final handoff. One transactional authority must check path overlap and persist claim + event atomically. Use an outbox to mirror the authoritative claim into GitHub; do not pretend a database and GitHub API can be updated in one distributed transaction.

### Active ownership / do-not-touch boundaries at 22:20 CET

- Issue #9 / `locks/ORACLE-HARNESS-CONTRACT-20261226`: owns `src/oracle-harness.mjs`, `src/test-oracle-harness.mjs` and its evidence path.
- Issue #17 / `locks/PR13-ORACLE-HARNESS-REVIEW-20261227`: independent review of PR #13; source paths are read-only; exclusive review output is `reviews/PR13-ORACLE-HARNESS-REVIEW-2026-12-27.md`.
- Issue #20 / `locks/REFERENCE-ARCHITECTURE-20261227`: owns only `architecture/PRISTINE-BUILDER-REFERENCE-ARCHITECTURE-v1.md`. The architecture proposal already exists on `workbench/reference-architecture-20261227`, blob SHA `4ac6b49cc6f34e43cb3ab2bc2974752f03716aea18e6b9622f64d14f330ee169`. This audit did not edit it.
- Issue #21 / `locks/LEDGER-RECOVERY-20261227`: owns `ledger.jsonl` and `coordination/evidence/LEDGER-RECOVERY-2026-12-27.md`.
- Issue #4 has an expired lease; its lock/work branch are historical and must be reconciled explicitly, not assumed free.
- Issue #7 has an old heartbeat and is stale; do not infer completion or reclaim its paths without inspection.
- Issue #10 is explicitly BLOCKED_DUPLICATE and must not be resumed.

The current Control Center is useful but is not yet a collision-proof distributed coordinator.

## 4. Control Center security and product review

### Strengths

- Responsive single-file HTML shell; dynamic repository inventory; text-only source preview; Git blob verification; PR/claim/evidence views; manifest export.
- No imported source execution in the preview path.
- Token is held in memory, not persisted in browser storage.
- CSP is present and blocks objects; links opened in new tabs use `rel=noopener`.
- Escaping helper is applied to many dynamic values rendered into HTML.

### Risks / improvements

- CSP currently includes `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`. Replace with a script hash/nonce strategy and remove inline style attributes where practical; retain only the minimum required directives.
- Multiple `innerHTML` rendering sites exist. Most dynamic fields are escaped, but prefer DOM construction + `textContent` for repository/issue-derived strings to reduce context-sensitive XSS risk. Add hostile filename, issue-body, PR-title and manifest-field tests.
- Git blob verification hashes a re-encoded decoded text string. For byte-exact verification, fetch/read raw bytes and hash the Git object framing `blob <byte-length>\0<bytes>`; do not decode then re-encode before verification.
- Claim UI needs path-scope validation, expiry derived from structured heartbeat, fencing tokens, idempotent acquire/release and reconciliation for ambiguous network failures.
- Ledger view parses the live file as JSONL; it should surface the known 45-byte corruption as a first-class BLOCKED incident rather than only a generic parse error.
- Current single HTML depends on GitHub API and raw GitHub network requests. It is not a complete offline package and does not embed all source files.
- Static syntax checks and mock smoke checks are not browser E2E, iOS Safari, accessibility, security or performance verification. No such tests/benchmarks were observed for this audit.

## 5. Architecture alternatives

| Option | Correctness / coordination | Cost and operations | Recommendation |
|---|---|---|---|
| GitHub-only refs + issues | Atomic same-ID reservation; no transaction for path-overlap + claim issue + event; no fencing token by default | Lowest infrastructure; API limits and multi-step failure handling | Keep as audit/mirror, not the strict lock authority |
| Cloudflare Worker + one Durable Object per repository + SQLite + WebSockets | Single coordinator per repository; transactional strongly consistent state; live fan-out | Low operational burden; provider coupling and per-object hot-spot considerations | Leading first implementation candidate if owner accepts Cloudflare |
| API + PostgreSQL SERIALIZABLE + WebSocket/SSE | Strong transactional path-claim checks; retry serialization failures; portable schema | More deployment, backups, migrations and monitoring | Best portability/self-host option |
| Web Locks + BroadcastChannel + IndexedDB | Coordinates same-origin tabs/workers only; offline cache is local | Very low cost | UX/local optimization only, never cross-agent authority |
| GitHub Actions concurrency | Serializes matching workflow runs | Already available in CI | CI de-duplication only; not a file lock |

**Recommended design:** define a provider-neutral `Coordinator` interface: `acquireClaim`, `heartbeat`, `releaseClaim`, `listClaims`, `appendEvent`, `subscribe`. For v1, use one serialized coordinator per repository, with a relational claims/events/outbox schema, normalized path-scope overlap logic and monotonically increasing fencing tokens. Use Cloudflare Durable Objects + SQLite as the simplest hosted reference candidate; keep PostgreSQL SERIALIZABLE as an interchangeable adapter. A stale fencing token must be rejected on every coordinator-mediated write. GitHub remains the canonical source-code/history system; coordinator state is authoritative only for live leases.

Official references:
- Cloudflare Durable Objects: https://developers.cloudflare.com/workers/platform/storage-options/
- Durable Object WebSockets: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- PostgreSQL transaction isolation: https://www.postgresql.org/docs/current/transaction-iso.html
- GitHub rulesets / required checks: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- Web Locks API (same-origin): https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API
- BroadcastChannel (same-origin/storage partition): https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API
- Sandboxed previews: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox
- SLSA build provenance: https://slsa.dev/spec/v1.2/build-provenance
- CycloneDX SBOM: https://cyclonedx.org/capabilities/sbom/

## 6. Deterministic packager and copyright boundary

The current Control Center is a repository browser, not a complete offline source bundle. Keep these as two deliverables:
1. A small, self-contained Control Center shell.
2. A deterministic offline package, generated from an explicit approved source manifest.

Issue #14 records a separate GitHub + Dropbox source set, including 18 original Dropbox assets totalling 22,511,480 bytes. It also records an 18.89 MB Skills Browser that has not been fully inspected due to extraction limits, and a file marked PERSONAL LEARNING / NON-COMMERCIAL / DO NOT SHARE. Treat these as inventory reports until exact bytes/revisions and rights are independently verified. Unknown rights = QUARANTINED; restricted assets must not enter public output.

Package requirements:
- Pin GitHub commit and Dropbox file IDs/revisions.
- Record original namespace/path, size, timestamp, raw SHA-256, Git blob SHA-256 and Dropbox content_hash as distinct fields.
- Preserve exact duplicates, near-duplicates and same-path/different-content collisions; never delete originals.
- Deterministic archive order, timestamps, permissions and pinned compressor.
- Fail closed on missing bytes, hash mismatch, unresolved licence/provenance, path collision, zip-slip, symlink escape or resource limits.
- Produce both a compressed single-file HTML bundle and a split offline package; prefer split package for large assets/mobile memory.
- Verify round-trip bytes, offline reopening and two clean builds producing identical digests.
- Generate CycloneDX SBOM and SLSA provenance for release artifacts.

## 7. Prioritized plan and measurable acceptance criteria

### P0 — Restore evidence integrity (active issue #21)
- Recover KB-0001..KB-0007 byte-for-byte from the immutable parent commit.
- Parse all seven JSONL records; verify their exact raw bytes and Git blob identities.
- Keep unknown historical hashes unknown; append corrections, never rewrite history.
- Append KB-0008 only if exact step-23 test output and source/test identities are independently verified.
- Acceptance: 7/7 legacy records exact; valid JSONL; recovery report with parent/current blob IDs; no main write; no fabricated record.

### P0 — Close numerical oracle false-pass (issue #18; source currently protected by claim #9)
- Add regression cases for `assertClose(NaN,0)`, NaN expected, ±Infinity, invalid/negative/NaN tolerance and finite boundary.
- Require equal buffer lengths in `errorMetric` and `spectralDelta`, or expose an explicit length policy.
- Reject non-finite intermediate values unless the test explicitly asserts IEEE-754 behavior.
- Add mutation tests proving each false-pass is caught.
- Acceptance: every defect test fails before and passes after; all five root DSP tests pass on exact PR head; independent review and exact-head CI; no DSP thresholds weakened.

### P1 — Reconcile PR #13 into PR #5 safely
- Complete claim #17 review against current PR #13 head `7ef7c49...`, not the older dependency SHA.
- Resolve the stale base/branch divergence; preserve all commits and avoid force-push.
- Integrate only the reviewed fix into the PR #5 workbench; rerun PR #5 workflow on its new exact head and merge candidate.
- Refresh PR #5 against current main `e86931d...`; its present head is 12 commits behind main.
- Acceptance: current-head independent review, no unresolved blocking comments, exact-head CI pass, root tests all pass, no skipped required gate, documented merge-base and diff review.

### P1 — Harden main governance
- Configure a main ruleset requiring PRs, at least one independent approval, required exact CI check names, resolved conversations, up-to-date branch where appropriate, and no deletion/non-fast-forward.
- Add CODEOWNERS for governance, workflow, packager, security and DSP oracle files.
- Acceptance: test a deliberately failing PR and prove merge blocked; test an unreviewed PR and prove merge blocked; confirm only approved GitHub App status source where practical.

### P2 — Upgrade coordination (issue #12)
- Implement normalized structured exact-path/directory-prefix claims; reject unknown scope and overlapping paths.
- Atomically persist claim + lease + event + outbox; issue GitHub mirror asynchronously and idempotently.
- Add fencing tokens, heartbeat renewal, lease expiry, safe handoff, retry/reconciliation and stale-worker rejection.
- Acceptance: automated tests for exact/parent path overlap, non-overlap, unknown scope, simultaneous same-ID acquisition, simultaneous overlapping different-ID acquisition, expired owner, stale fencing token, issue mirror failure and retry. Exactly one winner in all conflict races.

### P2 — Complete offline packaging (issue #14)
- Inventory 100% of selected GitHub/Dropbox bytes and rights metadata.
- Quarantine restricted/unknown assets.
- Build deterministic single-file and split packages; round-trip every included file.
- Acceptance: 100% selected files accounted for; 100% byte/hash verification; two clean builds identical; offline open succeeds; memory/time budgets measured on named desktop and iOS devices.

### P3 — Audited module integration
- Use versioned module manifests with source hash, licence, capabilities, dependencies, permissions, tests, security state, performance budget and owner.
- No raw source execution in Control Center. Use a separate-origin sandbox and narrow capability bridge for any future executable preview.
- Acceptance: each module independently passes provenance, licence, security, functional, accessibility and performance gates before promotion.

## 8. Risk and ambiguity register

| ID | Risk / ambiguity | Severity | Required resolution |
|---|---|---|---|
| R-01 | Corrupted current ledger; KB-0008 source not yet verified | Critical | Complete issue #21 recovery; preserve main history |
| R-02 | `assertClose`, `errorMetric`, `spectralDelta` permit NaN/length false passes | Critical | New regression suite and independent exact-head review |
| R-03 | PR #5 fails exact-head CI and is 12 commits behind main | High | Integrate reviewed PR #13, refresh base, rerun |
| R-04 | Different task IDs can overlap file scopes | High | Issue #12 transactional coordinator |
| R-05 | Lease has no fencing token; partial create/release failure | High | Coordinator state machine, outbox, fencing |
| R-06 | Root licence absent; per-file rights incomplete | High | Per-file provenance/licence audit |
| R-07 | Restricted Dropbox source may leak into public package | Critical | Quarantine and explicit rights approval |
| R-08 | Single-file UI depends on network; not full offline bundle | Medium | Separate deterministic packager |
| R-09 | Unsafe-inline CSP and multiple innerHTML sites | Medium | Hash-based CSP, DOM APIs, adversarial tests |
| R-10 | No browser E2E, iOS Safari, accessibility or performance baseline | High | Establish device matrix and automated/manual test evidence |
| A-01 | Cloudflare vs PostgreSQL deployment choice | Open | Cost, ownership, retention, residency, portability review |
| A-02 | Who can approve rights exceptions? | Open | Owner-defined approval authority |
| A-03 | What does “all files” mean for public vs private build? | Open | Explicit source profile and exclusions |
| A-04 | What are mobile memory/package-size budgets? | Open | Measure target iPhone/Safari and desktop first |
| A-05 | Should one-file package be primary or convenience? | Open | Keep split package default for large assets |

## 9. Next safe work

No new source-edit task is safe to start until the active Oracle Harness, PR #13 review, architecture and ledger-recovery claims are reconciled. The next unclaimed feature after PR #5 integration is issue #12 (structured path-overlap/lease coordinator), but issue #12 explicitly blocks Control Center edits until the PR #5 integration decision is made. Until then, prefer independent read-only review and source/licence inventory work on disjoint paths.

## 10. Audit limitations

- This was a GitHub/API and static-source review, not a local checkout, browser run, iOS Safari test, security scan, full licence audit or performance benchmark.
- CI results are attributed only to the exact commit/run stated above.
- Dropbox asset counts and restrictions are drawn from existing repository issue/architecture evidence; the underlying large assets were not downloaded or re-inspected in this audit.
- No independent external agents were launched.
- This report is an audit artifact, not approval to deploy a coordinator, merge PRs, distribute assets or modify main.
