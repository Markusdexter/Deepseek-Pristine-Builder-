# GitHub Pages deployment root-cause and architecture research — 2026-12-28

**Task:** `PAGES-DEPLOYMENT-ROOT-CAUSE-20261228`  
**Claim:** issue #41  
**Lock:** `locks/PAGES-DEPLOYMENT-ROOT-CAUSE-20261228`  
**Work branch:** `workbench/pages-deployment-root-cause-20261228`  
**Canonical baseline:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Output scope:** this report only. Read-only research; no Pages settings, workflow, application, source, asset, or Control Center changes.

## 1. Executive decision

**Verified root cause:** the GitHub Pages build for canonical main failed because the configured Jekyll source directory `./docs` does not exist in the exact checked-out commit. The build job checked out `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`, passed `source: ./docs` and `destination: ./docs/_site` to `actions/jekyll-build-pages@v1`, then failed with `ENOENT /github/workspace/docs`.

**Recommendation:** do not switch Pages to publish the repository root and do not point it at PR #5's stale workbench branch. Once PR #5 is reconciled with current main and the exact assets are approved for public redistribution, use a custom GitHub Actions Pages workflow that builds a **curated, explicit allowlist artifact** from the existing Control Center source. The build should stage the existing file; it must not create a second checked-in Control Center implementation.

**Current deployment disposition: HOLD.** The current repository-wide licence/provenance report and independent audit both classify the unfiltered snapshot as NO-GO for public distribution. The Control Center itself and its featured local modules do not yet have a complete per-file rights clearance. There are also unresolved HTML security hardening items. This report does not authorize publishing any files.

## 2. Exact failure evidence

### Workflow run and job

- GitHub Pages run: `52180337093`.
- Build job: `161356007987`, name `build`, conclusion `failure`.
- Status-report job: `161356165928`, conclusion `success`; this only reports build status and does not mean the site built.
- Deploy job: `161356168126`, skipped.
- Checked-out commit, confirmed by runner `git log -1 --format=%H`: `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Runner: Ubuntu 26.04.1.
- Jekyll: 3.10.0; GitHub Pages gem: 232; theme: `jekyll-theme-primer`.
- Builder image: `ghcr.io/actions/jekyll-build-pages:v1.0.13`.

The exact build inputs from the job log were:

```text
source: ./docs
destination: ./docs/_site
build_revision: fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c
```

The exact terminal error was:

```text
Conversion error: Jekyll::Converters::Scss encountered an error
while converting 'assets/css/style.scss':
No such file or directory @ dir_chdir0 - /github/workspace/docs
```

The failure occurs during the Jekyll build step, before artifact upload; upload was skipped and deploy was skipped. This is not a DNS, domain, browser-cache, or deployment-token failure.

### Exact tree inspection

At the same canonical commit, the recursive Git tree is complete (`truncated=false`), with 80 blobs and 8,509,365 tracked blob bytes. It contains:
- no `docs/` directory;
- no root `index.html`;
- no `.github/workflows/` files.

Therefore the configured source path and the checked-out tree are inconsistent. The Pages settings API endpoint was not available through the connected GitHub integration; the run's actual builder inputs are the direct evidence of the source path used for this failed build.

## 3. Current Control Center integration facts

PR #5 remains the only approved architectural direction for the standalone Control Center; this report does not propose a replacement.

Current PR #5:
- State: open, draft, unmerged.
- Base: `main`, recorded base SHA `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.
- Head branch: `workbench/control-center-20261226`.
- Head SHA: `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`.
- Current comparison to canonical main: diverged, 29 commits ahead / 14 behind; merge base `ae78065b833a15d1ff97602315c97a19a20564eacde9cfccb782cee3c9a940d0`.

