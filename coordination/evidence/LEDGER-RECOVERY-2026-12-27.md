# Ledger integrity incident and recovery — 2026-12-27

## Incident

- Canonical branch at discovery: `main`
- Observed head: `e86931d1d86c23dd871953a93ab11dacbd1cf6bc7686ab5e6cd128f114e469a3`
- Parent commit: `8be54e45d3086b5f785ed64a3a205394bf720f1b05eee5320cd5eab276c211da`
- Current `ledger.jsonl` blob at incident head: `3989ce2fe1cf521ed6a9f3219bfe70d0db9875b0315da9959852be5dcf1bdf04`, 45 bytes.
- Exact current content: `$(cat /workspace/artifacts/full_ledger.jsonl)`.
- The commit patch shows seven JSONL records removed and one 45-byte literal line added. The commit message says “append ledger entry KB-0008 for step 23 Peak+RMS combo green”; the resulting file does not contain a KB-0008 JSON record.

## Recovery source and preservation

The immediately preceding parent commit contains the seven historical records:
- Parent ledger Git blob SHA-256: `a1e76abb30dfca3d2519dbd6329d42fc793f664dc6245b33c505177b0b45517a`.
- Size: 5,443 bytes.
- Records: exactly KB-0001 through KB-0007.
- Each recovered line was parsed as JSON and its entry_id sequence validated before restoration.
- The seven historical lines are restored verbatim; no old fields or null parent hashes were rewritten.

## KB-0008 evidence

Current step-23 source identity:
- Previous `src/peak-rms-combo.mjs` blob: `4a6d41813ad0558661ddfae05c91b161bd7fa39b9e4b4f4637196e9b2d6c51fd`.
- Current `src/peak-rms-combo.mjs` blob: `0fb95717830b7cdd3fcacfcd2eff77e570931c3d5f4832b59d09bd7da8a89ca9`.
- Test blob: `076254baf06a67b6b8b5de30b8ef5a6a2c53e7fc59bd11fd5710c9df57c45863`.

Environment: Node.js v22.16.0, Linux x86_64.
- `node src/test-peak-rms-combo.mjs`: PASS.
- Impulse first-sample envelope: 1.0000.
- Sustained 440 Hz sine late envelope: 0.9732.
- Negative peakTau rejection: PASS.
- Separate 2-second impulse-release probe (48 kHz, peakTau=0.02 s, rmsTau=0.1 s): peak dominated 4,521 samples; RMS dominated 91,479 samples; combined envelope equalled max(peak,rms) at every sample. Final peak=3.723953074145401e-44; final RMS=6.553256729894936e-7.

The new KB-0008 row records the test run and source/test Git blob IDs. It intentionally retains `parent_hash: null`: the legacy ledger is unchained and this recovery does not invent a hash chain. The recovery itself is identified by this report and the reviewed Git commit.

## Boundaries

- This PR restores ledger history from Git and appends the new independently checked step-23 record.
- It does not alter `STATE.md`, DSP implementation, test code, or any Dropbox original.
- The historical ledger's pre-existing null parent hashes remain unchanged.
- The recovery is a proposal until reviewed and merged into main.
- Main's latest step 23 status remains reported by STATE.md; the local run independently verifies the current step-23 test only, not the whole DSP suite.
