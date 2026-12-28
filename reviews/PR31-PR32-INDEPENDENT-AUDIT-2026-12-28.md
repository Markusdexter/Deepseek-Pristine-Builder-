# Independent audit — PR #31 lookahead and PR #32 licence/provenance

**Task:** `PR31-PR32-INDEPENDENT-AUDIT-20261228`  
**Claim:** issue [#35](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/35)  
**Lock:** `locks/PR31-PR32-INDEPENDENT-AUDIT-20261228`  
**Review branch:** `workbench/pr31-pr32-independent-audit-20261228`  
**Canonical base:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Review type:** read-only source/evidence review; only this uniquely claimed report path is written.

## Executive disposition

- **PR #31 — HOLD.** The lookahead implementation is isolated and its source/test blob identities match the fetched evidence, but independent reproduction found two buffer-safety defects not covered by its tests. No exact-head Actions run exists, and the implementation evidence report contains stale commit/compare metadata.
- **PR #32 — HOLD / distribution NO-GO.** The inventory is a useful conservative screening report, but it does not establish redistribution rights for unknown or third-party-derived files. It explicitly leaves upstream licence verification and several payload inspections incomplete. Keep the report's no-go recommendation.
- **Oracle/integration gate remains open.** Main still contains the NaN false-pass in `assertClose`. PR #13's exact-head Actions run passed, but the recorded PR review is COMMENTED rather than APPROVED and is authored by repository owner `Markusdexter`; it is not evidence of an independent approval. PR #5 and #13 have divergent/stale ancestry and should not be merged as-is.

No source changes, test changes, merges, deletions, force-pushes, or main writes were made.

## 1. Snapshot and exact identities

### Canonical main

The PR #31 and #32 compare operations both identify the same canonical base:
`fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`.

Fetched `main/src/oracle-harness.mjs` blob SHA-256:
`c8c798fd7a692b732127e8a37f0e927a8075323d3f3467fb9635afee5034d278`.

The implementation still contains:
```js
const diff = Math.abs(actual - expected);
if (diff > tol) {
  throw new Error(...);
}
```
For NaN, `diff > tol` is false. The issue #18 defect therefore remains present on canonical main.

### PR #31 — Lookahead

- Head reported by PR/claim: `e5ca6479ad407fe6e46a363cdc7790ee856af3701a39e25de8ba77a19ce26828`.
- Compare to canonical main: 5 commits ahead, 0 behind; exactly 3 added paths, 0 deletions.
- `src/lookahead.mjs` blob SHA-256: `8721ba69d4e9fee4191998107d714ba66ed331279d412794a77cae89d152c349`.
- `src/test-lookahead.mjs` blob SHA-256: `d3bca5b78c7a89cd9d23e4cf6ef21c62125574e9ffb8346fdabf44fd204db25d`.
- Evidence report blob SHA-256: `2d03425ee66b0d020550094710aa7f6f0abfc6fe2e3ed56b2c2bdc77d74a647a`.
- Exact-head Actions lookup: no run found.
- PR reviews: none recorded.

The two code/test blob hashes in the evidence report match the fetched source/test identities. However, the report's metadata is stale: it records implementation head `7f0286ec569351c989fae0c718e055f1b0ffcffe974423c786d196169056f193`, 3 commits ahead, and 2 added files. The current PR/claim head is `e5ca6479...`, and the current compare is 5 commits ahead with 3 added paths (including the evidence report). Correct the evidence report before treating it as the definitive PR snapshot.

### PR #32 — Licence/provenance inventory

- Output commit: `6c85ea1a28fc95c444fe684eabff2a2a3f8f446d4b66920acea0148f5bb07d27`.
- Compare to canonical main: 1 commit ahead, 0 behind; one added report path and no deletions.
- Report path: `reviews/LICENSE-PROVENANCE-INVENTORY-2026-12-27.md`.
- Report blob SHA-256: `0098641012dd384a3fcf754c42e61658bba4361f5804e92cba37c40cfbef4c1f`.
- Exact-head Actions lookup: no run found.
- PR reviews: none recorded.

The report's central conclusion is appropriately conservative: the unfiltered repository snapshot is not cleared for public redistribution. The report itself states that upstream licences were not independently checked, the PDF was only inspected at metadata/header level, and the compressed `.fmx` payload was not decompressed or audited. Its table uses Git blob object IDs rather than raw-file SHA-256 values. Treat it as a repository-local risk inventory, not as a completed legal/licence clearance.

## 2. PR #31 source review — reproducible findings

The implementation allocates a fixed `Float64Array` delay ring at construction and writes into caller-provided output memory. Its tests cover impulse latency, gain alignment, wraparound, reset, invalid configuration/data, output overflow using the default Float64 path, and ordinary distinct input/output buffers. Two missing cases expose defects.

### Finding L-01 — Float32 output can become Infinity

**Severity:** High for numerical/audio integrity.

The implementation checks `Number.isFinite(output)` on the JavaScript Number returned by the multiplication, then `processBlock` assigns that Number to the caller's typed array. A finite JavaScript Number can overflow when converted to Float32. The post-multiplication check therefore does not guarantee that the stored sample is finite.

Minimal Node.js v22.16.0 reproduction of the implementation's conversion path:
```js
const value = 3.0e38 * 2; // finite as a JS Number
const output = new Float32Array(1);
output[0] = value;
console.log(Number.isFinite(value), output[0], Number.isFinite(output[0]));
// true, Infinity, false
```

The current regression only tests overflow with a Float64 output buffer, so it misses this conversion. Add a Float32 regression using finite operands whose product exceeds the Float32 range. The implementation should either restrict output to supported floating formats and check representability before/after storage, or fail closed and increment the invalid counter if the stored value is non-finite. Do not silently emit Infinity.

### Finding L-02 — Overlapping input/output views corrupt unread samples

**Severity:** High for block correctness.

`processBlock` checks that input/output are typed arrays of equal length, but does not check whether their byte ranges overlap. With shifted views over the same backing buffer, writing output sample 0 can overwrite input sample 1 before the loop reads it.

Minimal Node.js v22.16.0 reproduction:
```js
const backing = new Float32Array([1, 2, 3, 4]);
const input = backing.subarray(0, 3);
const output = backing.subarray(1, 4);
// zero-delay pass-through block loop: output[i] = input[i]
for (let i = 0; i < input.length; i++) output[i] = input[i];
console.log(Array.from(backing)); // [1, 1, 1, 1]
```

The intended output view should contain `[1, 2, 3]`; instead unread input is overwritten. Add a regression for partially overlapping views and reject unsafe overlap before processing, or define and enforce a safe aliasing contract. Exact same-view in-place processing may be safe for this loop, but shifted overlap is not.

### Finding L-03 — Typed-array format contract is too broad

**Severity:** Medium / contract clarity.

The helper accepts any typed array (including integer and clamped arrays) for input, gains and output. Integer output arrays quantize/truncate samples; integer gain arrays quantize controls. The API is a DSP audio stage, but the tests only use Float32Array/Float64Array. Prefer explicitly supporting Float32Array and Float64Array for sample/gain buffers, or document and test conversion semantics for every accepted type. This is separate from L-01 and L-02.

### PR #31 required next gates

1. Add red/green tests for Float32 representability and overlapping views.
2. Narrow or fully specify accepted typed-array formats.
3. Refresh the implementation evidence metadata to the actual PR head and current compare.
4. Obtain an exact-head GitHub Actions run on the target base.
5. Obtain an independent review after the fixes; keep PR draft until all gates pass.

The local reproduction above tests the relevant JavaScript conversion/aliasing semantics in Node.js v22.16.0. It is not represented as a full run of the repository's PR #31 test suite.

## 3. PR #32 licence/provenance review

The inventory is useful and responsibly avoids inferring ownership or redistribution rights from repository visibility. Its stated no-go is appropriate while the root licence, third-party notices, SBOM/dependency manifest and per-file provenance evidence are missing.

Limitations that must remain explicit:
- No upstream licence terms were independently verified in this repository-only pass.
- The PDF content was not fully inspected; only metadata/header-level screening is claimed.
- The compressed `.fmx` HTML/WASM payload was not decompressed or audited.
- Embedded compiled/bundled artifacts and third-party skills remain unresolved.
- Git blob IDs are not raw-file SHA-256 digests.
- The report does not constitute legal advice or proof that every item is owned or unowned.

Recommended release rule: preserve all files internally, but build public packages only from a reviewed per-file allowlist with verified author/source, immutable revision, licence text, modification history and redistribution permission. No licence should be inferred or invented.

## 4. Oracle and integration dependencies

### PR #13

Exact-head workflow run `52172793111` completed successfully. Its job passed checkout, whitespace/patch checks, JavaScript syntax, Control Center inline-JS syntax, and all five root DSP test files. AetherMix tests were skipped because no matching files were present. The job checked out GitHub's PR merge ref, which combined PR #13 head `7ef7c49f...` with parent PR #5 head `48242106...`; it is not a test of PR #13 in isolation from its target parent.

The review records on PR #13 are both `COMMENTED`, not `APPROVED`. Their author is `Markusdexter`, the repository owner/PR author. The review text calls the work independent, but the GitHub review state and author do not establish an independent approval. The review also explicitly acknowledges the separate `assertClose(NaN, 0)` defect.

PR #13's `assertClose`, `errorMetric` and `spectralDelta` retain the non-finite/length-mismatch weaknesses documented in issue #18. The new `computeDC` and `hasNaNOrInf` helpers passing their tests does not clear those comparator defects.

### PR #5 and ancestry

- PR #5 head `482421062bfe3248e0e0407199f05946ad020f02061e6fec72af017bb8d9cca1`.
- Compare to current main `fa13507b...`: diverged, 29 commits ahead and 14 behind; merge base `ae78065b...`.
- Exact-head run `52172704681` failed at root DSP oracle tests because `computeDC` and `hasNaNOrInf` were missing from the harness at that tested tree.
- PR #13 base is an earlier PR #5 branch commit (`64df8075...`), not PR #5's current head. Comparing PR #13 head to PR #5 current head is diverged, 5 commits ahead and 29 behind, with merge base `ae78065b...`.

These are ancestry/integration blockers, not proof of unresolvable textual conflicts. Reconcile deliberately on a new integration branch and rerun checks against the exact resulting tree. Do not merge either PR based only on PR #13's successful stacked run.

## 5. Coordination and ownership status

Live issue/lock inspection found:
- Claims #4 (Control Center), #9 (Oracle contract), #17 (PR13 independent review), #20 (reference architecture), and #21 (ledger recovery) remain open with active status in their claim records, but their stated lease expiries are in the past. Their lock refs still exist. A stale lease is not a handoff or permission to take over.
- Claims #25, #26, #28 and #30 are marked completed/lock-retained. Their lock refs remain. The reports/PRs exist, but lock cleanup is still a manual governance task.
- No explicit release/handoff was found for the stale #4/#9/#17/#20/#21 claims in the inspected comments.
- This audit did not edit any of those claims, their lock refs, or their exclusive paths.

This review was separately claimed under issue #35 with lock `locks/PR31-PR32-INDEPENDENT-AUDIT-20261228`, based on canonical main `fa13507b...`. Its only write target is this report.

## 6. Final recommendations

| Workstream | Disposition | Reason |
|---|---|---|
| PR #31 Lookahead | **HOLD** | Float32 output overflow, overlapping-view corruption, stale evidence metadata, no exact-head CI |
| PR #32 Licence inventory | **HOLD / NO-GO for public distribution** | Useful screening only; rights and embedded payloads remain unresolved |
| Issue #18 Oracle comparators | **OPEN / release blocker** | Non-finite and unequal/empty array false-pass behavior remains in main |
| PR #13 | **HOLD integration** | Exact stacked CI passed, but independent approval absent and base ancestry stale |
| PR #5 | **HOLD integration** | Exact-head CI failed; 29-ahead/14-behind divergence from current main |
| Main | **PRESERVE** | No changes made |

No files were deleted, renamed, moved or overwritten. No historical branch was rewritten. No merge, force-push, or main write occurred.