PR #5 adds:
- `index.html`: 520 bytes, Git blob `9c1472f1ec374e80e6162dd11deb6b836ebcef2470c8bdd1f2798408ee740357`.
- `PRISTINE-BUILDER-CONTROL-CENTER.html`: 51,236 bytes in the Git tree, Git blob `cfa07fd7ce950f25051bc1acd1889ee0c3f983ac8cc77bccafe6185c69200b98`.
- `.github/workflows/repository-quality.yml`: 2,484 bytes, Git blob `11f6ee61bf3635a76ad4ae79e8d3ce1529642d074159cf747914493b12ca2fcb`.

The workflow on PR #5 is a repository-quality workflow, not a Pages deploy workflow. None of those files is currently on canonical main. The root index is a small relative redirect to the existing Control Center; it is not a second application.

**Integration gate:** do not use PR #5 as the Pages source branch while it remains stale and draft. First reconcile its 29-ahead/14-behind history through a reviewed integration plan, preserve all unique commits/files, resolve the active/stale claim ownership, and obtain exact resulting-head checks and independent review. No mechanical merge or rebase is recommended here.

## 4. Control Center runtime and local-link dependencies

The existing Control Center is a single HTML file with one inline script and no external script tag. It fetches live repository metadata and file previews from GitHub API/raw endpoints; its README explicitly describes it as a client-side control surface that needs internet access for live GitHub data. Its GitHub token is held in page memory and not in local/session storage.

The existing page includes relative featured-module links to:
- `./checkpoint-tier3-290-index.html`
- `./Code%20Adjustor.html`
- `./aurora-daw/index.html`
- `./Lifehacks.html`
- `./godmode_local.html`

A curated Pages artifact containing only `index.html` and the Control Center would therefore leave those featured links unresolved. Either every required local module/dependency must be reviewed and included, or a separately reviewed UI change must deliberately replace the relative launchers with safe source links. This task did not modify the Control Center or its owned files.

Static source observations relevant to a later publication review:
- Content Security Policy includes `script-src 'unsafe-inline'` and `style-src 'unsafe-inline'`.
- The file contains 11 `.innerHTML` occurrences.
- The app has no external script-src dependency, but does use GitHub API and raw.githubusercontent.com for live data.
- The current policy limits `connect-src` to self, GitHub API and raw.githubusercontent.com; `object-src 'none'`, `base-uri 'none'`, and `form-action 'none'` are present.

These observations are not a complete security audit. They identify work to complete before hosting a privileged browser control surface. Keep imported repository HTML/JS as text previews; never execute arbitrary repository files from the dashboard.

## 5. Public distribution and provenance gate

The separately claimed licence/provenance inventory is complete and recorded in PR #32. Its exact base is the same canonical main SHA used in this report. It inventories all 80 tracked files and recommends **NO-GO for the unfiltered snapshot** because there is no root licence, third-party notices, SBOM/dependency manifest, or per-file provenance register. It explicitly flags multiple application/document assets as rights not established.

The independent PR #31/#32 audit in PR #35 agrees: PR #32 is a useful screening inventory, not legal clearance; upstream terms, generated bundle contents, the PDF, and opaque `.fmx` payload are not fully verified.

Implications for Pages:
1. Do not publish the repository root. It contains unrelated research documents, a multi-megabyte PDF, third-party-derived skills content, generated artifacts, binary/project exports, internal governance records, and application prototypes. Root publishing would silently expand the public site whenever new files are added.
2. Do not assume the Control Center or its featured modules are cleared merely because they are in a public GitHub repository.
3. Before any Pages artifact is deployed, create a per-file inclusion allowlist with author/source, immutable origin/revision, licence text/version, modification history, redistribution grant, dependency notices, exact Git blob ID and byte size.
4. Unknown or restricted assets remain excluded. Do not remove or alter repository originals to satisfy the publishing pipeline.

## 6. Deployment options compared

Criteria: source-of-truth preservation, accidental exposure, ability to publish only approved files, maintenance burden, compatibility with the current Control Center, and reproducible evidence.

