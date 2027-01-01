# AetherMix Pro

AetherMix Pro lives in [`aethermix-pro/`](aethermix-pro/). It is a browser-based
multi-track mixing and mastering suite written in pure JavaScript, HTML, and CSS
on the Web Audio API. There is no build step and no package install.

This import keeps the project's original git history under that subdirectory.
Existing root files and documents in this repository are unchanged.

The current tree is the **v3.1** hardening release. See
[`aethermix-pro/docs/RELEASE-3.0.md`](aethermix-pro/docs/RELEASE-3.0.md)
for the major-release summary and
[`aethermix-pro/docs/HARDENING-3.1.md`](aethermix-pro/docs/HARDENING-3.1.md)
for the v3.1 hardening report.

## Run

ES modules and AudioWorklets must be served over HTTP. Opening `index.html`
from disk (`file://`) will not load them.

```bash
cd aethermix-pro && python3 -m http.server
```

Then open http://localhost:8000 in a browser. Use **Demo Session** to load
synthesized stems, or drop WAV, MP3, FLAC, or OGG files onto the page.

## Test

From the repository root:

```bash
cd aethermix-pro
node --test tests/*.test.mjs tests/pristine/*.test.mjs
```

The unit and Pristine tests currently report **483 pass, 0 fail, 0 skip**.

Golden DSP checks:

```bash
cd aethermix-pro
node tools/dsp-golden-bench.mjs
```

The golden DSP benchmark currently reports **6/6**. Line counts are
reproducible with `node tools/metrics.mjs` (see
[`aethermix-pro/docs/METRICS.md`](aethermix-pro/docs/METRICS.md)).
`node tools/ci.mjs` runs the unit suite, golden checks, and metrics together.
The example GitHub Actions workflow lives in
[`aethermix-pro/docs/ci-workflow.example.yml`](aethermix-pro/docs/ci-workflow.example.yml)
only.

Headless-Chrome checks (needs Google Chrome and a local server):

```bash
cd aethermix-pro
python3 -m http.server 8765
# in another shell:
node tools/browser-check.mjs http://localhost:8765/
```

`tools/browser-check.mjs` currently reports **180/180** checks. It defaults to
`http://localhost:8765/` when no URL is given, streams progress, and fails
after 60 seconds without progress. See `aethermix-pro/README.md` for the full
argument list.

## v3.1 features

- Multi-track mixer with inserts, aux sends, pan, fader, mute, solo, meters,
  track reorder/rename/color, trim/polarity/width, subgroups, and VCA faders
- Master chain: interactive and dynamic EQ, saturator, LR4 multiband compressor
  with WIDE/BAND/EXT sidechain, phase compensation, and parallel mix, stereo
  imager, true-peak limiter, and mastering DSP
- Real E2E journey with measured release-bundle metrics
- Leak audit
- WCAG 2.1 AA with 0 violations
- 6-parser fuzzing plus a FLAC STREAMINFO OOM guard
- Lazy-load: -64% startup modules and -37% TTI
- Core 29,402 / full app 50,885 lines (see `docs/HARDENING-3.1.md`)
- Dark-mix-aware closed-loop band gating
- Zero-latency partitioned convolution worklet
- Spectral de-esser
- OpenTimelineIO and DAWproject export
- Reference playlist with a genre classifier
- One-click release bundle (WAV+FLAC+ADM+certificate+QC)
- Closed-Loop Master convergence fix: inactive-band detection, EQ/dynamics
  before the final loudness and TP stage, and a monotonic acceptance gate;
  it now converges to -14.0 LUFS in 3 passes instead of a bounded stop
- Partitioned FFT convolution reverb with an IR loader
- 3-band transient shaper
- Stem loudness and DR optimizer
- Mackie/HUI MIDI bridge
- Mastering certificate with an HTML/SVG spec sheet
- Reproducible metrics (`tools/metrics.mjs`, `docs/METRICS.md`)
- Scale-locked pitch and formant auto-tuner (YIN + TD-PSOLA)
- HPSS plus mid-side stem separation
- Vinyl RIAA and lathe plus cassette simulation
- Collaborative CRDT session merge
- Golden DSP benchmark with `tools/ci.mjs` (example workflow in `docs/` only)
- Chord and key detector with harmonic clash warnings
- Spectral de-reverb
- 3D spatial object panner to ADM BWF
- Broadcast compliance auto-fixer (EBU R128 -23/±0.5/-1 dBTP, ATSC A/85
  -24/±2/-2, ARIB TR-B32 -24/±1/-1, OP-59 -24/±1/-2)
