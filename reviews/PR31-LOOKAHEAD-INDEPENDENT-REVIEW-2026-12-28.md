# Independent review — PR #31 lookahead DSP stage

**Review date:** 2026-12-28  
**Claim:** issue #37, `PR31-LOOKAHEAD-INDEPENDENT-REVIEW-20261228`  
**Lock:** `locks/PR31-LOOKAHEAD-INDEPENDENT-REVIEW-20261228`  
**Review branch:** `workbench/pr31-lookahead-independent-review-20261228`  
**Review base:** `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`  
**Reviewed PR:** #31, head `e5ca6479ad407fe6e46a363cdc7790ee856af3701a39e25de8ba77a19ce26828`  
**Review mode:** independent, read-only source/test review. No implementation or test files changed.

## 1. Executive conclusion

The lookahead stage has a clear and useful separation between undelayed control and delayed audio. Its basic ring-buffer delay, wraparound, reset, gain alignment and finite-output guards are implemented compactly.

The ten submitted test groups pass against the exact fetched source/test bytes in Node.js v22.16.0. Two additional cases reveal unaddressed behavior-contract issues:

1. **Delayed timeline suppression on invalid current input.** When the current input is non-finite, `processSample` returns zero even if the ring contains a valid sample due for output. It also writes silence into the ring. This suppresses the valid delayed sample now and the invalid sample later, producing an extra dropped output relative to a simple delayed-slot-silence policy. Whether immediate global muting is intended is not specified; the contract must decide and test it explicitly.
2. **Overly broad typed-array acceptance.** `processBlock` accepts all ArrayBuffer views except DataView, including integer and BigInt typed arrays. Integer output buffers silently quantize/truncate floating-point audio. BigInt output buffers can throw during numeric assignment. The audio buffer representation contract is therefore underspecified and unsafe.

**Recommendation: HOLD PR #31 integration until these two findings are resolved or their intended semantics are explicitly documented and tested.** This is not a rejection of the overall design.

## 2. Exact provenance

| Artifact | Exact identity |
|---|---|
| PR #31 head | `e5ca6479ad407fe6e46a363cdc7790ee856af3701a39e25de8ba77a19ce26828` |
| Base main | `fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c` |
| `src/lookahead.mjs` | 3,601 bytes; Git blob `8721ba69d4e9fee4191998107d714ba66ed331279d412794a77cae89d152c349` |
| `src/test-lookahead.mjs` | 6,022 bytes; Git blob `d3bca5b78c7a89cd9d23e4cf6ef21c62125574e9ffb8346fdabf44fd204db25d` |
| `coordination/evidence/DSP-LOOKAHEAD-ITEM-27-2026-12-27.md` | blob `2d03425ee66b0d020550094710aa7f6f0abfc6fe2e3ed56b2c2bdc77d74a647a` |

The source and test bytes were reconstructed from GitHub's exact-ref file readback in an isolated scratch directory. SHA-256 Git object identities were then computed with a SHA-256-format Git object database and matched the two GitHub blob IDs exactly. Scratch file sizes were checked with `wc -c`.

## 3. Verified test execution

Environment: Linux isolated container, Node.js v22.16.0.

Commands:
```sh
node --check lookahead.mjs
node --check test-lookahead.mjs
node test-lookahead.mjs
```

All ten submitted groups passed:

- Exact impulse latency.
- Undelayed control / delayed audio alignment.
- Ring-buffer wraparound.
- Reset / deterministic restart.
- Zero-lookahead behavior.
- Invalid configuration rejection.
- Non-finite input rejection / recovery.
- Invalid gain rejection / timeline preservation.
- Caller-owned block buffers / no input mutation.
- Non-finite output guard.

The local execution used files whose Git blob identities match the exact fetched PR #31 source/test blobs. This verifies the submitted test program locally; it does not substitute for GitHub Actions on the PR head.

## 4. Finding A — invalid current input suppresses valid delayed output

**Severity:** P1 correctness/contract ambiguity  
**Evidence class:** VERIFIED behavior; intended policy UNKNOWN.

In `processSample(inputSample, smoothedGain)`, the ring read happens before validation, and a valid current input is written (or zero is written for invalid input). The function then returns zero when `!validInput || !validGain`, before applying the gain to `delayedSample`.

Reproduction using the exact source blob:

```js
const stage = createLookahead(48000, 2 / 48); // two-sample delay
const actual = [
  stage.processSample(10, 1),
  stage.processSample(20, 1),
  stage.processSample(NaN, 1)
];
console.log(actual); // [0, 0, 0]
```

Under the common streaming-delay contract where an invalid input is replaced with silence in its own ring slot, the expected sequence is `[0, 0, 10]`: the valid sample from time zero is due at time two, while the NaN should become silence at its own due time.

The current behavior drops the valid sample due at time two and also enqueues silence for the NaN's future slot. It therefore changes the timeline and can cause a dropout longer than the invalid input itself.