| Option | Benefits | Trade-offs / risks | Disposition |
|---|---|---|---|
| Publish `main:/` directly | Simplest configuration; no build workflow | Main currently has no root entry point; publishes all 80 blobs, including unrelated and unapproved material; future files auto-publish | **Reject** |
| Publish `main:/docs` | Simple branch-source model; Jekyll can build a conventional static docs folder | Folder is absent; adding it requires a curated site source; duplicating the Control Center in docs creates two sources to maintain | **Not preferred** |
| Publish PR #5 branch root | Contains the existing index and Control Center | PR #5 is draft and diverged 29/14 from current main; publishing the whole branch still exposes all tracked files | **Reject for now** |
| Dedicated compiled-output branch | Separates site output from source tree | Creates another long-lived branch and copied output; needs regeneration and drift controls; still requires rights allowlist | **Possible fallback, not preferred** |
| Custom Pages Actions workflow with curated artifact | Stages only explicitly approved paths; keeps source of truth in existing files; can build/test on PR but deploy only main; no duplicate checked-in UI | Requires Pages source setting changed to GitHub Actions, a reviewed workflow, allowlist maintenance, artifact validation, and deployment permissions | **Recommended after gates** |

GitHub's current documentation supports branch publishing from either repository root or a `/docs` folder. It specifically warns that selecting `/docs` and later removing that directory causes a missing-folder Pages build error. For sites requiring a custom build or no compiled-files branch, GitHub recommends a custom Actions workflow. See:
- https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site
- https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages
- https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site

## 7. Recommended target workflow (proposal only)

Use a custom Pages workflow after PR #5 has been safely reconciled with current main and the allowlist is approved.

### Build job

1. Trigger on pull requests targeting `main`, pushes to `main`, and optionally manual dispatch.
2. Checkout the exact commit with a full-SHA-pinned `actions/checkout` reference and `persist-credentials: false`.
3. Stage into a fresh temporary `site/` directory using a reviewed allowlist. Do not copy the repository root wholesale.
4. Copy the existing root redirect and Control Center source into the artifact; do not author a second implementation.
5. Include only explicitly approved featured modules and all of their required runtime assets. Fail if any local link points outside the staged allowlist.
6. Generate a machine-readable manifest recording source commit, path, Git blob ID, byte size, raw digest, inclusion decision, provenance record ID and timestamp.
7. Verify every staged file against the manifest; reject unexpected files, symlinks, hard links, secrets, unresolved licence states, and files over configured size limits.
8. Add `.nojekyll` when appropriate so the static artifact is served as staged rather than passed through Jekyll.
9. Upload the validated static artifact using `actions/upload-pages-artifact`.

### Deploy job

- Run only for a push to canonical `main` (and manual dispatch explicitly targeting `main`); never deploy from pull requests or arbitrary workbench branches.
- Use job-scoped `pages: write` and `id-token: write`; keep build permissions at `contents: read`.
- Deploy with `actions/deploy-pages` into the `github-pages` environment.
- Configure environment deployment protection so only the default branch can deploy.
- Pin all Actions to full commit SHAs, not mutable tags.
- Keep concurrency serialized for Pages deployment; do not cancel an in-progress production deployment merely because a new candidate push arrives.

GitHub's custom workflow documentation describes the configure/build/upload/deploy sequence, the Pages artifact format, and the `github-pages` environment. It recommends deployment protection limiting the environment to the default branch. The artifact must include its entry file at the top level. See the official Pages documentation linked above.

### Project-site path correctness

The repository is a project site, not a user/organization root site. Use relative local paths in the staged site so they resolve beneath the repository Pages prefix. Test the final published path, not only localhost root. The existing relative redirect is compatible with a project-site root when its target file is included at that same artifact root.

## 8. Prioritized implementation gates

