# Canonical Truth Register

**Register version:** 1.0  
**Baseline date:** 2026-12-26  
**Canonical branch:** `main`  
**Baseline commit:** `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`

## Authority rule

The latest reviewed commit on `main` is the single source of truth. Work branches and pull requests are proposals. This register records the baseline and its confidence; it does not override source files or silently repair them.

## Verified repository facts at baseline

- Repository: `Markusdexter/Deepseek-Pristine-Builder-`
- Visibility: public; default branch: `main`; repository API reports admin/maintain/push/pull permissions for the connected identity.
- Repository API reports size 8,741 KB.
- Recursive Git tree at baseline: 69 entries total, 67 blobs and 2 tree nodes; API reports `truncated=false`.
- Branches observed: `main`, `aethermix-pro`, `mixing-mastering-suite`, and `workbench/access-verification-2026-12-26`; all observed as unprotected.
- Two open PRs observed: #1 (mixing & mastering suite) and #2 (AetherMix Pro). Neither is merged at baseline.
- Latest main commit at inspection: `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`, message `docs: append ledger entry KB-0003 for SVF step 18`, dated 2026-12-26T22:17:52Z. Commit API reports signature verification false / unsigned.
- `STATE.md` reports current step 18, TPT/ZDF SVF green; next action LR4 crossover. These are repository-reported claims, not independently reproduced by this baseline inspection.
- `ledger.jsonl` contains KB-0001 through KB-0003. Each has `parent_hash: null`; KB-0001 has an after hash, KB-0002 and KB-0003 have null before/after hashes. The chain is incomplete and must not be represented as cryptographically verified.
- Exact duplicate blob identities exist in the tree (e.g. `ELITE_v2.md` / `ELITE_v2.txt`; `text 4.txt` / `text 5.txt`; `Lifehacks.html` / `text.txt`; `gemini-code-1795473483446.html` / `gemini-code-1795481016454.html.txt`). Duplicates are retained; do not delete or rename without approval.
- Root inventory includes large/binary-looking artifacts such as `iOS Game Kernel.pdf` and `REA-SEM-BLY_v45.fmx`. Their exact formats, licenses, and redistribution rights require inspection.

## Confidence labels

- **VERIFIED:** returned directly by GitHub API at the baseline SHA.
- **REPORTED:** stated by `STATE.md`, PR descriptions, or agent-authored documents; not independently reproduced here.
- **UNKNOWN:** not established by the current evidence.
- **CONFLICTED:** evidence is incomplete or contradictory.

## Current blockers / unresolved questions

1. Existing ledger hash chain is incomplete; preserve legacy rows and establish a new, explicit genesis only after an agreed protocol.
2. CI/workflow configuration and repository-wide tests have not yet been exhaustively audited.
3. PR #1 and #2 require independent diff review; do not merge based on their descriptions or reported tests alone.
4. Licensing and provenance for imported HTML, code, models, datasets, fonts, media, and binary assets remain to be established.
5. The standalone control center is an index/viewer and coordination client; a single HTML file cannot safely execute arbitrary repository apps or embed every binary without a deliberate packaging/licensing review.
6. Branch protection and required status checks were not established at baseline.

## Update procedure

Add a new dated evidence record and update this register in a reviewed PR. Never erase the previous baseline. When main advances, record the new SHA and compare it with this baseline; re-verify facts that may have changed.
