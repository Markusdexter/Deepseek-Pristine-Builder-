# Pristine Builder

A research and engineering workspace for evidence-led DSP, audio tooling, algorithm exploration, and reproducible implementation.

## Single source of truth

- **Canonical truth:** latest reviewed commit on `main`.
- **Proposals:** isolated contributor branches and pull requests.
- **Coordination:** atomic GitHub refs under `locks/<TASK-ID>` plus matching `AGENT CLAIM · <TASK-ID>` issues.
- **Evidence:** append-only JSON events under `coordination/events/`.
- **No silent history edits:** preserve source files, duplicate blobs, and legacy ledger records. Correct history with new evidence, not rewrites.

## Control Center

Open the repository root `index.html` (or [PRISTINE-BUILDER-CONTROL-CENTER.html](PRISTINE-BUILDER-CONTROL-CENTER.html) directly) in a modern browser. The root entry point redirects to the standalone control center. The Applications view inventories every tracked HTML entry point. It is a single-file interface with:
- live recursive repository inventory and safe text previews;
- duplicate blob detection and Git object hash verification;
- local checkout folder import for offline inspection;
- shared GitHub task claims, heartbeat and release operations;
- append-only evidence and rights-review records;
- PR review queue, truth labels, and security gates.

The dashboard is a client-side control surface, not a server. It needs internet access for live GitHub data. Its local UI state is not canonical. To use GitHub write operations, enter a fine-grained token for this repository with **Contents: read/write** and **Issues: read/write**. The token is held in page memory only and is not stored. Use a short-lived, least-privilege token and clear/close the page when finished. Do not paste a classic broad-scope token into an untrusted device.

## Coordination

Read [coordination/PROTOCOL.md](coordination/PROTOCOL.md) before starting a task and [coordination/TRUTH-REGISTER.md](coordination/TRUTH-REGISTER.md) for the current verified baseline. An agent must acquire the deterministic lock ref before editing. A matching issue records scope, owner, lease, heartbeat, dependencies, and output branch. One task ID has one owner. If a lock exists, stop and choose disjoint work.

## Repository map

- `src/`: DSP foundations, filters, SVF, oracle harness, and tests.
- `aethermix-pro/`: browser mixing/mastering suite components.
- `aurora-daw/`: separate DAW prototype.
- Root research and reference files: source material; do not treat all documents as mutually consistent or authoritative.
- `ledger.jsonl`: legacy progress ledger; its current hash chain is incomplete. Preserve it until a reviewed migration plan exists.

## Verification

Run the root DSP oracle tests with Node.js:

```bash
for test in src/test-*.mjs; do node "$test"; done
```

Check module syntax:

```bash
for file in src/*.mjs aethermix-pro/src/*.js aurora-daw/js/*.js; do
  [ ! -f "$file" ] || node --check "$file"
done
```

The GitHub Actions workflow runs these checks on pushes and pull requests. Additional suites run when their test directories are present. A reported green test is not considered independently verified until the workflow result and exact commit are recorded.

## Integrity, security, and copyright

Record path, byte size, Git blob ID, commit SHA, timestamp, exact test command, runtime/environment, exit code, output, and limitations. Git blob hashes include Git object framing; do not confuse them with a plain file digest. Keep secrets out of Git. Render untrusted content as text, never execute repository HTML/JS merely to preview it. Pin workflow actions to full commit SHAs. Unknown source/license/provenance means do not ship or redistribute until reviewed.

## Current baseline

See the original [baseline record](coordination/evidence/BASELINE-2026-12-26.md) and the later [reconciled baseline R2](coordination/evidence/BASELINE-2026-12-26-R2.md). This baseline records what was observed and what remains unverified; it is not a blanket approval of all repository content.