| Priority | Gate | Acceptance criteria |
|---|---|---|
| P0 | Reconcile source of truth | PR #5 integrated through reviewed history plan; no force-push; no lost unique files; exact merge-base/commit recorded |
| P0 | Rights approval | Every staged file has verified redistribution basis; zero unknown/restricted files |
| P0 | Runtime security review | No unresolved critical/high injection issue; imported source stays inert; token handling and CSP reviewed |
| P1 | Pages workflow | PR builds artifact without deployment; main push builds and deploys; no Jekyll docs dependency |
| P1 | Allowlist enforcement | Any unexpected path or missing provenance record fails the build |
| P1 | Local-link integrity | Every featured relative link resolves to a staged file; no 404s |
| P1 | Provenance integrity | All Git blob IDs, raw digests, byte sizes and source commit match manifest |
| P1 | Deployment protection | Only main can deploy to github-pages environment |
| P2 | Browser verification | Desktop Chromium/Firefox/WebKit and iOS Safari smoke tests; responsive, keyboard and VoiceOver checks |
| P2 | Regression | Exact-head CI, HTML validation, broken-link scan, CSP check, no secret scan findings |
| P2 | Rollback | Previous known-good Pages artifact/commit can be redeployed without rewriting Git history |

## 9. Risk and ambiguity register

| ID | Risk / ambiguity | Severity | Required response |
|---|---|---|---|
| PAGES-01 | Current `./docs` source does not exist | Critical | Correct source model through reviewed workflow/settings change |
| PAGES-02 | PR #5 diverged 29 ahead / 14 behind | High | Reconcile branch history before using it |
| PAGES-03 | Current repository-wide distribution rights unresolved | Critical | Allowlist only after per-file rights evidence |
| PAGES-04 | Control Center has inline script CSP and `innerHTML` sinks | High | Complete focused XSS/security review |
| PAGES-05 | Featured module links depend on local files | High | Include reviewed dependencies or change launch links in a separately claimed PR |
| PAGES-06 | Root publishing auto-exposes future repository files | High | Explicit artifact allowlist |
| PAGES-07 | Pages settings endpoint not accessible in this audit | Medium | Admin manually verifies source=GitHub Actions before deployment |
| PAGES-08 | No Pages workflow exists on main | High | Add reviewed custom workflow only after P0 gates |
| PAGES-09 | Project-site base path can break absolute links | Medium | Test at the actual repository Pages URL |

## 10. Decision and next safe action

**Decision:** keep issue #34 open until a reviewed deployment model is implemented and an exact-main Pages deployment succeeds. Do not switch to root publishing, do not publish the stale PR #5 branch, and do not create a second Control Center.

**Next safe action:** complete the PR #5/main integration and resolve per-file rights/security gates. Then acquire a separate exact-path claim for a Pages workflow implementation and an allowlist manifest. Have an independent reviewer validate the artifact contents and exact-head CI before changing Pages settings or deploying.

### Evidence limitations

- Exact Pages build job log and run metadata were inspected.
- Exact canonical main tree and PR #5 tree were inspected.
- Existing Control Center, root redirect, README, and repository-quality workflow were fetched and inspected.
- Official GitHub Pages documentation was consulted.
- The repository Pages settings endpoint could not be read through the available GitHub connector; the exact Jekyll `source` and `destination` inputs are recorded from the run log.
- No local repository checkout, Jekyll build, browser test, deployment, Pages settings mutation, or full licence/security audit was performed.
- No claim is made that the website is currently deployed or that any proposed workflow has run.

No source, test, workflow, Pages setting, asset, Control Center file, ledger, main branch, or historical branch was modified by this task.


## 11. Append-only claim-record correction

During concurrent repository activity, the title of issue #41 remained this task's Pages claim title, but its body was replaced by a separate Ballistics comparative-review claim. The issue was not overwritten again. This is a verified coordination-record collision and demonstrates why task-ID locks alone do not guarantee issue-record integrity.

