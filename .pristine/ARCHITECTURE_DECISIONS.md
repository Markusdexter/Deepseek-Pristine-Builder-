# Architecture Decisions

## ADR-0001 — Single-file control center, modular source remains canonical

**Status:** Proposed on `workbench/control-center-2026-12-26`  
**Decision:** Use one self-contained root `index.html` as the entry point and repository console. Keep DSP engines, DAW applications, Python tools, tests, research and source modules in their existing directories.

**Why**
- The user explicitly requested a standalone HTML entry point.
- Existing projects are heterogeneous (browser JavaScript, Python, documents, PDF, audio and binary assets); flattening them into one executable file would destroy module boundaries and make maintenance/security worse.
- A single-file console can discover every tracked file in the selected Git branch, preview safe text, and link binary files without executing them.
- Existing app entry points remain intact and independently testable.

**Consequences**
- The HTML shell is standalone; live repository browsing requires GitHub network access.
- It is not an offline archive of every binary/text file.
- A future offline bundle should be generated reproducibly from a pinned Git commit and include a manifest, licence report and checksums; it must not replace the canonical source tree.

## ADR-0002 — Worktree-first parallelism and bounded file ownership

**Status:** Proposed  
**Decision:** Every contributor receives a unique branch/worktree and exact path ownership. GitHub issues carry durable claim and handoff records. Conflicting path claims block work.

**Why:** Worktree isolation prevents concurrent writers from silently sharing the same checkout; ownership prevents independent changes from colliding during integration.

**Limit:** GitHub issues are not atomic locks. GitHub Actions concurrency only coordinates workflow/job execution, not arbitrary file edits. Strict cross-machine leases require a transactional backend. Until implemented, claims are advisory plus coordinator-verified.

## ADR-0003 — Evidence-first source of truth

**Status:** Proposed  
**Decision:** Accepted code is what is merged to main; executable tests define behavior; project state and append-only evidence record status. Narrative reports alone cannot promote status.

**Why:** Existing root ledger has missing parent hashes and null before/after hashes. We must not silently rewrite history or promote its checkpoint.

## ADR-0004 — No licence assumed

**Status:** Open / blocked  
**Finding:** No root LICENSE file was found in the audited main tree. Absence of a licence is not permission to copy, redistribute or relicense. Preserve source and authorship metadata; inventory dependency and asset licences before publishing or combining code.

**Next:** Human owner decides project licence after reviewing all contributions and external assets. Do not add a licence by assumption.
