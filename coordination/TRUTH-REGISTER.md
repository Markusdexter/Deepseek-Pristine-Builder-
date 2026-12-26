# Canonical Truth Register

**Register version:** 1.1  
**Baseline date:** 2026-12-26  
**Canonical branch:** `main`  
**Canonical baseline commit:** `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`  
**Canonical tree SHA:** `55b669ed3ff59e384e2d20693bc07fa6b87945736f606a90e7f000fb80045394`

## Authority rule

The latest reviewed commit on `main` is the single source of truth. Work branches and pull requests are proposals. This register records observations and confidence; it does not override source files or silently repair them. The control-center workbench branch is a proposal until reviewed and merged.

## Verified facts at this baseline

- Repository: `Markusdexter/Deepseek-Pristine-Builder-`; public; default branch `main`; repository API reports admin, maintain, push, pull and triage permissions for the connected identity.
- Repository metadata size: 8,741 KB.
- Recursive tree at the exact main commit: 69 entries (64 file blobs, 5 directory entries); API `truncated=false`.
- Sum of GitHub-reported file sizes: 8,481,123 bytes (8.09 MiB).
- HTML files: 13. The control center's Applications view enumerates these paths dynamically from the canonical tree.
- Observed branches (7): `aethermix-pro`, `locks/control-center-20261226`, `main`, `mixing-mastering-suite`, `workbench/access-verification-2026-12-26`, `workbench/control-center-2026-12-26`, `workbench/control-center-20261226`.
- Open pull requests: #5 Add evidence-led Pristine Builder Control Center and coordination protocol; #2 Add AetherMix Pro (Web Audio mixing & mastering suite); #1 Add mixing & mastering suite v0.2.0. Neither has been merged in this audit.
- Main commit: `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`; author/committer date `2026-12-26T22:17:52Z`; message `docs: append ledger entry KB-0003 for SVF step 18`; GitHub reports signature verification `false` (unsigned).
- Main branch API reports `protected=false`. Active repository ruleset **Dont delete** enforces `deletion` and `non_fast_forward` rules, with no bypass actors. This protects deletion/history rewrite but does not require PR review or CI checks.
- Main has no .github/workflows path at this baseline. A quality workflow exists on the workbench proposal branch only; it is not effective on main until merged.
- Root `LICENSE`/ `LICENCE`/ `COPYING` file: not found in the recursive tree. This is not a complete per-file rights audit.
- `STATE.md` reports step 18 (TPT/ZDF SVF green) and LR4 as the next action. This is **REPORTED**, not independently reproduced by this baseline audit.
- `ledger.jsonl` contains 3 records: KB-0001, KB-0002, KB-0003. Null parent hashes: 3/3; records missing one or both before/after hashes: 3. The legacy chain is incomplete; preserve all historical rows.
- Identical Git blob groups (4): ELITE_v2.md = ELITE_v2.txt; Lifehacks.html = text.txt; gemini-code-1795473483446.html = gemini-code-1795481016454.html.txt; text 4.txt = text 5.txt. All paths remain preserved. A matching blob ID establishes byte identity at this commit, not semantic redundancy or license permission.
- Workbench proposal branch `workbench/control-center-20261226` is 8 commits ahead and 0 behind main at comparison time; it contains the standalone control center, coordination docs, baseline docs, README, and a repository quality workflow. No merge was performed.
- Atomic claim `locks/control-center-20261226` is recorded by open issue #4. The claim owner is ChatGPT lead coordinator; this does not imply other independent agents are running.

## Corrections and reconciliation of the earlier baseline

The earlier v1.0 register and `BASELINE-2026-12-26.md` remain unchanged as historical artifacts. The exact recursive tree at the same main commit was re-counted for v1.1 and returned 64 blobs and 5 directory entries. This replaces the earlier count of 67 blobs / 2 tree nodes for current operational use; the earlier record is preserved rather than rewritten. The branch list also now includes the lock and workbench branches, which were not listed in the earlier snapshot.

## Confidence labels