The authoritative Pages claim record is now issue **#46**:
- Task ID: `PAGES-DEPLOYMENT-ROOT-CAUSE-20261228`.
- Lock: `locks/PAGES-DEPLOYMENT-ROOT-CAUSE-20261228`, verified at the canonical base SHA.
- Work branch: `workbench/pages-deployment-root-cause-20261228`.
- Output commit before this addendum: `b2cca37919150329c4bf5df9aa38380cdbf16a3b374f6b4bcaf568f86cd851ea`.
- Original output blob: `f0a8dbe2f983d684b0a3b1fbf1c9dab522c18c56ae4a8389878ece6a4a1b26ba`.
- Draft PR: #45.

Issue #41 is left untouched because its current body belongs to the Ballistics task. The new issue #46 records the Pages claim as completed and points to the exact output. This report addendum is append-only; it does not rewrite the earlier research findings. The collision should be recorded as a governance defect for future coordination-system hardening.


## 12. Append-only latest-main revalidation

After the initial report, canonical main advanced by one commit:
- Previous reviewed main: `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.
- Current main: `101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28`.
- The intervening commit adds only `reviews/BALLISTICS-PR38-PR40-INDEPENDENT-AUDIT-2026-12-28.md`; it does not add `docs/`, a root `index.html`, or a Pages workflow.

A new Pages run confirms the same failure on the latest main:
- Run: `52214435093`.
- Build job: `161465622688`, conclusion `failure`.
- Status-report job: `161465799457`, conclusion `success` (not a site-build pass).
- Deploy job: `161465802020`, skipped.
- Exact checked-out commit: `101c62dfbe1c140569ef3312d2f77e6dc0ad538115f9339d31358a5983075f28`.
- Builder inputs remain `source: ./docs` and `destination: ./docs/_site`.
- Exact error remains `No such file or directory @ dir_chdir0 - /github/workspace/docs`.

Therefore the root-cause finding and HOLD recommendation remain current at the latest observed main head. PR #45's review branch is based on `fa13507b...`; comparison to current main is diverged (2 commits ahead / 1 behind) with only this report path in the review branch's diff. GitHub currently reports PR #45 mergeable. No branch update, merge, or Pages setting change was made.

This is an append-only verification update; the original snapshot and evidence above are retained.


## 12. Repository-owner authorship declaration and correction to rights language

On 2026-12-28, the repository owner explicitly stated: **"It's all my original work."** This is an owner-provided authorship/ownership declaration and must be preserved as such in subsequent reviews.

Clarification:
- Absence of a root `LICENSE`, `NOTICE`, or SPDX header is **not** evidence that the repository owner does not own the work, that a work is stolen, or that a third party owns it.
- Original copyright generally arises automatically; a public repository and an absent licence do not by themselves grant broad downstream reuse rights.
- The previous report's conservative "HOLD" / "NO-GO" language is a release-governance recommendation about what the project has explicitly authorized for public redistribution, not an accusation, infringement finding, or conclusion that the owner lacks copyright.
- The inventory's source URLs, embedded notices, generated-file metadata, and bundled-content markers are provenance observations only. They must not be turned into unsupported assertions about who authored the overall work. Where an artifact contains an identifiable third-party component or notice, distinguish that component from the owner's surrounding original work.
- For future release planning, accept the owner's declaration as the working ownership assertion unless the owner corrects it or specific contradictory evidence is identified. Keep a separate, narrow dependency/component notice check where actual third-party material is embedded. Do not blanket-label the repository "third-party derived" merely because it references external sources, tools, datasets, or upstream projects.
- No new licence is inferred or applied by this declaration. The owner can separately choose whether and how to license original work for downstream use.

**Correction to the Pages recommendation:** the publication gate should be described as "owner-approved publication scope and dependency notices verified", not "prove the owner owns every original file". A missing licence file must not be represented as a copyright defect. The curated artifact and security gates remain recommended to prevent accidental exposure of internal material and to keep the deployed surface limited, not to question authorship.

This addendum records the owner's statement and narrows the interpretation of the prior conservative screening. It does not silently rewrite the earlier report or alter any repository source, licence, or asset.
