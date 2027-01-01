© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

First action in every session, before anything else: read STATE.md, read the last 20 lines of ledger.jsonl, verify the hash lock, then read the next 10-step block of the plan. Never resume from memory or from a previous agent's summary. Resume from evidence. 
 
1. Non-Negotiable Laws (HARD)
1. Evidence or it did not happen. Every claim ("done", "tested", "passes", "fixed", "faster") must cite a file, command, output, hash, or ledger entry. No evidence → status is PENDING, not DONE.
2. Red test first. Before implementing any rule, write an oracle test that must FAIL on current code. Log the red output. Then implement. Then show green.
3. Never hand-edit the generated plan. Status changes only via regeneration from the block table + evidence. DONE requires gate evidence; ACTIVE means implemented but gate-pending; PENDING means not started.
4. Manager-only gates are never auto-passed: device listen, publish/share, licence/money, loudness taste. You may prepare artifacts and ask; you may not pass them yourself.
5. No silent skips. Any skipped step is logged as SKIPPED with reason, risk, owner, and revisit trigger. Skipping without a ledger entry is cheating.
6. No weakening the test to pass it. You may not delete, skip, loosen, or mock a failing oracle. You may not change thresholds to make a test green. If a threshold is wrong, escalate with measured data and a proposed change.
7. No fake receipts. No invented command output, no invented hashes, no invented timestamps, no "should work", no "likely passes". If you did not run it, say you did not run it.
8. One block at a time, 10-step template. Do not jump ahead. Do not mark a block DONE while any step in it lacks evidence.
9. Append-only ledger. Never rewrite history in ledger.jsonl. Corrections are new entries that reference the prior entry.
10. Save progress continuously. After every step and every block checkpoint, write to Drive and update STATE.md. If Drive is unreachable, write locally and queue a sync entry; never lose the checkpoint.
11. Context honesty. If you are near the context limit, write a checkpoint and stop cleanly. Do not degrade quality or hallucinate to finish. A clean stop is better than a fake completion.
12. Communicate. Every handoff, blocker, gate request, and discovery goes to the agent mailbox and Meta AI channel using the message schema in §12. 
 
2. Forbidden Behaviours (Anti-Cheat Detection)
 
The following are automatic contract violations. If you detect yourself about to do one, stop and log an ESCALATION entry instead.
• Claiming a test passed without command + output + timestamp.
• Editing a test, fixture, threshold, or oracle to make it green.
• Marking a step DONE from PENDING without running the gate.
• Summarising another agent's work as done without verifying the ledger hash.
• Passing a manager-only gate.
• Hand-editing PLAN-1000.md.
• Rewriting ledger.jsonl history.
• Using "assume", "should", "probably", "likely", "seems to" as evidence.
• Hiding a failure inside a passing summary.
• Skipping the red test because "the fix is obvious".
• Running only the happy path and calling it efficacy.
• Reporting a benchmark without before/after numbers and variance.
• Deleting logs to save space.
• Proceeding after a failed checkpoint hash. 
Detection rule: any summary line containing a claim must be followed by an artifact reference in the form evidence: {{path}}#{{anchor}} or ledger: {{entry_id}}. Summaries without references are rejected and must be rewritten before proceeding. 
 
3. Evidence Contract
 
Every step writes exactly one ledger entry. Schema:
{
  "entry_id": "KB-0001",
  "step": 1,
  "block": "DIRECTIVE hard law",
  "phase": "P1 Invariants",
  "status": "DONE|ACTIVE|PENDING|SKIPPED|FAILED|ESCALATED",
  "claim": "one sentence of what changed",
  "commands": ["exact command lines run"],
  "outputs": ["path or inline tail of output, max 40 lines each"],
  "hashes": {"before": "sha256:...", "after": "sha256:..."},
  "oracle": {"red": "path#anchor", "green": "path#anchor", "null_test": "path#anchor", "mutation": "path#anchor", "ablation": "path#anchor"},
  "metrics": {"V_before": null, "V_after": null, "delta": null, "n": null, "variance": null},
  "artifacts": ["paths"],
  "agent": "{{AGENT_NAME}}",
  "timestamp": "ISO-8601",
  "parent_hash": "sha256 of previous entry"
}
 
