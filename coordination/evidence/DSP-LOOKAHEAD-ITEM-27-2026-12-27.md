# DSP item 27 — Lookahead implementation evidence

**Status:** implementation and local deterministic oracles pass; GitHub Actions verification pending because the canonical base does not yet contain the repository-quality workflow.

## Provenance

- Repository: `Markusdexter/Deepseek-Pristine-Builder-`
- Canonical base: `main@fa13507b1c9465eb2f37920002cd920f59033205fb833130b0d53d5795d24f3c`
- Implementation branch: `workbench/dsp-lookahead-item-27-20261227`
- Current implementation head: `7f0286ec569351c989fae0c718e055f1b0ffcffe974423c786d196169056f193`
- Claim: issue [#30](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/issues/30)
- Lock ref: `locks/DSP-LOOKAHEAD-ITEM-27-20261227`
- Pull request: [#31](https://github.com/Markusdexter/Deepseek-Pristine-Builder-/pull/31), draft, base `main`
- Compare against base: 3 commits ahead, 0 behind; exactly 2 added files; 240 additions; 0 deletions.

## Exact source identities

| Path | UTF-8 bytes | Git SHA-256 blob |
|---|---:|---|
| `src/lookahead.mjs` | 3,601 | `8721ba69d4e9fee4191998107d714ba66ed331279d412794a77cae89d152c349` |
| `src/test-lookahead.mjs` | 6,022 | `d3bca5b78c7a89cd9d23e4cf6ef21c62125574e9ffb8346fdabf44fd204db25d` |

Both Git blob identities were independently reproduced locally with a SHA-256-format Git object database using `git hash-object`; they match the GitHub contents API read-back.

## Implementation contract

- Fixed-capacity `Float64Array` ring storage allocated once at construction.
- Exact delay is `round(sampleRate * lookaheadMs / 1000)`; zero lookahead is immediate gain application.
- Current smoothed linear gain is supplied by the undelayed control path and applied to the delayed audio sample.
- `processSample` does not allocate; `processBlock` writes into caller-owned typed-array output and does not allocate.
- Runtime non-finite input, negative/non-finite gain, and non-finite multiplication results fail closed to zero and increment an invalid counter.
- Configuration bounds: sample rate (0, 384000] Hz; lookahead [0, 250] ms.
- The module is a single-stream delay stage. Stereo-linked use requires one instance per channel and the same gain control on each channel; no multi-channel wrapper is claimed.
- The detector and smoothing stages remain separate and are composed using the existing gain-computer/ballistics modules.

## Reproducible local verification

Environment: Node.js v22.16.0.

Commands:
```sh
node --check src/lookahead.mjs
node --check src/test-lookahead.mjs
node src/test-lookahead.mjs
```

Observed output:
```text
Exact impulse latency: PASS (3 samples)
Undelayed control / delayed audio alignment: PASS
Ring-buffer wraparound: PASS
Reset / deterministic restart: PASS
Zero-lookahead behavior: PASS
Invalid configuration rejection: PASS
Non-finite input rejection / recovery: PASS
Invalid gain rejection / timeline preservation: PASS
Caller-owned block buffers / no input mutation: PASS
Non-finite output guard: PASS
Lookahead DSP oracles: ALL PASS
```

The first local test run exposed an incorrect expected value in the invalid-gain timeline test. The implementation correctly emitted the already queued sample at its exact delay; the regression expectation was corrected in the second test commit. The final test file hash above is the corrected file, and the final run passed all checks.

## CI status and limitation

No Actions run is currently associated with the PR #31 head. The repository-quality workflow file `.github/workflows/repository-quality.yml` is present on PR #5's branch but is not present on canonical `main` (the contents lookup on `main` returned 404). PR #31 targets `main`, so no exact-head CI result can currently be claimed. The workflow definition inspected on PR #5 includes root DSP test discovery via `src/test-*.mjs`, which would include this new test once the workflow is available on the target base.

The isolated execution container could not resolve `github.com`; the tests were instead run against locally reconstructed files. Exact local Git blob hashes match the GitHub read-back, establishing that the tested source and test bytes match the committed files.

## Performance, security and licensing

- No third-party dependencies, network access, file access, or dynamic code execution.
- Per-sample allocation-free behavior is established by code inspection, not by a measured allocation benchmark.
- A local scalar throughput microbenchmark was run; results and limitations are recorded below.
- New code is original in-repository implementation; no third-party assets or copied code were introduced.
- Invalid runtime values fail closed, but exceptions are still used for invalid construction and malformed block-buffer contracts. Callers must validate configuration and block shapes off the audio thread.

## Unresolved risks / follow-up

1. Obtain exact-head GitHub Actions verification after the repository-quality workflow is available on the PR base.
2. Consider a multi-channel wrapper with linked stereo gain and explicit channel-count preparation.
3. Benchmark sample and block throughput on supported desktop/mobile runtimes before making performance claims.
4. Decide whether the 250 ms maximum lookahead and 384 kHz sample-rate cap should become shared project-wide constants.
5. The gain smoother is caller-supplied; this stage does not prove detector lookahead or gain-envelope quality by itself.

No existing files were modified, no main writes occurred, and no merge or deletion was performed.


## Local throughput probe (informational, not a platform guarantee)

Environment: Node.js v22.16.0 in the isolated execution container; CPU model and power state were not captured.

- Warm-up: 500,000 sample calls.
- Measured: 3 runs × 5,000,000 `processSample` calls.
- Median: **6.69 ns/sample**, approximately **149.39 million samples/second**.
- Individual runs: 6.11, 6.69 and 6.75 ns/sample.
- A running checksum was accumulated to retain observable output work.
- This is a microbenchmark of the scalar JS method, not a full DAW/audio callback benchmark. It does not measure browser/iOS Safari, stereo interleaving, cache contention, garbage collection under a host workload, or end-to-end DSP chain latency.

Reproduction:
```js
import { createLookahead } from './src/lookahead.mjs';
const n = 5_000_000;
const stage = createLookahead(48000, 5);
let sink = 0;
for (let i = 0; i < 500_000; i++) sink += stage.processSample((i & 255) / 255, 0.9);
const times = [];
for (let run = 0; run < 3; run++) {
  const start = process.hrtime.bigint();
  for (let i = 0; i < n; i++) sink += stage.processSample((i & 255) / 255, 0.9);
  times.push(Number(process.hrtime.bigint() - start) / n);
}
times.sort((a, b) => a - b);
console.log({ medianNsPerSample: times[1], sink });
```
