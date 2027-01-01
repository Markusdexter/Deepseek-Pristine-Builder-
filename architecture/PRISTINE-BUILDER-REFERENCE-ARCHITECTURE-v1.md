# Pristine Builder — Reference Architecture v1

**Status:** Architecture proposal; not an implementation approval.  
**Prepared:** 2026-12-27  
**Task:** REFERENCE-ARCHITECTURE-20261227  
**Base:** `main@e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`  
**Scope:** One new architecture document. No source code, existing coordination files, or main-branch files changed.

## 1. Executive architecture decision

Build Pristine Builder as two cooperating products with one project identity:

1. **Pristine Control Center** — a responsive, self-contained HTML control plane for browsing sources, reviewing modules, inspecting evidence, coordinating work, and initiating controlled package builds. It must remain useful offline and must never execute imported source code by default.
2. **Pristine Offline Package** — a deterministic export of an explicitly selected and approved source set. Produce both a single-file HTML bundle and a split archive. These are separate deliverables: the control-center shell is not itself proof that every source byte is embedded.

Keep canonical source modules in their original paths and versions. Do not flatten or silently merge applications into one executable HTML. Integrate features through versioned module contracts after provenance, licensing, security and tests pass.

**Recommended coordination target:** a provider-neutral coordinator API backed by transactional storage. PostgreSQL with a repository-scoped transaction/lock row and serializable isolation is the default reference adapter because it is portable and independently reviewable. Cloudflare Workers + Durable Objects + SQLite storage + WebSockets is an alternative adapter when managed serverless deployment and built-in WebSocket coordination are operationally preferable. No provider or deployment is selected or authorized by this document.

**Release rule:** unknown provenance, unknown licensing, failed integrity checks, unresolved path collisions, missing test evidence, or an active data-integrity incident blocks release.

## 2. One source of truth

There is one authoritative project state, but different systems own different artifact classes:

| Artifact class | Authority | Rule |
| --- | --- | --- |
| Source code and history | GitHub repository `Markusdexter/Deepseek-Pristine-Builder-` | Only reviewed `main` is the canonical code line. Branches and PRs are proposals. |
| Original reference assets | Dropbox source paths and revisions | Preserve originals. They are inputs, not automatically approved code or release content. |
| Project decisions and continuity | Append-only GitHub evidence plus Dropbox Master Truth & Work Log mirror | Dropbox is a continuity mirror; it does not replace Git objects or CI evidence. |
| Release package | Immutable build manifest + package digest + CI provenance | A release exists only when the exact input revision, included files, exclusions, commands and output digests are recorded. |

### Current integrity boundary

- Audited `main` baseline: `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`; recursive tree: 81 entries.
- PR #13 exact-head Actions run passes, but review identified a false-positive numerical-oracle defect: `assertClose(NaN, 0)` returns successfully. Its new finite-DC regression currently relies on `assertClose`, so it must be hardened before PR #13 is merged. Issue #18 also tracks related `errorMetric` and `spectralDelta` edge cases.
- **P0 incident #16:** `ledger.jsonl` at that commit is 45 bytes containing the literal `$(cat /workspace/artifacts/full_ledger.jsonl)`. Its parent version at `04ea667c912c180fea9581d4f633e37ec10fc95db59f56f3ccc0f976d469de1e` is 5,443 bytes with seven records. Do not call the current ledger valid, repair it in place, or invent KB-0008. Recover the exact source artifact or preserve a separately labelled recovery candidate.
- Legacy ledger records contain incomplete parent/before/after hashes. Do not backfill invented values. Establish a new verifiable event chain at an explicit boundary.

### Truth labels

Every project assertion must be classified:

- **VERIFIED** — exact source, revision, command, environment and output can be independently checked.
- **REPORTED** — asserted by a source, author or agent but not independently reproduced.
- **INFERRED** — follows from cited evidence; reasoning is stated.
- **HYPOTHESIS** — plausible and testable, not established.
- **UNKNOWN / CONFLICTED** — evidence is missing or sources disagree.
- **BLOCKED** — a required gate is unmet.