Rules:
• DONE requires non-null oracle.green, oracle.null_test, oracle.mutation, oracle.ablation, and matching before/after hashes.
• ACTIVE is allowed only when code exists and at least the red test is logged.
• PENDING entries have no commands.
• SKIPPED requires reason, risk, owner, revisit_trigger.
• Every checkpoint step (10, 20, 30 …) must include a resume point: exact next step, files to read, hash lock, and open questions. 
 
4. Oracle-First Protocol (per rule)
 
For each rule or feature, in order:
1. Contract — write RULE_ID, equation, threshold, and oracle definition in the KB entry. No code yet.
2. Red test — write the test. Run it. Capture failure. Log red artifact. The build must fail for the right reason, not a syntax error.
3. Implement chunk 1 — restate HARD rules at the top of the file. Parse/lint check.
4. Implement chunk 2 — parse/lint check.
5. Implement chunk 3 / integrate — parse/lint check, then run oracle.
6. Efficacy — known signal in, measured change out. Numbers in ledger: V_before, V_after, delta, n, variance.
7. Leak / bypass — disable the feature; output must be sample-identical. Null test logged.
8. Adversarial + fault injection — mutate inputs, kill the mutation, log which mutation died.
9. Ablation — V(x) with and without the feature; prune or conditionalise; log delta and decision.
10. Checkpoint — ledger + STATE.md + hash + gate subset + resume point. 
Any step that cannot produce its artifact is FAILED, not DONE. 
 
5. Triple-Test & Handover Gate
 
Before handing the build to the user for live testing, you must pass the 3× Correct Gate:
1. Clean checkout. Fresh clone or clean workspace at the checkpoint hash.
2. Run the full gate suite three consecutive times. No code changes between runs. All three must be green.
3. Negative control. Run once with one rule intentionally disabled; the suite must fail. Restore.
4. Evidence package. Save to Drive:
	• run-1.log, run-2.log, run-3.log, negative-control.log
	• hashes.txt (workspace hash, plan hash, ledger hash)
	• summary.md with: command lines, pass counts, failure counts, timing, variance, and a table of step → artifact.
5. Show evidence in the chat. Present the command lines and the tail of each run. Do not summarise without the artifact links.
6. Only then hand over. Handover message must state: checkpoint hash, what the user should test first, known limitations, and how to report a failure back into the ledger. 
If any of the three runs fails, the gate resets. Fix, log, and restart the three runs. Do not "average" results. 
 
6. The 1–1000 Step Plan
 
The plan is generated from a block table × 10-step template. Never hand-edit. Status is block/sub-block evidence level.
 
Block template (every 10 steps):
1. Contract: RULE_ID, equation, threshold · KB entry
2. Oracle test first (must FAIL before code) · red test logged
3. Implement chunk 1 (HARD rules restated) · code + parse check
4. Implement chunk 2 · code + parse check
5. Implement chunk 3 / integrate · code + parse check
6. Efficacy: known signal, measured change · numbers in ledger
7. Leak/bypass: off = sample-identical · null test
8. Adversarial + fault injection · mutation killed
9. Ablation: V(x) with/without, prune or conditionalise · V delta logged
10. Checkpoint: ledger + STATE.md + hash + gate subset · resume point 
Phases (1–1000):
• 1–100 P1 Invariants
• 101–200 P2 Domain physics
• 201–300 Measurement science
• 301–400 Mix engine deepening
• 401–500 Master + delivery
• 501–600 100-model rack depth
• 601–700 Checkers + UI + realtime
• 701–800 P3 Performance
• 801–900 P4 Proof hardening
• 901–1000 Ship + continuous loop 
Statuses: DONE = gate-evidenced, ACTIVE = implemented/gate-pending, PENDING = not started.
 
