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
- src/test-dc-blocker.mjs imports computeDC from src/oracle-harness.mjs and uses it to measure the arithmetic mean (DC component) of the filtered output.
- src/test-foundations.mjs imports hasNaNOrInf from src/oracle-harness.mjs to report whether the sample buffer contains a non-finite value.
- src/test-rbj-biquad.mjs and src/test-svf.mjs use computeRMS, computePeak and spectralDelta, which already exist.
- The current harness did not export computeDC or hasNaNOrInf. The tests were therefore not merely using misspelled names; the harness utility surface was incomplete.
- LOCKED IN LAW RULES.md requires an oracle-first, red/green workflow and forbids treating a source claim as verified without running its oracle.

## Contract decision
- computeDC(buf): arithmetic mean of samples; returns 0 for absent/empty buffers to match computeRMS/computePeak; returns NaN when a sample is non-finite so corruption is not hidden.
- hasNaNOrInf(buf): returns true if any sample is not finite; returns false for absent/empty buffers.
- Both helpers are read-only and do not mutate their input.
- Add a dedicated regression test covering normal Float64Array input, empty/missing input, NaN, positive/negative Infinity and non-mutation.
- Do not weaken existing DSP tests or change their expected limits.

## Local verification
Environment: Node.js v22.16.0, Linux container.
- Oracle Harness utility regression tests: PASS.
- DC Blocker test: PASS; measured DC mean 0.000096, RMS 0.070857, pure-sine tail delta -51.35 dB; invalid R rejection PASS.
- Foundations test: PASS; RMS 0.176939, peak 0.250000, non-finite flag false.
- The prior GitHub Actions run 52019418315 independently showed RBJ and SVF oracle tests PASS, while DC Blocker and Foundations failed at module instantiation because the two exports were missing.
- This local verification used an isolated temporary test workspace based on the exact source/test contents retrieved from the base commit plus the proposed helper implementation. It is not a full GitHub Actions run.

## Remaining verification
- Run all four root oracle test files together on the task branch.
- Confirm GitHub Actions after the quality workflow is available on the target branch.
- Independent review of helper semantics and test coverage.
- No license audit or browser test is claimed by this task.