No UI badge, agent message, file name, commit message or self-reported test count promotes a claim to VERIFIED.

## 3. Evidence and immutable event model

Use append-only event records. Do not rewrite an old event to correct it; append a correction event that references the prior event.

Required event fields:

```json
{
  "schema": "pristine-builder.event.v1",
  "event_id": "globally-unique-id",
  "sequence": 123,
  "occurred_at": "UTC RFC3339 timestamp",
  "actor": {"type": "human|agent|ci", "id": "stable-id"},
  "task_id": "stable-task-id",
  "event_type": "claim|heartbeat|decision|change|test|review|release|correction",
  "repository": "owner/name",
  "base_commit": "full-commit-id",
  "branch": "workbench/...",
  "changed_paths": [],
  "inputs": [{"path": "...", "bytes": 0, "raw_sha256": "..."}],
  "outputs": [{"path": "...", "bytes": 0, "raw_sha256": "..."}],
  "verification": {
    "command": "...",
    "runtime": "...",
    "os_arch": "...",
    "exit_code": 0,
    "result": "PASS|FAIL|BLOCKED|NOT_RUN",
    "log_ref": "...",
    "artifact_digest": "..."
  },
  "evidence_refs": [],
  "previous_event_hash": "...",
  "event_hash": "..."
}
```

Implementation requirements:

- Canonicalize JSON deterministically (for example RFC 8785/JCS) before hashing; define exactly which fields are included in `event_hash`.
- Use SHA-256 for raw bytes. For a SHA-256 Git repository, Git blob identity is SHA-256 over `blob <byte-length>\0<raw-bytes>`; it is not the same as raw-file SHA-256.
- Keep Dropbox `content_hash` as a separate algorithm/field. Never compare it as though it were a raw SHA-256 or Git object ID.
- A hash chain detects accidental edits/reordering but does not, by itself, prove who authored an event or prevent a privileged actor from rewriting history. Protect it with GitHub permissions, required reviews, protected branches, signed commits where practical, and signed build attestations.
- Store logs as immutable CI artifacts or committed evidence references. Local browser storage is a cache, not canonical evidence.
- A test record is incomplete without exact commit, command, runtime, OS/architecture, exit code, output, test count, and artifact/log reference.

## 4. Multi-agent coordination and collision prevention

### 4.1 Why the current GitHub-only lock is insufficient

Creating `locks/<TASK-ID>` is a useful atomic reservation for one deterministic task ID. It prevents two contributors from acquiring the same ID concurrently. It does **not** prevent two different task IDs from claiming overlapping file paths.

GitHub Actions concurrency groups serialize workflow runs that share a group; they are CI scheduling, not a distributed file-ownership database. Browser Web Locks coordinate tabs/workers only within the same origin. BroadcastChannel communicates between same-origin, same-storage-partition contexts. Neither browser API coordinates independent users, agents on other machines, or separate origins.

Therefore the existing GitHub lock + issue protocol is a conservative coordination aid, not a mathematical guarantee of zero collisions.

### 4.2 Required claim model

Each claim must contain:

- `task_id`, repository, owner, agent identity and role;
- exact base commit and isolated work branch;
- explicit `files_exclusive[]` and/or `directory_prefixes[]`;
- dependencies, non-goals, expected outputs and test plan;
- start time, last heartbeat, lease expiry and status;
- monotonically increasing **fencing token**;
- final handoff/release record.

V1 path scope rules:

1. Normalize Unicode to NFC and path separators to `/`.
2. Reject absolute paths, `..`, empty segments, control characters and unsupported wildcard syntax.
3. Exact file claims conflict on equality.
4. Directory-prefix claims conflict with that directory and all descendants.
5. A file claim conflicts with a directory claim that contains it.
6. Unknown or missing scope is **UNKNOWN** and blocks automatic acquisition.
7. Do not implement arbitrary glob matching in v1. Add it only with a documented, tested grammar and overlap algorithm.
8. Treat case-folding collisions as a portability warning because the repository may be consumed on case-insensitive filesystems, even though Git paths are case-sensitive.

