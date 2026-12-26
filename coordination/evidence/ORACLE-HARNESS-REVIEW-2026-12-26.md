# Oracle Harness contract review — 2026-12-26

## Task and provenance
- Task ID: ORACLE-HARNESS-CONTRACT-20261226
- Related defect: GitHub issue #6
- Claim: GitHub issue #9
- Atomic lock: locks/ORACLE-HARNESS-CONTRACT-20261226
- Work branch: workbench/oracle-harness-contract-20261226
- Base commit: ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0
- No main-branch changes.

## Source-contract inspection
- src/test-dc-blocker.mjs imports computeDC from src/oracle-harness.mjs and uses it to measure the arithmetic mean (DC component) of filtered output.
- src/test-foundations.mjs imports hasNaNOrInf from src/oracle-harness.mjs to report whether the sample buffer contains non-finite values.
- src/test-rbj-biquad.mjs and src/test-svf.mjs use computeRMS, computePeak and spectralDelta, which already exist.
- The harness API was incomplete relative to existing test imports. The imports are intentional diagnostics, not stale names.

## Contract decision
- computeDC(buf): arithmetic mean; absent/empty buffers return 0, matching computeRMS/computePeak. Non-finite values propagate naturally under IEEE 754 (NaN remains NaN; ±Infinity remain ±Infinity; +Infinity plus -Infinity yields NaN).
- hasNaNOrInf(buf): true if any sample is not finite; false for absent/empty buffers.
- Callers should pair computeDC with hasNaNOrInf when validating audio; the metric does not silently sanitize invalid samples.
- Both helpers are read-only and do not mutate their input.
- A dedicated regression test covers finite Float64Array input, non-mutation, empty/missing input, NaN and positive/negative Infinity.
- Existing DSP tests and their thresholds remain unchanged.

## Independent comparison
- A second branch proposed the same arithmetic-mean / non-finite detection contract and obtained a successful CI run (52019741202) for all four existing root DSP oracles.
- Its task was explicitly marked BLOCKED_DUPLICATE because issue #9 already owned the source paths; its branch and PR history are preserved, not merged.
- The canonical task branch retains a separate dedicated regression test and uses the independently CI-validated semantics. The other branch's CI run is supporting comparative evidence, not a CI result for this branch.

## Local verification
Environment: Node.js v22.16.0, Linux container.
- Oracle Harness utility regression tests: PASS.
- DC Blocker test: PASS; measured DC mean 0.000096, RMS 0.070857, pure-sine tail delta -51.35 dB; invalid R rejection PASS.
- Foundations test: PASS; RMS 0.176939, peak 0.250000, non-finite flag false.
- The separate CI run 52019741202 ran on Ubuntu 26.04.1 / Node v24.24.0 and passed all four existing root tests: DC Blocker, Foundations, RBJ Biquad and SVF. This is not a run on this branch.
- This branch has not yet had its own GitHub Actions run.

## Remaining verification
- Open an isolated PR and obtain CI on this exact branch after the quality workflow is available in the target branch.
- Independent review of helper semantics and test coverage.
- No license audit or browser test is claimed by this task.
