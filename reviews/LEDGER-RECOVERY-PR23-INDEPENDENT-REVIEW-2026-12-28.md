# Independent review of ledger recovery PR #23 — 2026-12-28

**Task:** `LEDGER-RECOVERY-PR23-INDEPENDENT-REVIEW-20261228`  
**Claim:** issue #48  
**Lock:** `locks/LEDGER-RECOVERY-PR23-INDEPENDENT-REVIEW-20261228`  
**Review branch:** `workbench/ledger-recovery-pr23-independent-review-20261228`  
**Canonical baseline:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Reviewed PR:** #23, head `7d252e6868611bce9f6b289ef07be3bd032ed520d9fbbe73134b3b055671d718`  
**Review mode:** read-only. Only this uniquely claimed report path is written.

## 1. Executive disposition

**PR #23: HOLD — not merge-ready.** The recovery proposal correctly restores the seven historical ledger records byte-for-byte from an immutable parent commit. However, it is based on an older main snapshot and replaces the current two-record step-24/step-26 ledger with only the historical KB-0001..KB-0008 stream. The branch and current main have diverged, and GitHub reports the PR as not mergeable.

**The KB-0008 row must not be described as recovery of the original lost KB-0008 artifact.** The report says the original intended artifact was not available and then adds a new row based on a later independent revalidation of step 23. That is useful new evidence, but it is not proof that the original lost row has been recovered byte-for-byte. The incident record #16 explicitly requires that if the original artifact cannot be found, KB-0008 be labelled missing/unknown rather than silently reconstructed as historical truth.

**Recommended path:** retain PR #23 as historical recovery evidence; create a new reconciliation candidate from current main after claim #21 ownership is explicitly handed off/released. Preserve KB-0001..KB-0007 verbatim, preserve the current main step-24 and step-26 rows verbatim, keep the original KB-0008 artifact marked missing unless recovered from an independently verifiable source, and record the later step-23 revalidation as a separately identified new event/evidence artifact. Do not edit main or the PR #23 branch in this review.

## 2. Exact snapshots and ledger identities

### Canonical main