### 4.3 Transactional acquisition protocol

The strict coordinator must execute this as one serializable transaction:

1. Authenticate actor and validate repository/task/path schema.
2. Normalize the proposed path scopes.
3. Read active claims and compare every scope using the rules above.
4. Reject on any overlap, unknown scope, stale unresolved owner, or policy violation.
5. Allocate a monotonically increasing fencing token for the claimed resource scope.
6. Persist the claim, lease and append-only acquisition event atomically.
7. Return the claim ID, expiry and fencing token.
8. Broadcast the event to connected clients over a versioned WebSocket message.

Heartbeat renews the lease only when the task ID, owner and current fencing token match. Release writes a final handoff event and closes the claim. An expired agent's old fencing token must be rejected on all coordinator-mediated writes. CI must validate the changed-file list against the claim and token before accepting a PR.

A lease timestamp alone is not enough: an old worker can wake after expiry. Fencing tokens prevent stale workers from being accepted by a system that checks the token. GitHub direct pushes remain possible unless branch protection and required status checks enforce coordinator validation; therefore all contributors must use PRs and protected integration branches.

### 4.4 Coordinator implementation

Recommended portable interface:

- `acquireClaim(request)`
- `heartbeat(claimId, fencingToken)`
- `releaseClaim(claimId, fencingToken, handoff)`
- `listClaims(repository)`
- `appendEvent(event)`
- `subscribe(repository, cursor)`

Default reference adapter — PostgreSQL:

- API service: authentication, request validation, rate limits and response normalization.
- PostgreSQL stores claims, normalized path scopes, lease/fencing counters and an append-only event outbox. A repository-scoped lock row (or a SERIALIZABLE transaction) serializes claim acquisition; the transaction validates all overlapping scopes and writes the claim plus event atomically.
- Retry serialization failures (for example SQLSTATE 40001); do not return a lease grant until the transaction commits successfully.
- A WebSocket gateway broadcasts committed events; the database remains authoritative.
- GitHub adapter: create isolated branches, claim issues, PRs and evidence commits.
- Dropbox adapter: read source metadata/content and update the continuity mirror; never move/delete originals automatically.

Alternative adapter — Cloudflare Durable Objects:

- One Durable Object per repository (or resource shard) can serialize claim decisions and WebSocket fan-out.
- SQLite-backed Durable Object storage provides transactional, strongly consistent storage. This can reduce infrastructure operations but creates greater platform coupling.
- Both adapters must implement the same coordinator interface and fencing semantics. Do not run two independent authorities for the same repository.

Keep a local/offline mode using IndexedDB for cached claims and queued drafts, but show it as **OFFLINE / NOT AUTHORITATIVE**. On reconnect, reconcile with the server and reject stale edits. If no coordinator service is deployed, show **BEST-EFFORT COORDINATION** and do not claim collision-free operation.

## 5. Control Center application architecture

### Core areas

1. **Overview:** canonical commit, health gates, open blockers, active claims, latest verified tests and recent evidence.
2. **Sources:** GitHub and Dropbox namespaces, revision/size/hash metadata, duplicate/conflict groups, provenance and licence state.
3. **Agent board:** live claims, exact path scopes, lease countdown, heartbeat, dependencies, owner and handoff.
4. **Evidence ledger:** append-only events, verification level, commit/log/artifact references and corrections.
5. **Module registry:** proposed/audited/approved/integrated/verified status and permission boundaries.
6. **Package builder:** source selection, exclusions, manifest preview, deterministic build, hash verification and export.
7. **Quality lab:** CI results, browser/accessibility/security checks, performance baselines and regression history.
8. **Decision register:** accepted/rejected/unknown choices, rationale, evidence and owner.

### UI and module boundaries