- **VERIFIED:** directly observed from GitHub API or exact file content at the recorded commit.
- **REPORTED:** stated by `STATE.md`, PR descriptions, or agent-authored documents; not independently reproduced here.
- **INFERRED:** follows from identified evidence, with reasoning stated.
- **HYPOTHESIS:** plausible and testable, not established.
- **UNKNOWN / CONFLICTED:** evidence missing or inconsistent.

## Open blockers

1. Legacy ledger hash chain remains incomplete; do not retrofit unknown parent hashes. Plan a new chain epoch with a genesis record referencing the immutable legacy ledger blob and commit.
2. Main branch still lacks required PR review and CI status-check enforcement.
3. Workbench quality workflow is a proposal until reviewed and merged; verify its run on the PR head.
4. PR #1 and #2 require independent diff review and test evidence.
5. Repository-wide code, model, dataset, audio, image, font and binary licensing/provenance remains unverified.
6. Commit signing and artifact attestations are not established for main.
7. No independent subagents were launched in this audit; role definitions are not proof of running workers.

## Update procedure

Append a new evidence event and update this register in a reviewed PR. Never erase the previous baseline. When main advances, record the new SHA and compare it with this baseline; re-verify all mutable facts.

## Parallel control-center branch conflict — detected 2026-12-26

Two workbench branches contain competing control-plane proposals:

- `workbench/control-center-2026-12-26`: head `e22cc7076a1b515f765ff8c9003ef8ffb07c88af4a0c93b0db9b26ff89d6689e`.
- `workbench/control-center-20261226` (active PR #5): head `a2616a2dc17e8bb3874232f332b52af6a6bb3946e1b25da898a1b95e200d7051` at comparison time.
- GitHub compare reports the active PR branch as 20 commits ahead and 4 behind the other workbench branch; the branches share 65 file paths, 64 of which have identical Git blob IDs.
- The only differing blob among shared paths is `index.html`: older branch 27,096 bytes; active PR branch 520-byte redirect to `PRISTINE-BUILDER-CONTROL-CENTER.html`.
- The older branch has three unique `.pristine/` governance documents (architecture decisions, README, work protocol). The active PR branch has its own standalone control center, CI workflow, coordination docs, evidence, research and tree manifest.
- No branch was deleted, renamed, overwritten, merged, or force-pushed. Both are preserved. Useful module-launcher ideas from the older index were incorporated as links in the active control center; its unique governance documents remain review candidates, not silently adopted canonical policy.
- Decision: keep PR #5 in draft pending independent review of the branch divergence, CI result, control-center behavior, and the unique `.pristine/` records. Do not merge either branch automatically.

## CI investigation — oracle harness contract mismatch — 2026-12-26

- Parent control-center branch run `52019555003` failed in `Root DSP oracle tests`; the control-center inline JavaScript and module syntax checks passed.
- The failing imports were `computeDC` from `src/test-dc-blocker.mjs` and `hasNaNOrInf` from `src/test-foundations.mjs`; neither export existed in `src/oracle-harness.mjs` at the tested parent commit.
- Separate stacked task PR #11 adds both helpers and regression assertions without changing DSP algorithms or thresholds. On task commit `d13ab94ab6cfe139a97a19b15970ff3ed7bb1837811db1308fbff4ccc6dc3628`, GitHub Actions run `52019741202` succeeded: all four root tests passed; AetherMix test step was skipped because no matching tests were present.
- PR #5 remains not green on its own head until PR #11 is reviewed and integrated into the parent workbench branch. The later PR #11 head contains only an append-only evidence event after the passing code commit; its new run was pending at last poll.
- No DSP algorithms, thresholds, or historical ledger rows were modified by the fix. No merge occurred.

- Latest parent branch recheck: run `52019882899` failed again at `Root DSP oracle tests`; Control Center and module syntax checks passed. The independent stacked fix branch passed latest run `52019932236` (job `160841683161`) on its current evidence head. Parent PR #5 remains blocked until PR #11 is reviewed and integrated into the parent workbench branch.