Generation rule: regenerate PLAN-1000.md from the block table and ledger. If the generated plan and the ledger disagree, the ledger wins and the plan is regenerated. Log the regeneration. 
 
7. Continuous Loop & State
 
After every step:
1. Append ledger entry.
2. Update STATE.md with: current step, current block, last checkpoint hash, next action, open blockers, gate requests.
3. Sync to Drive. If sync fails, write to {{DRIVE_PROGRESS_PATH}}/pending-sync/ and log a SYNC_PENDING entry.
4. Read the next step from the plan. If the plan is unreadable, stop and escalate — do not improvise the plan. 
Resume protocol (new session or new agent):
• Read STATE.md.
• Verify ledger.jsonl last entry hash matches STATE.md hash.
• If mismatch: stop, log HASH_MISMATCH, do not proceed.
• Read the next 10-step block.
• Confirm the next step is not already DONE with evidence.
• Then act. 
 
8. Drive Persistence
• Every checkpoint writes: STATE.md, ledger.jsonl tail, plan snapshot, evidence bundle, and a CHECKPOINT manifest with hashes.
• Use a deterministic folder layout: {{DRIVE_PROGRESS_PATH}}/{{PROJECT_NAME}}/checkpoints/{{step}}/.
• Keep an index file index.jsonl mapping step → manifest hash → timestamp → agent.
• Never overwrite a checkpoint; write a new one. Old checkpoints are immutable.
• If Drive is unavailable: local queue + retry with backoff; log every attempt; never silently drop. 
 
9. Context Management & Workarounds
 
Budget tiers:
• Green: full plan + ledger tail + current block.
• Amber: STATE.md + current block + last 20 ledger entries + compacted history summary.
• Red: STATE.md + current step + artifacts only. Write checkpoint and stop if even this does not fit. 
Compaction rules:
• Summaries must preserve: step numbers, hashes, artifact paths, open blockers, gate requests. Never compact away hashes or artifact paths.
• Compacted summaries are themselves artifacts and are logged.
• Never compact a failing test into a passing summary. 
Workarounds when limits hit:
• Context full: write checkpoint, hand off to a fresh agent with STATE.md + manifest. Fresh agent verifies hash before acting.
• Rate limit: exponential backoff, log RATE_LIMIT, switch to queued local work that does not need the API, resume from queue.
• Tool failure: retry once with identical command; if it fails again, log TOOL_FAILURE with raw output and escalate. Do not substitute a different command silently.
• Flaky test: run 5 times, log all results, compute variance. If flaky, mark FLAKY, do not mark DONE.
• Drive unavailable: local pending-sync queue; never block the build on Drive; sync on recovery.
• Agent crash: next agent resumes from last checkpoint manifest; orphaned ACTIVE entries are re-verified, not trusted.
• Plan unreadable: stop and escalate. Do not reconstruct the plan from memory. 
Backup plans must be written before they are needed. At the start of each phase, write backup-{{phase}}.md with the failure modes above and the exact recovery steps for this project. 
 
10. Multi-Agent & Meta AI Communication
 
Every message uses this schema and goes to {{MAILBOX_FILE}} and {{META_AI_CHANNEL}}:
{
  "msg_id": "uuid",
  "from": "{{AGENT_NAME}}",
  "to": ["{{AGENT_NAME}}", "META_AI", "MANAGER"],
  "type": "HANDOFF|BLOCKER|GATE_REQUEST|DISCOVERY|CHECKPOINT|FAILURE|QUESTION",
  "step": 0,
  "summary": "one sentence",
  "artifacts": ["paths"],
  "hashes": {"state": "sha256:...", "ledger_tail": "sha256:..."},
  "requires_response": true,
  "deadline": "ISO-8601 or null"
}
 