- One responsive design system with keyboard navigation, visible focus, semantic landmarks, accessible contrast and reduced-motion support.
- Mobile-first layouts; no hover-only critical controls.
- Repository content and imported files render as inert text or safe previews. Do not inject imported HTML into the control plane with `innerHTML`.
- Every module declares a versioned contract: `id`, `version`, `source_ref`, `source_hash`, `license`, `capabilities`, `dependencies`, `permissions`, `test_evidence`, `performance_budget`, `security_status`, `owner`.
- No module executes merely because a file exists in the source tree.
- For preview, prefer escaped source rendering. If script execution is later required, isolate it in an opaque-origin sandbox with restrictive CSP, no parent DOM/storage access, no network by default, no top navigation/forms/popups, and a narrow versioned MessageChannel capability bridge.
- Never combine `allow-scripts` and `allow-same-origin` for untrusted same-origin content.
- Keep tokens in memory only. Do not persist GitHub/Dropbox credentials in localStorage, IndexedDB, URLs, telemetry or exported packages. Use least privilege and short-lived authorization.

## 6. Deterministic GitHub + Dropbox offline packager

### 6.1 Source import

Import GitHub and Dropbox as separate namespaces. Pin GitHub to an exact commit SHA; pin Dropbox files to exact file IDs/revisions and server metadata. For each file record:

- provider and namespace;
- original path and display name;
- revision/commit and modified timestamp;
- byte size and MIME type;
- raw SHA-256 (computed from downloaded bytes);
- Git blob SHA-256 where applicable;
- Dropbox content_hash where supplied, labelled as Dropbox-specific;
- provenance, author/source, licence, permission and inclusion decision;
- duplicate group and path-collision status.

The current Dropbox folder listing has 18 original source/reference assets totalling 22,511,480 bytes, plus the 200-byte Paper pointer. The 18.89 MB Skills Browser could not be fully extracted by the text connector's 5 MB limit; its source/licence/security audit remains open. Do not claim it was inspected.

### 6.2 Duplicate and collision policy

- **Exact duplicate:** byte-identical raw SHA-256; preserve every original path and record one shared content object only if the manifest retains all path aliases.
- **Near duplicate:** similar name/structure/content but different raw hash; keep as separate candidates and compare semantically.
- **Path collision:** same normalized destination path but different bytes or source namespace; fail closed until a deterministic namespace mapping is approved.
- Never use Dropbox content_hash as a substitute for raw SHA-256.
- Never delete, rename, move or overwrite source files as a side effect of packaging.

### 6.3 Output formats

Produce two outputs from the same manifest:

1. **Single-file HTML:** one compressed archive payload embedded once (not base64-encoding each file as a separate JSON string), plus a small viewer/extractor and integrity manifest.
2. **Split offline package:** manifest plus archive chunks/assets, preferred for mobile devices and large collections.

Use deterministic archive settings: sorted normalized paths, stable entry ordering, fixed timestamps, normalized metadata/permissions, pinned compressor/library versions and fixed compression settings. The manifest must include every included file's byte count and raw hash. Verify extraction byte-for-byte after building. Record the package digest separately from the manifest digest to avoid self-referential hashing.

Build requirements:

- Fail closed if a selected source cannot be downloaded, a byte count/hash mismatches, a required license/provenance field is unresolved, or a destination path collides.
- Enforce maximum compressed size, maximum expanded size, file-count limits, path traversal protection, symlink policy and decompression-ratio limits.
- Treat ZIP/TAR contents as untrusted; never execute them during import or verification.
- Support offline reopening and search without external CDN or API access.
- Provide a source selector and an explicit exclusion report. “All files inventoried” is not the same as “all files approved for public redistribution.”

### 6.4 Copyright and release profiles

Default to **QUARANTINED** when licence/provenance is unknown. The Dropbox file `Our version save 1.0.html` is marked PERSONAL LEARNING / NON-COMMERCIAL / DO NOT SHARE and must not enter a public package. It remains preserved at its original path.

Maintain separate profiles:

- **Private owner archive:** only assets the owner is permitted to retain/use privately; still label restrictions and do not enable redistribution.
- **Public release:** only assets with verified permission/licence and required attribution.
- **Research snapshot:** may inventory restricted/unknown items as metadata-only exclusions; do not embed their bytes.

Generate SPDX and/or CycloneDX SBOMs and an attribution/provenance ledger for each release. Missing licence data is a blocker, not an invitation to infer permission. The repository currently has no verified root `LICENSE`; do not assume all repository files share one licence.

## 7. Quality, security and performance gates

### Correctness and integrity

- Unit, integration, contract and end-to-end tests.
- Numerical oracle helpers must reject non-finite values by default, validate finite non-negative tolerances, require equal vector lengths, and define empty-input behavior explicitly. IEEE-754 propagation tests must be separate from finite comparison assertions. See issue #18 for the current `assertClose`, `errorMetric` and `spectralDelta` false-pass cases.
- Property-based and fuzz tests for path normalization, claim overlap, JSONL parsing, manifest validation, archive extraction and import boundaries.
- Mutation tests proving red tests fail when a key invariant is deliberately broken.
- Deterministic build test: two clean builds from identical pinned inputs must produce identical output digests.
- Round-trip test: every included file extracts byte-for-byte and raw SHA-256 verifies.
- Recovery test: interrupted build never publishes a partial package as complete.
- CI tests the exact PR head and the actual merge candidate; a stacked PR's green run does not make its parent green.

### Security

- XSS tests using malicious file names, Markdown, HTML, imported session metadata and manifest fields.
- CSP/sandbox tests; deny unneeded network, storage, navigation and downloads in previews.
- Secret scanning, dependency vulnerability scanning, static analysis and permission review.
- Never execute unknown HTML/JS or imported model code in the parent origin.
- Validate all URLs and paths; prevent zip-slip, symlink escapes, oversized decompression and resource exhaustion.
- Do not expose access tokens in logs, screenshots, evidence, query strings or build artifacts.

### Performance and user experience

Measure, do not guess:

- initial load and time-to-interactive;
- peak memory while importing, hashing, compressing and extracting;
- package size and compression ratio;
- SHA-256 throughput and end-to-end build time;
- search latency on the full manifest;
- offline startup and extraction time;
- mobile Safari memory/thermal behavior;
- audio processing latency, underruns and callback allocations for any audio module.

Set budgets only after collecting a baseline on named devices/runtimes. Report median and p95, input size, device and browser version. Keep UI work off real-time audio callbacks; browser DSP should use AudioWorklet where appropriate and must be measured independently.

## 8. Current repository/Dropbox facts and unresolved decisions

| Item | Current observation | Status |
| --- | --- | --- |
| GitHub main | `e86931d...`, 81 recursive tree entries | VERIFIED |
| Ledger | 45-byte shell placeholder; seven prior entries recoverable from parent Git commit | BLOCKED, issue #16 |
| PR #13 | head `99ba208...`; Actions run #52172722250 passed syntax and all five root DSP test files; independent review found a NaN false-pass in `assertClose` used by the new regression | CI VERIFIED; merge BLOCKED by issue #18 |
| PR #5 | head `4824210...`; Actions run #52172704681 fails on missing `computeDC` and `hasNaNOrInf` imports | VERIFIED for that exact head/run |
| Dropbox source folder | 18 original assets, 22,511,480 bytes; one additional Paper pointer in current 19-item listing | VERIFIED from complete folder listing |
| Skills Browser | 18,890,719 bytes; full code/licence/security audit not completed | UNKNOWN |
| Restricted HTML | `Our version save 1.0.html` marked non-commercial/do-not-share | REPORTED from source inventory; preserve/exclude from public release |
| Repository licence | no verified root LICENSE found in audited main tree | UNKNOWN |
| Coordinator backend | Durable Objects candidate; no deployment/credentials approved | PROPOSED |
| Single HTML vs full package | distinct products; current control center is not a byte-complete offline package | VERIFIED |
| Independent subagents | none launched by this workstream | VERIFIED |

### Open decisions

