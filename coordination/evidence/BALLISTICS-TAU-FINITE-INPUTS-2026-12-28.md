# Ballistics and tau finite-input verification — 2026-12-28

## Scope and baseline

- Issue: #29 — non-finite parameters accepted by ballistics and tau helpers.
- Canonical base: `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Work branch: `workbench/ballistics-tau-finite-inputs-20261228`.
- Exact source revision tested: `eaf0bb62c737adeea85b0549064835de7150c452338439fb28a8052691ee1510`.
- Runtime: Node.js v22.16.0.
- Scope: four existing DSP source/test files only; no algorithm topology, default time constants, finite-input coefficients or thresholds intentionally changed.

## Changes

1. Constructor parameters `attackTau`, `releaseTau` and `sampleRate` must be finite and strictly positive.
2. `coeffFromTau`, `tauFromCoeff` and `tauFromAlpha` reject non-finite and out-of-domain values.
3. Conversion helpers reject finite extreme inputs when IEEE-754 overflow, underflow or rounding would produce a coefficient outside (0,1) or a non-finite/non-positive tau.
4. `createBallistics().process(targetGainDb)` rejects NaN and ±Infinity before state mutation.
5. `processBallisticsBuffer` preflights every sample before processing, so an invalid later sample cannot partially advance the envelope.
6. Existing finite attack/release behavior is retained and measured by the existing time-to-50% fixture.

## Exact artifact identities

Raw SHA-256 is distinct from the repository's SHA-256 Git blob identity.

| Path | Bytes | Raw SHA-256 | Git blob SHA-256 |
|---|---:|---|---|
| `src/ballistics.mjs` | 2891 | `11e52d67e597c7ea026ceac55e697c2340bbbf1eda539714e93c469f17878767` | `56b030c8f1ce48d27cdbceaf2a5fdc6f656a43ac87d991dfc65eb60708b4e113` |
| `src/tau-coefficient.mjs` | 2497 | `22012f8d236a77f7539588f8f289e49fa9b7631d38e91a5fd3e71371e4ac1d37` | `0f42d40d206012a9283c6c65bb2690bab20e829377d22024c782898b5b87df6f` |
| `src/test-ballistics.mjs` | 3795 | `32272cb8dfe5d0daf086e8015668af54304c7579b9f770955c8f809041627b4d` | `65f1659ec8e65b583efd4b37e65bcf5f7726027b945dd0d78acc43cbbe256a14` |
| `src/test-tau-coefficient.mjs` | 3556 | `343892e619c7f8ec89cd67251fc0fecb18fae75f8011cbd6c34c0301f0cb88ac` | `9ddc94cf9c4c74b37692b499bd30d08001304ce6042c700cf9e4d73dd7725d7c` |

The Git blob identities above were independently recomputed from the exact locally tested bytes using the SHA-256 Git blob preimage (`blob <byte-length>\0<content>`) and match the GitHub read-back blob IDs.

## Commands and results

- `node --check src/ballistics.mjs` — PASS.
- `node --check src/tau-coefficient.mjs` — PASS.
- `node --check src/test-ballistics.mjs` — PASS.
- `node --check src/test-tau-coefficient.mjs` — PASS.
- `node src/test-ballistics.mjs` — PASS; output ended `Ballistics oracles: ALL PASS`.
  - Attack to 50%: 3.5 ms.
  - Release to 50% recovery: 104.0 ms.
  - Constructor invalid-input matrix: 15 cases.
  - Scalar target state-preservation matrix: 3 cases.
  - Invalid-block preflight/state-preservation check: 1 case.
- `node src/test-tau-coefficient.mjs` — PASS; output ended `τ ↔ coefficient oracles: ALL PASS`.
  - Finite positive tau/sample-rate rejection matrix: 20 cases.
  - Extreme finite representability checks: 5 cases.
  - Inverse-domain/sample-rate rejection matrix: 24 cases.

Total explicit rejection/state-safety cases: 68, in addition to the finite-value response and round-trip oracles.

## Verification boundary

- These are local Node.js results for the exact bytes whose Git blob identities match the GitHub branch read-back.
- The full repository-wide `src/test-*.mjs` suite has **not** yet been run on this branch.
- No GitHub Actions result is claimed. At the canonical base revision, the repository-quality workflow is not present on `main`; the earlier workflow exists only on a separate proposal branch.
- No independent reviewer has yet replicated the tests.
- This evidence does not authorize merge or production DSP release.

## Preservation

- No changes to `main`, `ledger.jsonl`, `STATE.md`, Oracle Harness, Control Center, lookahead module, or unrelated DSP files.
- No files deleted, moved or overwritten.
- No force-push or merge.