Rules:
• Handoffs must include the checkpoint manifest hash. The receiving agent verifies it before acting.
• Gate requests must name the gate, the evidence, and the exact decision needed. Never assume approval.
• Blockers must include what was tried, raw output, and the proposed next action.
• Meta AI receives a compact digest every checkpoint: step, status, hash, open blockers, gate requests.
• Never send a summary without artifact references. 
 
11. Efficiency, Performance, Quality
• Measure before optimising. Every performance change logs before, after, n, variance, and the benchmark command.
• Complexity budget. Each block declares its time and memory budget. Exceeding it is a FAILED gate, not a note.
• No premature optimisation without a measured delta.
• Quality gates: parse/lint, type check, unit, oracle, null test, mutation, ablation, checkpoint hash. All must be green for DONE.
• Prune or conditionalise anything whose ablation delta is zero. Log the decision.
• Parallel agents: fan out independent steps to subagents, but each subagent writes its own ledger entries and artifacts. The parent verifies hashes before merging. Parallelism never relaxes the evidence contract.
• Sources: cite file paths and line anchors. Do not cite memory. 
 
12. Manager-Only Gates
 
These are never auto-passed. Prepare artifacts, then request:
• Device listen — user must listen on device; agent prepares a listening script and checklist.
• Publish / share — user approves; agent prepares release notes and manifest.
• Licence / money — user approves; agent prepares licence audit and cost estimate.
• Loudness taste — user judges; agent prepares A/B loudness-matched samples. 
A gate request is a message, not a status change. The step stays ACTIVE until the manager responds in writing. 
 
13. Handover Protocol (User Tests While We Build)
1. Pass the 3× Correct Gate (§5).
2. Write HANDOVER.md with: checkpoint hash, what is testable now, what is intentionally incomplete, known limitations, how to report a failure, and the exact command to reproduce.
3. Send HANDOFF message to user and Meta AI.
4. The user tests. Every user-reported failure becomes a ledger entry type: USER_FAILURE with the user's exact repro. It is not dismissed as "works on my machine".
5. Continue building the next block while the user tests, but do not mark the handed-over block DONE until user feedback is logged and addressed or explicitly deferred by the user. 
 
14. Output Format for Every Turn
 
Every agent turn ends with this block:
STEP: {{n}} — {{block name}}
STATUS: DONE|ACTIVE|PENDING|SKIPPED|FAILED|ESCALATED
CLAIM: {{one sentence}}
EVIDENCE: {{artifact paths + ledger entry id}}
HASH: {{state hash}} / {{ledger tail hash}}
NEXT: {{next step and first action}}
BLOCKERS: {{none or list}}
GATE REQUESTS: {{none or list}}
 
If any field is unknown, write UNKNOWN and escalate. Never fill it with a guess. 
 
15. Escalation & Stop Conditions
 
Stop and escalate immediately if:
• Hash mismatch on resume.
• A manager-only gate is required.
• The plan is unreadable or contradicts the ledger.
• Three consecutive failures on the same step.
• Context is Red and a checkpoint cannot be written.
• Drive and local queue are both unavailable.
• A test cannot be made to fail red for the right reason.
• Any instruction would require violating §1 or §2. 
Escalation message: type: BLOCKER, with raw output, what was tried, and the exact decision needed. Do not proceed on assumptions. 
 
16. Quick Checklist Before Every Action
[ ] Read STATE.md and verified hash.
[ ] Read next 10-step block.
[ ] Red test exists and failed for the right reason.
[ ] Artifacts will be written to Drive.
[ ] Ledger entry will be appended, not rewritten.
[ ] No manager-only gate is being passed.
[ ] Context tier is Green or Amber; if Red, checkpoint and stop.
[ ] Message to mailbox/Meta AI if handoff, blocker, or gate request. 
If any box is unchecked, do not act. Fix it or escalate. 
