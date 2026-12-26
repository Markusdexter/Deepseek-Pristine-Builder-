# Pristine Builder — Project Control Plane

Status: **PROPOSED / ACTIVE ON WORK BRANCH ONLY**  
Workspace branch: `workbench/control-center-2026-12-26`  
Canonical baseline inspected: `main` at `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.

## Purpose

This directory defines the shared operating contract for the repository: project state, evidence, work ownership, decisions, provenance and release gates. It does not replace the existing DSP contract or its historical records.

## One source-of-truth hierarchy

1. **Merged Git history on `main`** is the canonical accepted source. A feature branch, issue, chat message or unmerged PR is a proposal/workspace, not accepted project truth.
2. **Executable source and tests** are the authority for what the software actually does. Documentation cannot make an untested feature true.
3. **`STATE.md` + root `ledger.jsonl`** remain the legacy DSP checkpoint record. They are preserved. Their current hash chain is not verified; see `PROJECT_STATE.json`.
4. **`.pristine/PROJECT_STATE.json`** is the control-plane snapshot for this workflow. It records branch baseline, blockers, provenance and current evidence pointer. It is not permission to override a failed DSP gate.
5. **`.pristine/WORK_PROTOCOL.md`** governs task claims, isolation, handoffs and integration.
6. **Git commit/blob IDs, CI logs, test reports and review records** are evidence. Claims without those artifacts remain pending.

## Required status vocabulary

- `PROPOSED`: design only; not implemented.
- `ACTIVE`: work claimed and in progress.
- `IMPLEMENTED_UNVERIFIED`: code exists; required checks not complete.
- `TESTED`: named tests ran and exact outputs were captured.
- `VERIFIED`: acceptance gates, independent review and provenance checks passed.
- `BLOCKED`: cannot proceed without a dependency or decision.
- `REJECTED`: reviewed and not accepted; preserve the record.

Never translate a reported result into VERIFIED without independently inspecting its evidence.

## Preservation rules

- Do not delete, overwrite, rename or move existing project files as a cleanup shortcut.
- Preserve exact duplicates; inventory them by Git blob ID and decide later whether they are intentional mirrors.
- No PR is merged merely because it is conflict-free or has a green local report.
- No DSP step advances while the legacy hash lock is unresolved.
- No secrets, access tokens, private keys or user data are embedded in HTML, source control or logs.
- No third-party code, weights, audio, screenshots or datasets are reused until origin, licence, attribution and permitted use are recorded.

## Control Center

Root `index.html` is a single-file, dependency-free repository console. It reads the GitHub API and previews text as text; it does not execute repository content and does not contain write credentials. It requires an internet connection for live repository data. The local browser journal is explicitly non-canonical.

## Current branch strategy

The control-plane implementation is isolated on `workbench/control-center-2026-12-26`. Existing PRs #1 and #2 are separate integration candidates. Do not modify their owned trees as part of this control-plane task. Main is not changed by this work.
