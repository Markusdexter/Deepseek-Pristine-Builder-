# AetherMix Pro — Reproducible Codebase Metrics

All line counts reported in `STATE.md`, `PROGRESS.md`, `CHANGELOG.md`, and release summaries are produced by a single reproducible script:

```bash
node tools/metrics.mjs
# or machine-readable JSON:
node tools/metrics.mjs --json
```

## Metric Definitions

Every metric counts newline-delimited lines across **git-tracked UTF-8 text files only** (excluding binary assets matching `\.(png|jpe?g|gif|ico|webp|wav|flac|mp3|ogg|gz|tar|zip|bundle|pdf|woff2?|ttf|eot)$`).

| Metric | Exact File Scope | Equivalent Shell Verification |
|---|---|---|
| **Core app** | `src/*.js`, `src/*.css`, `src/worklets/*.js`, `index.html` | `git ls-files 'src/*.js' 'src/*.css' 'src/worklets/*.js' index.html \| xargs wc -l \| tail -1` |
| **Full app** | All `src/**/*.js`, `src/**/*.css`, `index.html`, `sw.js`, `manifest.webmanifest` | `git ls-files 'src/*.js' 'src/**/*.js' 'src/*.css' 'src/**/*.css' index.html sw.js manifest.webmanifest \| sort -u \| xargs wc -l \| tail -1` |
| **All code + tests + tools** | All `src/**`, `tests/**`, `tools/**` (`.js`, `.mjs`, `.css`), `index.html`, `sw.js`, `manifest.webmanifest` | `node tools/metrics.mjs --json` (`allCodeTestsToolsLines`) |
| **Docs & ledger** | `docs/**` (text only), `README.md`, `CHANGELOG.md`, `PROGRESS.md`, `STATE.md`, `ledger.jsonl` | `node tools/metrics.mjs --json` (`docsAndLedgerLines`) |
| **All git-tracked text** | All git-tracked non-binary files (strictly `>= allCodeTestsToolsLines + docsAndLedgerLines`) | `node tools/metrics.mjs --json` (`allTrackedTextLines`) |

> **Historical note (v2.6 → v2.7)**: v2.6 reported 65,643 total git-tracked lines because binary `.png` files were passed to `wc -l`. Starting in v2.8, `tools/metrics.mjs` excludes binary files consistently so all reported counts are exact, reproducible, and strictly monotonic.
