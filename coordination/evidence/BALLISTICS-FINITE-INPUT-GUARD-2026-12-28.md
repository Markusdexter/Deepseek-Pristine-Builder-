# Ballistics finite-input guard — evidence report

**Status:** implementation and local verification complete; GitHub CI and independent review pending.  
**Task claim:** issue #33 (`BALLISTICS-FINITE-INPUT-GUARD-20261228`).  
**Related defect:** issue #29.  
**Canonical base:** `main` at `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.  
**Lock:** `locks/BALLISTICS-FINITE-INPUT-GUARD-20261228`, created before the claim and resolved back to the exact base SHA.  
**Work branch:** `workbench/ballistics-finite-input-guard-20261228`, independently resolved to the exact same base SHA before edits.

## Finding and change

The prior guards used comparisons such as `tau <= 0`. JavaScript comparisons with `NaN` are false, so `NaN` passed the checks; positive infinity also passed. This could create `NaN` coefficients or a coefficient of exactly 1, which makes the envelope unable to move. A non-finite target gain could then poison `currentGainDb`.

The patch:

- Requires finite, positive attack/release time constants and sample rate.
- Requires finite coefficients and alpha values strictly inside `(0, 1)`.
- Rejects finite inputs whose derived coefficient rounds to 0 or 1, and rejects inverse conversions whose time constant is not representable as a finite positive number.
- Rejects non-finite `targetGainDb` before changing envelope state.
- Leaves valid finite equations and attack/release behavior unchanged.
- Adds deterministic regression coverage, including state preservation after invalid target gains.

## Exact paths and object identities

The four source/test files are the only existing tracked paths changed. All are updates, not deletions or renames.

| Path | Previous main blob | New blob SHA-256 | New UTF-8 bytes |
|---|---|---|---:|
| `src/ballistics.mjs` | `98c1de0602cc01dd2808c97b5247ab7695a84a21d2329d595f91e9632d3b4982` | `9a154c04d047034f4c36231273496609647751e3e10067012bce22be8553a054` | 2,340 |
| `src/tau-coefficient.mjs` | `48604c92af215c15e700df25273871969d7a17cec88de09001270647132a916e` | `b20313902112e4e7d0d3570063c811e0880ee16b4c306a625f9a3573d1322e92` | 2,501 |
| `src/test-ballistics.mjs` | `1a09f8120306748000d3ec1b54d1c60859304f05ee8f3b2f16f2625d7f7aa84c` | `a58f1a795e1ee741d8b9f551e2323b7455a4be693dcf8c0e4298b738a90c7deb` | 3,156 |
| `src/test-tau-coefficient.mjs` | `87bb32c99148f12056c5e89f23e17a9f910facd6c803761734a7237ebaea98ff` | `c6adf83c40289fcb02ac5be518964f034a13878f1a31c8b66e5fb603a3e65be8` | 3,255 |

New Git blob IDs were calculated locally with a SHA-256 Git object database (`git init --object-format=sha256`; `git hash-object`) and match the SHA values returned by GitHub's update responses. Final branch read-back is still required.

## Verification

Environment: Node.js `v22.16.0`.

Commands:

```sh
node --check src/ballistics.mjs
node --check src/tau-coefficient.mjs
node --check src/test-ballistics.mjs
node --check src/test-tau-coefficient.mjs
node src/test-tau-coefficient.mjs
node src/test-ballistics.mjs
node src/test-gain-computer.mjs
```

Results:

- All four syntax checks: PASS.
- `test-tau-coefficient.mjs`: ALL PASS; 36 invalid/non-representable input cases rejected, finite known-value and round-trip checks passed.
- `test-ballistics.mjs`: ALL PASS; 15 invalid constructor-parameter cases rejected, three non-finite target values rejected without changing envelope state, reset and finite processing passed.
- Attack to 50%: 3.46 ms; release to 50% recovery: 103.96 ms, retaining expected attack-faster-than-release behavior.
- Adjacent `test-gain-computer.mjs`: ALL PASS.
- Baseline reproduction: the prior `<= 0` guard accepted `NaN` attack tau and derived a `NaN` coefficient; reproduced using the pre-fix comparison logic.

## CI and integration limitations

No CI result is claimed for this patch. The canonical `main` branch does not contain the repository-quality workflow that exists on the PR #5 workbench branch. The current main Oracle Harness also lacks `computeDC` and `hasNaNOrInf`, while existing DC Blocker and Foundations tests import those names. This is a separate known integration blocker tracked by issues #18 and #9 and the active PR #13 review claim #17. This patch deliberately does not modify or work around those files. Independent review is still required.

## Safety and scope

- No edits to `main`, `STATE.md`, `ledger.jsonl`, Oracle Harness, PR #5 Control Center, or other DSP modules.
- No merges, deletions, renames, force-pushes, third-party dependencies, or external assets.
- No claim that the full root DSP suite, iOS/DAW callback performance, or CI passed.
- Remaining integration requirement: verify this patch alongside the reviewed Oracle Harness fix once that separate review and CI gate are complete.