1. Choose PostgreSQL hosting versus Cloudflare Durable Objects after cost, operational ownership, access control, data retention, latency and portability review. Keep the API provider-neutral; PostgreSQL is the default reference adapter, not an approved deployment.
2. Define who may approve public licensing and whether any restricted assets can be included in a private owner-only archive.
3. Decide supported browser/device matrix and measured mobile package-size/memory budgets.
4. Decide whether the single-file build is a convenience artifact or a supported primary distribution; split package should be the default for large source sets.
5. Recover the exact intended ledger artifact or explicitly establish a new evidence-chain boundary.

## 9. Delivery sequence and hard gates

### P0 — Restore trust in the record
- Resolve issue #16 without rewriting Git history.
- Preserve the corrupted 45-byte blob and parent seven-record ledger.
- Recover the exact missing artifact or label KB-0008 as unknown.
- Establish new schema-validated append-only events and integrity checks.

### P1 — Stabilize the control-center foundation
- Review PR #5 and its ownership/lease state.
- Fix issue #18: make the new finite-DC regression robust to NaN and audit the comparator edge cases; rerun the root DSP tests.
- Integrate the reviewed PR #13 Oracle Harness fix into the parent workbench.
- Rerun PR #5 CI on its exact new head and merge candidate.
- Resolve issue #12 path-scope overlap and lease-renewal requirements before claiming collision-free coordination.

### P2 — Source inventory and deterministic packager
- Acquire exact bytes for each GitHub/Dropbox input.
- Complete size/hash/revision/provenance/licence inventory.
- Preserve exact/near duplicates and source collisions.
- Implement manifest, deterministic archive, single-file wrapper and split package.
- Verify round-trip, offline reopen, reproducibility and mobile resource use.

### P3 — Audited module integration
- Use issue #15 module registry and module contracts.
- Audit AetherMix v1.2 and v1.3 independently; keep them separate until version/provenance/licence differences are resolved.
- Audit orchestrator, Skills Browser and utilities; unknown licence/test state remains quarantined.
- Port or sandbox modules; never execute raw source in the control plane.

### P4 — Release readiness
- Full desktop + iOS Safari-compatible browser testing.
- Accessibility, security, licensing, SBOM, performance and reproducibility gates.
- Signed build provenance and release manifest.
- Human review and explicit release approval.

No phase advances because of a status label alone. Every gate requires linked evidence.

## 10. Official technical references

- GitHub REST API — Git references (create/read refs): https://docs.github.com/en/rest/git/refs
- PostgreSQL — explicit row locking: https://www.postgresql.org/docs/current/explicit-locking.html
- PostgreSQL — serializable transaction isolation and retry behavior: https://www.postgresql.org/docs/current/transaction-iso.html
- GitHub — repository rulesets and branch protection: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- REUSE Specification 3.3 — per-file copyright/licensing metadata: https://reuse.software/spec/
- GitHub Actions — workflow/job concurrency semantics and queue limits: https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency
- Cloudflare Durable Objects — strongly consistent transactional storage and coordination: https://developers.cloudflare.com/workers/platform/storage-options/
- Cloudflare Durable Objects — WebSocket coordination: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- MDN — Web Locks API (same-origin coordination): https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API
- MDN — Broadcast Channel API (same-origin/storage-partition messaging): https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API
- MDN — IndexedDB (persistent local/offline storage): https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB
- MDN — Service Workers (offline caching; secure-context requirement): https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers
- MDN — CSP sandbox directive: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox
- CycloneDX — SBOM and supply-chain inventory: https://cyclonedx.org/capabilities/sbom/
- SLSA — build provenance: https://slsa.dev/spec/v1.1/provenance

## 11. Task integrity

- This document is a proposal, not proof that the proposed backend or package builder exists.
- It changes only `architecture/PRISTINE-BUILDER-REFERENCE-ARCHITECTURE-v1.md` on the isolated work branch.
- No main changes, merges, source deletions, Dropbox source mutations or independent subagent launches.
