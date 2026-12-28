# Ballistics and tau finite-input verification — 2026-12-28

## Scope and baseline

- Issue: #29 — non-finite parameters accepted by ballistics and tau helpers.
- Canonical base: `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Work branch: `workbench/ballistics-tau-finite-inputs-20261228`.
- Exact source/test revision tested: `5f7b96636f62c8661a8fbdcb6d03457f8ad218e95b648adaf481a69553bddee9`.
- Runtime: Node.js v22.16.0.
- Scope: four existing DSP source/test files only; no algorithm topology, default time constants, finite-input coefficients or thresholds intentionally changed.

## Changes

1. Constructor parameters `attackTau`, `releaseTau` and `sampleRate` must be finite and strictly positive.
2. `coeffFromTau`, `alphaFromTau`, `tauFromCoeff` and `tauFromAlpha` reject non-finite, out-of-domain and numerically unrepresentable values.
3. Conversion helpers reject finite extreme inputs when IEEE-754 overflow, underflow or rounding would produce a coefficient/alpha outside (0,1) or a non-finite/non-positive inverse time constant.
4. `createBallistics().process(targetGainDb)` rejects NaN and ±Infinity before state mutation.
5. `processBallisticsBuffer` preflights every sample before processing, so an invalid later sample cannot partially advance the envelope.
6. Existing finite attack/release behavior is retained and measured by the time-to-50% fixture.

## Exact artifact identities

The following Git blob SHA-256 identities were read back from the exact branch revision. They identify the tracked content using the repository's Git blob preimage; they are not interchangeable with raw-file SHA-256 digests.

| Path | Git blob SHA-256 |
|---|---|
| `src/ballistics.mjs` | `56b030c8f1ce48d27cdbceaf2a5fdc6f656a43ac87d991dfc65eb60708b4e113` |
| `src/tau-coefficient.mjs` | `16cc08466513e6b9efca10be7901d44e773b533baee693d6d99619ca19ee449e` |
| `src/test-ballistics.mjs` | `65f1659ec8e65b583efd4b37e65bcf5f7726027b945dd0d78acc43cbbe256a14` |
| `src/test-tau-coefficient.mjs` | `f5f7dd13ab0b7fa52988e008e3c1c4e65edf5f45cd5cdbc29873ca7a4e1de3d1` |

Raw SHA-256 values are intentionally not repeated here because the evidence addendum recalculated the tracked blob identities after the alpha-endpoint correction; use the exact branch revision above as the content authority.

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
- `node src/test-tau-coefficient.mjs` — PASS; output ended `τ ↔ coefficient oracles: ALL PASS (53 rejection cases)`.
  - Finite positive tau/sample-rate rejection matrix: 20 cases.
  - Finite extreme representability and alpha-endpoint checks: 9 cases.
  - Inverse-domain/sample-rate rejection matrix: 24 cases.

Total explicit rejection/state-safety cases: 72, in addition to finite-value response and round-trip oracles.

## Verification boundary

- Targeted Node.js checks were run against the exact tracked test/source revision listed above; GitHub read-back blob identities match the evidence references.
- The full repository-wide `src/test-*.mjs` suite has **not** yet been run on this branch.
- No GitHub Actions result is claimed; the branch currently has no associated workflow runs/check-runs.
- No independent reviewer has yet replicated the tests.
- This evidence does not authorize merge or production DSP release.

## Preservation

- No changes to `main`, `ledger.jsonl`, `STATE.md`, Oracle Harness, Control Center, lookahead module, or unrelated DSP files.
- No files deleted, moved or overwritten.
- No force-push or merge.