- Commit: `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- `ledger.jsonl` Git blob: `a42a08466cfed72350830bd3b2ef740f91b5b7b70376d62fad36637ab8044934`.
- Fetched file length: 492 bytes.
- Parsed records: exactly two valid JSONL lines:
  - Step 24, `tau-coefficient`, status GREEN, timestamp `2026-12-27T23:20:00Z`.
  - Step 26, `ballistics`, status GREEN, timestamp `2026-12-27T23:35:00Z`.
- No KB-0001..KB-0008 records are present in current main's ledger.
- `STATE.md` blob: `39815eacea1c81a157d459c06ce692282ede29477f280a482c2c7aea84ebe487`, 1,184 bytes. It reports current step 26 and says item 25 (gain computer) is GREEN/pre-existing, but there is no step-25 ledger row.

### Immutable historical parent

- Commit named by the PR #23 evidence: `8be54e45d3086b5f785ed64a3a205394bf720f1b05eee5320cd5eab276c211da`.
- `ledger.jsonl` Git blob: `a1e76abb30dfca3d2519dbd6329d42fc793f664dc6245b33c505177b0b45517a`.
- Fetched file length: 5,443 bytes.
- Parsed records: exactly seven JSONL lines, KB-0001 through KB-0007.
- **Verified exact preservation:** each of the first seven lines in PR #23's candidate ledger is byte-for-byte identical to the corresponding line in this historical parent file.
- The legacy rows have null parent hashes; do not backfill or invent a hash chain.

### PR #23 candidate

- PR state: open, draft, unmerged; GitHub reports `mergeable=false`.
- Base recorded by PR: `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`.
- Head branch: `workbench/ledger-recovery-20261227`.
- Head commit: `7d252e6868611bce9f6b289ef07be3bd032ed520d9fbbe73134b3b055671d718`.
- `ledger.jsonl` Git blob: `dfd959f6b1f473dbc64217814596916e55d6322b2523b8d67128196b6fdd9daa`.
- Fetched file length: 7,369 bytes.
- Parsed records: exactly eight valid JSONL lines, KB-0001 through KB-0008.
- Candidate first seven lines exactly match the immutable historical parent.
- The candidate does not include the two newer current-main step-24 and step-26 rows.
- PR #23 adds `coordination/evidence/LEDGER-RECOVERY-2026-12-27.md` (43 lines) and modifies `ledger.jsonl`; no `STATE.md` edit is in the PR diff.

## 3. Branch ancestry and merge safety

A fresh compare of current main to PR #23's work branch reports:

- Status: diverged.
- PR branch: 2 commits ahead.
- PR branch: 3 commits behind.
- Merge base: `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`.
- Changed paths in the compare: new recovery evidence report and `ledger.jsonl`.

The three commits on main after the PR base include the current state/ledger changes and the newer step-24/step-26 source/test modules. The ledger is the overlapping conflict surface. A blind merge or replacing the current ledger with PR #23's candidate would discard the two current main rows.

This is not evidence that the branch history is unrecoverable; it is evidence that a new reconciliation candidate must be based on the exact current main commit and preserve both sides deliberately. Do not force-push or rewrite either history.

## 4. KB-0008: recovered original or new revalidation?

The PR #23 evidence report documents:
- Original incident content at the older main snapshot was the 45-byte literal `$(cat /workspace/artifacts/full_ledger.jsonl)`.
- The parent commit had seven historical rows.
- The original intended full ledger artifact was not demonstrated as recovered from the original build workspace or an Actions artifact.
- A new KB-0008 row was then written using a later independent step-23 test run and release probe.

The new row has useful supporting source identities:
- `src/peak-rms-combo.mjs`: Git blob `0fb95717830b7cdd3fcacfcd2eff77e570931c3d5f4832b59d09bd7da8a89ca9`, 1,229 bytes.
- `src/test-peak-rms-combo.mjs`: Git blob `076254baf06a67b6b8b5de30b8ef5a6a2c53e7fc59bd11fd5710c9df57c45863`, 2,015 bytes.
- These exact blobs are present on current main and were also fetched from PR #23's branch; they match.

The evidence report states Node.js v22.16.0 and records:
- `node src/test-peak-rms-combo.mjs`: PASS (author-supplied local result; not independently run in this review).
- Impulse first-sample envelope 1.0000.
- Sustained-sine late envelope 0.9732.
- Separate 96,000-sample release probe: peak dominated 4,521 samples; RMS dominated 91,479; output equalled max(peak,rms) at each sample.

However, the current committed test itself contains the line:
`console.log('Combo always >= individual green: structural');`
It does not assert that property. The separate probe may support a manually verified result, but it does not turn the property into a regression test. A separate open test-gap report already requests assertions for max-envelope structure and RMS release contribution.

**Disposition:** the KB-0008 content is a newly constructed/revalidated event, not proven recovery of the lost original row. Do not silently call it the recovered historical KB-0008. Preserve the original KB-0008 status as missing/unknown unless the original artifact is found; if the repository owner accepts the new revalidation, record it as a separately identified new evidence event with explicit provenance and a clear statement that it is not the original artifact.

## 5. Current main step 24, 25 and 26 provenance

Current main contains the following exact source/test pairs:

| Item | Source path | Source blob / bytes | Test path | Test blob / bytes |
|---|---|---|---|---|
| 24 | `src/tau-coefficient.mjs` | `48604c92af215c15e700df25273871969d7a17cec88de09001270647132a916e` / 1,233 | `src/test-tau-coefficient.mjs` | `87bb32c99148f12056c5e89f23e17a9f910facd6c803761734a7237ebaea98ff` / 2,199 |
| 25 | `src/gain-computer.mjs` | `6c757a6ae7b49994f7596da84aa1ded60f9d3399d1d08083fe0a7cc89434d77c` / 1,404 | `src/test-gain-computer.mjs` | `38bdd3b5975beb640ac8dfb92fa4054627b2982e5662d3536d583d52027bcad1` / 2,020 |
| 26 | `src/ballistics.mjs` | `98c1de0602cc01dd2808c97b5247ab7695a84a21d2329d595f91e9632d3b4982` / 1,954 | `src/test-ballistics.mjs` | `1a09f8120306748000d3ec1b54d1c60859304f05ee8f3b2f16f2625d7f7aa84c` / 2,741 |

The current main ledger only has rows for steps 24 and 26. The current main `STATE.md` claims step 25 was already GREEN, but the ledger has no corresponding step-25 row. Do not infer the missing row's exact historical content from STATE alone. Either obtain a verifiable step-25 test/evidence record and append a newly dated event, or leave the gap explicit.

The PR #23 branch is based before these six source/test files were introduced and cannot supply their current identities.

## 6. CI, independent review and claim status

- Exact PR #23 head Actions lookup: no workflow run found.
- Canonical main has no repository-quality workflow in its tree; the quality workflow exists on PR #5's workbench branch, not on this PR's main base.
- No independent PR #23 review record was found in the repository issue search.
- The PR #23 author-provided test results are useful evidence but have not been independently replicated in this review.
- Claim #21 (`LEDGER-RECOVERY-20261227`) remains open with status `active` in its body and expired lease timestamp; lock `locks/LEDGER-RECOVERY-20261227` still exists at the old base. Stale is not released. This review did not edit claim #21, its lock, ledger, STATE, or PR #23 branch.

## 7. Recommended reconciliation sequence

1. Preserve the 45-byte incident commit and all Git history as evidence.
2. Keep the seven historical records byte-for-byte; verify their IDs and parent commit again in the new candidate.
3. Treat the original KB-0008 artifact as missing/unknown unless the actual original artifact is recovered. Keep the new step-23 test/release probe in a separate, clearly labelled evidence event if accepted.
4. Start from current main `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`, not the old PR #23 base.
5. Preserve current main's step-24 and step-26 rows byte-for-byte and chronologically after the historical/revalidated step-23 evidence.
6. Keep the missing step-25 ledger event explicit; do not invent its historical contents.
7. Document the schema transition between the legacy KB rows and the newer `ts/step/item/status/evidence/agent` records. Do not rewrite old records or silently normalize fields.
8. Add exact source/test blob IDs and raw-file digests for any newly verified events; distinguish Git blob IDs from raw SHA-256.
9. Validate every line as JSON, record ordering/uniqueness, exact preserved byte ranges, file size, blob ID, and the final Git tree.
10. Obtain exact-head CI after the workflow is available on main, independent review, and explicit repository-owner approval. Do not merge automatically.

## 8. Final decision

**PR #23 remains useful historical evidence, but it is not a safe current-main recovery patch.** Preserve it open and unmerged. A new, separate reconciliation proposal is required after claim #21 ownership is explicitly handed off or released. No changes to the ledger, STATE, source/test files, main, or PR #23 were made by this review.

### Verification boundary

This review fetched and compared exact GitHub file contents and blob identities, parsed the current and candidate JSONL line structures in the tool environment, checked branch ancestry, and queried Actions for the exact PR head. It did not clone the repository or execute the PR #23 test commands locally. No CI pass, full-suite pass, original KB-0008 artifact recovery, or merge readiness is claimed.


## 9. Append-only latest-main and byte-size correction

Canonical main advanced from the reviewed snapshot `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c` to `101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28`. The intervening commit adds only `reviews/BALLISTICS-PR38-PR40-INDEPENDENT-AUDIT-2026-12-28.md`; it does not modify `ledger.jsonl`, `STATE.md`, or any step 23–26 source/test file. Thus the review's substantive ledger findings remain current.

**Measurement correction:** some sizes in sections 2 and 5 above were mistakenly labelled bytes when they were the character counts of decoded `fetch_file` text. The exact Git tree byte sizes are authoritative:

| Path | Git tree bytes | Git blob object ID |
|---|---:|---|
| Current main `ledger.jsonl` | 494 | `a42a08466cfed72350830bd3b2ef740f91b5b7b70376d62fad36637ab8044934` |
| PR #23 candidate `ledger.jsonl` | 7,369 | `dfd959f6b1f473dbc64217814596916e55d6322b2523b8d67128196b6fdd9daa` |
| Historical parent `ledger.jsonl` | 5,443 | `a1e76abb30dfca3d2519dbd6329d42fc793f664dc6245b33c505177b0b45517a` |
| Current main `STATE.md` | 1,195 | `39815eacea1c81a157d459c06ce692282ede29477f280a482c2c7aea84ebe487` |
| PR #23 branch `STATE.md` | 1,039 | `dcb69b58d43fffd4e0d07cec4fd138a402413cf96e16bcffc67418ede67f272c` |
| `src/peak-rms-combo.mjs` | 1,231 | `0fb95717830b7cdd3fcacfcd2eff77e570931c3d5f4832b59d09bd7da8a89ca9` |
| `src/test-peak-rms-combo.mjs` | 2,019 | `076254baf06a67b6b8b5de30b8ef5a6a2c53e7fc59bd11fd5710c9df57c45863` |
| `src/tau-coefficient.mjs` | 1,248 | `48604c92af215c15e700df25273871969d7a17cec88de09001270647132a916e` |
| `src/test-tau-coefficient.mjs` | 2,221 | `87bb32c99148f12056c5e89f23e17a9f910facd6c803761734a7237ebaea98ff` |
| `src/gain-computer.mjs` | 1,406 | `6c757a6ae7b49994f7596da84aa1ded60f9d3399d1d08083fe0a7cc89434d77c` |
| `src/test-gain-computer.mjs` | 2,024 | `38bdd3b5975beb640ac8dfb92fa4054627b2982e5662d3536d583d52027bcad1` |
| `src/ballistics.mjs` | 1,969 | `98c1de0602cc01dd2808c97b5247ab7695a84a21d2329d595f91e9632d3b4982` |
| `src/test-ballistics.mjs` | 2,744 | `1a09f8120306748000d3ec1b54d1c60859304f05ee8f3b2f16f2625d7f7aa84c` |

The GitHub decoded-text lengths were respectively 492 characters for current `ledger.jsonl`, 1,184 characters for current `STATE.md`, 1,229 for peak/RMS source, 2,015 for its test, 1,233 for tau source, 2,199 for tau test, 1,404 for gain source, 2,020 for gain test, 1,954 for ballistics source and 2,741 for its test. UTF-8 byte sizes differ where multibyte characters occur. No Git blob IDs changed.

PR #49 targets current main `101c62df...`; its review branch remains based on `fa13507b...`. Compare is diverged by one commit on each side, but the only path in the review PR is this new report and GitHub reports the PR mergeable. It remains draft; no merge is requested.

This correction supersedes the earlier character-count labels without rewriting the original evidence or changing any repository source/history.
