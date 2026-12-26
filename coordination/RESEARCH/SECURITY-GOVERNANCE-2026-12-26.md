# Security, Governance and Supply-Chain Research — 2026-12-26

This is a research-to-engineering note, not a claim that every control is enabled.

## 1. Branch governance and one truth

- Use `main` as the sole accepted integration state; work branches and pull requests are proposals.
- Protect `main` with a ruleset that requires pull requests, independent approval, required CI checks, resolved conversations, and prohibits deletion and force pushes.
- Keep required check names unique across workflows and require branches to be up to date where appropriate.
- Rulesets can layer more flexibly than a single branch-protection rule. Current repository state has a deletion/non-fast-forward ruleset, but main does not yet require reviews or checks.

Sources:
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets

## 2. Parallel agent coordination

- A deterministic Git ref creation is the arbitration point for a task ID; a second creation must fail rather than overwrite.
- Bind each claim to an issue, exact files, owner, base SHA, lease, heartbeat, acceptance criteria and output branch.
- Use isolated branches and one writer per file. A stale heartbeat triggers human/coordinator inspection, never automatic takeover.
- GitHub issues and PR threads are durable shared communication. Browser local storage is device-local convenience and never a distributed lock.
- Keep the coordinator as sole integration writer for shared manifests, truth register, central ledger and workflow configuration.

## 3. CI and workflow hardening

- Pin third-party Actions to full commit SHAs (or adopt supported workflow dependency lockfiles).
- Declare minimum `GITHUB_TOKEN` permissions explicitly; disable persisted checkout credentials when later steps do not need them.
- Use concurrency groups, bounded job timeouts, reproducible toolchains and exact test output.
- Treat skipped checks as SKIPPED and absent checks as UNKNOWN; never translate them into PASS.

Sources:
- https://docs.github.com/en/actions/reference/security/secure-use
- https://docs.github.com/en/code-security/tutorials/secure-your-organization/protect-against-threats

## 4. Software supply-chain integrity

- Generate an SBOM for distributable builds and attach a signed build provenance attestation tied to repository, workflow, commit and artifact.
- Verify attestations before release. An attestation proves provenance/integrity claims, not that the source code is safe or correct.
- Run dependency review on pull requests and secret scanning across repository history where available.
- Pin dependencies and record licenses and transitive dependencies.

Sources:
- https://docs.github.com/en/actions/concepts/security/artifact-attestations
- https://docs.github.com/en/code-security/concepts/supply-chain-security/dependency-review
- https://docs.github.com/en/code-security/concepts/secret-security/secret-scanning
- https://docs.github.com/en/code-security/concepts/supply-chain-security/supply-chain-security

## 5. Standalone HTML security

- Treat all repository text, filenames, markdown, code, issue bodies and agent output as untrusted.
- Render source with `textContent` or context-safe escaping; do not execute fetched HTML/JS in the control center.
- Use a restrictive Content Security Policy and safe DOM APIs. A CSP is defence in depth, not a substitute for context-safe output encoding.
- Keep GitHub tokens in memory only, least privilege, short-lived, and never write them to storage, logs, URLs or exports.
- Use sandboxed, separate-origin previews if execution is ever explicitly added; never run unknown repository apps in the privileged dashboard origin.

Sources:
- https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html

## 6. Copyright and provenance

- Record author/source, exact license and version, attribution, modification history, acquisition date, file hash, permitted use, redistribution and commercial/training rights for each code file, model, dataset, audio/image asset, font and binary.
- A Git blob match proves byte identity only. It does not prove authorship, correctness, license permission or provenance.
- Unknown or conflicting rights status blocks release/redistribution until reviewed.

## 7. Measurement and truth discipline

- Record exact source commit, tree SHA, file byte sizes, Git blob IDs, tool versions, OS/architecture, commands, exit codes, test counts, output artifacts and reviewer.
- For DSP: oracle-first red/green, independent mathematical reference, null test, boundary/property/fuzz/mutation tests, deterministic fixtures, and measured before/after performance (warm-up, repetitions, median, p95, variance, worst-case).
- Keep VERIFIED, REPORTED, INFERRED, HYPOTHESIS, UNKNOWN and CONFLICTED separate. File size/date/hash are corroborating provenance signals, not semantic proof.

## Immediate repository priorities

1. Merge nothing automatically; independently review PR #1 and #2.
2. Bring the control-center workbench through CI and independent review.
3. Add required-review and required-check rules to main after the workflow's exact check names are stable.
4. Resolve the legacy ledger boundary without rewriting existing rows.
5. Perform per-file licensing/provenance audit before bundling or redistributing any app or binary.