- Mix notes with a JSON review pack
- UI coherence pass: a 5-tab studio suite with 0 overlaps
- Binaural 5.1/7.1.4 HRTF virtual room monitor
- ADM BWF (`axml`/`chna`) writer and verifier
- Real-time de-masking auto-EQ
- Multi-take comping lanes with swipe-comp
- Headless CLI batch mastering runner (`tools/aethermix-cli.mjs`)
- Perf pass 2: waveform 25.9x, Bark RFFT 1.64x, bit-exact
- 4-band lookahead true-peak multiband limiter (`mblimiter`, the 31st kernel)
- Streaming RF64/W64 output over 4 GB with automatic fallback, plus 5.1 export
- Translation simulator
- LFO and envelope modulation matrix
- Stem auto-coloring, grouping, and cue-marker export (CSV/Reaper/Pro Tools)
- Performance pass: spectrum draw 7.8x faster, live LUFS 2x, bit-exact
- Audit sweep with 5 metering and boundary fixes: true-peak edges and symmetry,
  LUFS short items, inclusive gate and 5.1 weighting, empty resample, and a
  4 GB WAV guard (see [`aethermix-pro/docs/AUDIT-v2.4.md`](aethermix-pro/docs/AUDIT-v2.4.md))
- Multi-reference spectral match blender
- Stem ducking matrix
- Downmix QC suite (Lo/Ro, Lt/Rt, mono)
- X/Y macro morph pad
- Session diff and snapshot history
- M/S dynamic EQ and band-split imager (`msdynimager`, the 30th kernel) with a
  goniometer
- Low-latency monitoring mode
- Multi-platform batch master renderer for Spotify, Apple, Club, and EBU, with
  BS.1770 and 4x true-peak ceilings
- A/B/C comparator with a Bark diff
- Keyboard navigation and Mix/Master/QC workspaces
- Web Worker export offload
- 36-bit FLAC `totalSamples` fix, verified with a 61-minute render
- True-peak multi-stem bus limiter (`stembuslim`, the 29th kernel) with a
  headroom budget visualizer
- Phase-alignment and sub-mono crossover visualizer
- Session template library with 6 genre chains via `.fmx`
- Streaming FLAC export and delivery metadata verifier
- Mix-readiness checklist with one-click fixes
- Blind A/B live transport in the Reference panel
- De-flaked live dynamic EQ browser check
- Interactive 24-band Bark masking analyzer, CMA-ES mastering panel, and
  `.fmx` snapshot UI
- Auto-notch harmonic spur scan for `harmnotch`, plus live resonance suppressor UI
- Adaptive FLAC LPC orders 4/8/12, partitioned Rice coding, and streaming export
- Reference-track Bark matching and loudness-normalized blind A/B
- Golden-audio regression suite across AudioWorklet kernels and export formats
- Ported v1.8-fixed patches: XSS escaping, closed-loop apply, 32-bit BWF,
  rendered-master delivery audit, and stem WAV headers
- Red Book DDP 2.00 export, FLAC stems in `.aethermix`, draggable timeline fade
  handles, accessibility and undo for archive import and sidechain routes, and
  the `chebyshaper` and `hilbertwide` inserts
- External sidechain routing, album sequencer, crossfeed/HRTF, clip fades,
  `.aethermix` archives, console bus, sub synth, QC report, and stereo field
- Live linear-phase FIR EQ, real-time STFT ducking/resonance, EQ overlay
  upgrades, stem ZIP export, WebMIDI learn, and snapshot morphing
- Automatic plugin delay compensation, track repair, and phase-vocoder time/pitch
- Delivery spec PASS/FAIL audit, signal-priority hierarchy audit, master A/B,
  keyboard-shortcut overlay, timeline markers, and zoom
- Automation lanes with Off/Read/Write/Touch/Latch and sample-accurate playback
- BS.1770 / true-peak / LRA metering, loudness graph, and vectorscope
- Analysis Lab: spectrogram, whole-file report, tempo/onsets, masking,
  smart assistant, multi-reference matching, long-term room resonance detector,
  and closed-loop mastering assistant
- Offline WAV, Opus, and stems export, including BWF/iXML metadata
- Presets, undo/redo, IndexedDB sessions, PWA manifest/service worker, and CPU monitor

Roadmap tally: **192 done, 5 pending, 5 N/A**.

Pristine and roadmap documents:

- [`aethermix-pro/docs/PRISTINE_SPEC.md`](aethermix-pro/docs/PRISTINE_SPEC.md)
- [`aethermix-pro/docs/PRISTINE_AUDIT.md`](aethermix-pro/docs/PRISTINE_AUDIT.md)
- [`aethermix-pro/docs/ROADMAP.md`](aethermix-pro/docs/ROADMAP.md)
- [`aethermix-pro/docs/AUDIT-v2.4.md`](aethermix-pro/docs/AUDIT-v2.4.md)
- [`aethermix-pro/docs/METRICS.md`](aethermix-pro/docs/METRICS.md)
- [`aethermix-pro/docs/RELEASE-3.0.md`](aethermix-pro/docs/RELEASE-3.0.md)
- [`aethermix-pro/docs/HARDENING-3.1.md`](aethermix-pro/docs/HARDENING-3.1.md)

## Build documents

The AetherMix Pro build follows this repository's documents, including
[`LOCKED IN LAW RULES.md`](LOCKED%20IN%20LAW%20RULES.md),
[`golden-curves.json`](golden-curves.json),
[`100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md`](100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md),
and the related root docs.
