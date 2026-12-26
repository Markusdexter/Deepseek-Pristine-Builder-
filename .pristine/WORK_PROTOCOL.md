# Multi-Contributor Work Protocol

Version: 1.0  
Status: PROPOSED — use on the work branch; adopt as canonical only after review/merge.

## 1. Work decomposition

The coordinator turns goals into small tasks with:
- unique task ID and GitHub issue;
- owner/agent identity and reviewer;
- explicit goal and non-goals;
- exact file paths/globs owned;
- dependencies and baseline commit SHA;
- branch and isolated worktree;
- start time, heartbeat interval and lease expiry;
- acceptance tests, security/licence risks and expected evidence;
- output paths and handoff target.

A task without a bounded file scope is not ready to start.

## 2. Claim lifecycle

1. Read `.pristine/PROJECT_STATE.json`, open issues, open PRs, active claim comments and recent commits.
2. Compare requested globs against all active claims. Directory claims include descendants. If overlap is possible, do not start.
3. Publish the claim to the shared GitHub task issue before editing.
4. Use a unique branch and isolated Git worktree per agent. Never let multiple agents edit one writable worktree.
5. Heartbeat at least every 10 minutes for active work; renew a 30-minute lease. A coordinator may set a different interval for a task, but it must be explicit.
6. On completion, blockage or cancellation, publish a handoff/release with final commit SHA, changed paths, tests, evidence, remaining risks and timestamp.
7. An expired claim is stale, not automatically safe to steal. Check branch activity, commits and owner status; then publish a takeover decision.

## 3. Collision and concurrency policy

- No overlapping path claims. If two tasks need a shared file, split the task or serialize the shared-file portion under one owner.
- Shared interfaces and schemas are architect-owned. Workers propose changes; they do not silently change contracts.
- Every contributor uses its own branch/worktree. Integration happens through PRs only.
- Merge conflicts are resolved in an integration branch, never by rewriting another agent's branch without agreement.
- Do not use force-push on shared branches.
- GitHub Actions concurrency groups serialize workflow/job runs with the same group; they are CI scheduling controls, not a transactional per-file lock service. Pending runs can be replaced unless queue behavior is configured.
- GitHub issue claims are durable and visible, but are advisory: two people can create competing claims at nearly the same time. Strict multi-machine exclusion requires a transactional shared service (for example a single-writer coordinator with durable SQL transactions and lease expiry). Until then, the protocol requires a coordinator check and independent claim verification.

## 4. Roles

- **Coordinator / Lead:** task graph, canonical state, ownership, blockers, integration order, escalation and final release decision.
- **Architect:** interfaces, dependency graph, ADRs, compatibility and non-functional requirements.
- **Implementer:** only the assigned paths; red test before implementation where applicable.
- **Test / QA:** reproduces tests independently, records exact commands, outputs, environment and failures.
- **Security / Licence reviewer:** secret scanning, dependency provenance, threat model, copyright/licence review.
- **Independent reviewer:** checks correctness and test quality; should not be the implementer of the same change.
- **Integrator:** reviews diffs, rebases, resolves conflicts, runs gates and proposes merge. No self-approval.

One person or agent may hold more than one role only when the task is low-risk; independent review remains required for consequential changes.

## 5. Handoff message schema

Every handoff must include:
- task ID, from/to, status, timestamp;
- branch, base SHA and final commit SHA;
- changed paths and paths intentionally untouched;
- commands run and exact outcomes;
- test artifacts, metrics and hashes;
- unresolved failures, risks, assumptions and licence notes;
- next action and whether the claim is released.

## 6. Evidence rules

- Never claim a test ran unless the command was executed in the stated environment and output captured.
- Never edit a test or threshold solely to make a failure pass.
- A fix requires a regression test that fails before the fix and passes after it, where practical.
- Benchmarks require baseline, candidate, workload, hardware/runtime, repetitions, variance and raw output.
- A test report distinguishes PASS, FAIL, SKIPPED and NOT RUN.
- Generated plans are generated from source data; never hand-edit a generated result.
- Logs are append-only. Corrections are new records that cite the prior record.

## 7. Integration gates

1. Clean checkout at recorded base SHA.
2. Review exact diff and verify only claimed paths changed.
3. Run unit, integration, static/security and licence checks applicable to the change.
4. Run full suite three consecutive times without code changes for release-critical gates.
5. Run negative control / mutation test where the contract requires it.
6. Independent review and explicit merge recommendation.
7. Human approval for publishing, licensing, financial, account or irreversible actions.
8. Record merge commit SHA and post-merge verification.

## 8. Immediate project-specific boundaries

- DSP work resumes only after root `ledger.jsonl` and `STATE.md` are reconciled and hash verification passes.
- PR #1 (`mixing-mastering-suite`) and PR #2 (`aethermix-pro`) remain separately owned integration streams until review.
- Control-plane task owns only `index.html` and `.pristine/**` on its feature branch.
- Preserve every pre-existing file. Do not merge or delete duplicate candidates during this task.
