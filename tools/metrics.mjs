#!/usr/bin/env node
/**
 * AetherMix Pro — Reproducible Line-Count & Codebase Metrics Tool
 * Single source of truth for all line counts reported in STATE.md, PROGRESS.md, and release notes.
 * Excludes binary files strictly so counts are always monotonic and apples-to-apples.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BINARY_RE = /\.(png|jpe?g|gif|ico|webp|wav|flac|mp3|ogg|gz|tar|zip|bundle|pdf|woff2?|ttf|eot)$/i;

function countLines(files) {
  let total = 0;
  for (const f of files) {
    if (BINARY_RE.test(f)) continue;
    try {
      const txt = readFileSync(f, "utf8");
      if (txt.length === 0) continue;
      total += txt.split("\n").length - (txt.endsWith("\n") ? 1 : 0);
    } catch {
      // skip deleted/unreadable
    }
  }
  return total;
}

const tracked = execSync("git ls-files", { encoding: "utf8" }).trim().split("\n").filter(Boolean);
const trackedText = tracked.filter((f) => !BINARY_RE.test(f));

const coreFiles = trackedText.filter((f) =>
  /^src\/[^/]+\.(js|css)$/.test(f) ||
  /^src\/worklets\/[^/]+\.js$/.test(f) ||
  f === "index.html"
);

const fullAppFiles = trackedText.filter((f) =>
  /^src\/.*\.(js|css)$/.test(f) ||
  f === "index.html" ||
  f === "sw.js" ||
  f === "manifest.webmanifest"
);

const allCodeFiles = trackedText.filter((f) =>
  /^(src|tests|tools)\/.*\.(js|mjs|css)$/.test(f) ||
  f === "index.html" ||
  f === "sw.js" ||
  f === "manifest.webmanifest"
);

const docFiles = trackedText.filter((f) =>
  /^(docs\/|README\.md|CHANGELOG\.md|PROGRESS\.md|STATE\.md|ledger\.jsonl)/.test(f)
);

const metrics = {
  coreLines: countLines(coreFiles),
  fullAppLines: countLines(fullAppFiles),
  allCodeTestsToolsLines: countLines(allCodeFiles),
  docsAndLedgerLines: countLines(docFiles),
  allTrackedTextLines: countLines(trackedText),
  trackedTextFileCount: trackedText.length,
  trackedBinaryFileCount: tracked.length - trackedText.length
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(metrics, null, 2));
} else {
  console.log(`Core app (${coreFiles.length} files):               ${metrics.coreLines.toLocaleString()} lines`);
  console.log(`Full app (${fullAppFiles.length} files):               ${metrics.fullAppLines.toLocaleString()} lines`);
  console.log(`All code+tests+tools (${allCodeFiles.length} files):   ${metrics.allCodeTestsToolsLines.toLocaleString()} lines`);
  console.log(`Docs & ledger (${docFiles.length} files):          ${metrics.docsAndLedgerLines.toLocaleString()} lines`);
  console.log(`All git-tracked text (${trackedText.length} files):  ${metrics.allTrackedTextLines.toLocaleString()} lines (+ ${metrics.trackedBinaryFileCount} binary files excluded)`);
}