**Required decision:**
- Preferred default: validate current input, enqueue zero when invalid, increment the invalid counter, but still emit the previously queued delayed sample if that delayed sample and the current gain are valid.
- Alternative: if immediate fail-closed muting is an intentional safety rule, document that it deliberately discards the currently due delayed sample and define how the later invalid slot is represented. Add a dedicated policy test so callers can rely on it.

**Required regression:** use at least a two-sample delay, enqueue two valid nonzero samples, inject NaN/+Infinity/-Infinity, and assert both the current delayed output and the later invalid slot. Repeat with a valid gain and invalid gain separately.

## 5. Finding B — typed-array representation is too permissive

**Severity:** P1 API/data-integrity contract  
**Evidence class:** VERIFIED behavior.

`isTypedArray` returns true for integer typed arrays as well as Float32Array and Float64Array. `processBlock` accepts them for input, output and gain arrays without checking numeric sample representation.

Reproduction with zero delay:

```js
const stage = createLookahead(48000, 0);
const input = new Float32Array([0.75, 1.25, -0.5, 2]);
const output = new Uint8Array(4);
stage.processBlock(input, 1, output);
console.log(Array.from(output)); // [0, 1, 0, 2]
```

The method returns successfully, but fractional and negative audio samples are lost. An integer typed array is not a suitable transparent audio output buffer for this API unless an explicit quantization/scaling contract exists.

BigInt typed arrays also pass the current type guard; assigning a Number result into a BigInt typed output can throw a TypeError during block processing, after earlier output samples may already have been written.

**Recommendation:** require Float32Array or Float64Array for input and output, and require either a finite scalar Number or a Float32Array/Float64Array for per-sample gains. Alternatively, document explicit conversion/quantization rules and make those conversions deliberate. Reject unsupported representations before processing any sample so malformed buffers cannot produce partial output.

**Required regression:** reject Uint8Array, Int16Array, BigInt64Array and DataView for audio input/output/gains as applicable; preserve acceptance of Float32Array and Float64Array; verify rejection happens before any output sample or ring state changes.

## 6. Other reviewed properties

| Property | Review result |
|---|---|
| Constructor bounds | Explicit finite sample-rate and lookahead checks; cap is documented |
| Delay length | Rounded sample count; actual delay is exposed via getters |
| Ring wraparound | Covered by submitted deterministic test |
| Reset | Clears ring and pointer; invalid counter remains cumulative (not documented as resettable) |
| Gain alignment | Valid control sample at time t is applied to audio delayed by configured sample count |
| Input mutation | Submitted test confirms ordinary non-aliased input is not modified |
| Allocation-free sample path | No explicit allocation visible in `processSample`; code inspection only |
| Block allocation | Caller-owned output; no explicit output allocation in `processBlock` |
| Channel model | Single stream per instance; evidence correctly says one instance per channel and linked gain is required |
| Overflow | Non-finite multiplication result fails closed to zero |
| Invalid gain | Queues valid input but silences current output; test confirms subsequent timing for one-sample delay |
| Multi-channel integration | Not implemented or claimed |

Additional API clarifications recommended:
- State whether `reset()` also resets `invalidCount`; current behavior retains the cumulative count.
- State whether in-place input/output aliasing is supported and test it if supported.
- Clarify that nonzero millisecond values can round to zero samples at low sample rates or very short lookahead settings.
- Clarify whether gain arrays must be floating-point and whether gains are strictly non-negative linear amplitudes.

## 7. CI and integration status

- No GitHub Actions run is associated with exact PR #31 head `e5ca6479ad407fe6e46a363cdc7790ee856af3701a39e25de8ba77a19ce26828` in the pull-request event query.
- The repository-quality workflow is present on PR #5's workbench branch, not on canonical `main`, which is PR #31's base.
- The implementation owner's evidence explicitly records local Node tests and no exact-head CI pass. This is accurate and should remain so.
- PR #31 is a draft and unmerged.
- No benchmark was independently repeated in this review. The author's reported scalar microbenchmark is informational, not an audio callback performance guarantee.

## 8. Required acceptance before integration

1. Decide and document invalid-current-input semantics.
2. Add the delayed-slot regression described in Finding A.
3. Restrict or explicitly define supported typed-array representations.
4. Add preflight rejection tests for unsupported buffer types and verify no partial writes/state mutation.
5. Run `node --check` and the lookahead tests after changes.
6. Run every root `src/test-*.mjs` test.
7. Obtain exact-head GitHub Actions after the quality workflow exists on the target base.
8. Obtain independent re-review of the revised exact head.

## 9. Scope and limitations

- No source, test, ledger, STATE, Control Center, PR #5 or PR #13 files were modified.
- No PR #31 code was changed.
- No merge, force-push, deletion or main write occurred.
- Exact source/test Git blob identities were matched after reconstruction.
- The ten submitted tests and two additional probes ran locally on Node.js v22.16.0.
- No browser, iOS Safari, audio-device, real-time callback, multi-channel host integration or full repository CI test was run.
- GitHub Actions remains unverified for the exact PR #31 head.

**Disposition:** implementation architecture is promising, but PR #31 should remain draft until the two behavior-contract findings are addressed and exact-head CI is available.
