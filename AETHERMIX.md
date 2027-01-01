# AetherMix Pro

AetherMix Pro lives in [`aethermix-pro/`](aethermix-pro/). It is a browser-based
multi-track mixing and mastering suite written in pure JavaScript, HTML, and CSS
on the Web Audio API. There is no build step and no package install.

This import keeps the project's original git history under that subdirectory.
Existing root files and documents in this repository are unchanged.

The current tree is the **v2.1** release.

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

The unit and Pristine tests currently report **349 pass, 0 fail, 0 skip**.

Headless-Chrome checks (needs Google Chrome and a local server):

```bash
cd aethermix-pro
python3 -m http.server 8765
# in another shell:
node tools/browser-check.mjs http://localhost:8765/
```

`tools/browser-check.mjs` currently reports **131/131** checks. It defaults to
`http://localhost:8765/` when no URL is given, streams progress, and fails
after 60 seconds without progress. See `aethermix-pro/README.md` for the full
argument list.

## v2.1 features

- Multi-track mixer with inserts, aux sends, pan, fader, mute, solo, meters,
  track reorder/rename/color, trim/polarity/width, subgroups, and VCA faders
- Master chain: interactive and dynamic EQ, saturator, LR4 multiband compressor
  with WIDE/BAND/EXT sidechain, phase compensation, and parallel mix, stereo
  imager, true-peak limiter, and mastering DSP
- Interactive 24-band Bark masking analyzer, CMA-ES mastering panel, and
  `.fmx` snapshot UI
- Auto-notch harmonic spur scan for `harmnotch`, plus live resonance suppressor UI
- Adaptive FLAC LPC orders 4/8/12, partitioned Rice coding, and streaming export
- Reference-track Bark matching and loudness-normalized blind A/B
- Golden-audio regression suite across all 28 AudioWorklet kernels and export formats
- Ported v1.8-fixed patches: XSS escaping, closed-loop apply, 32-bit BWF,
  rendered-master delivery audit, and stem WAV headers
- 24-band Bark psychoacoustics with Schroeder spreading and the `sub80bus`
  parallel engine
- CMA-ES mastering optimizer, portable `.fmx` snapshots, `harmnotch`, and the
  headless audio QA assertion library
- Red Book DDP 2.00 export, FLAC stems in `.aethermix`, draggable timeline fade
  handles, accessibility and undo for archive import and sidechain routes, and
  the `chebyshaper` and `hilbertwide` inserts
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

Roadmap tally: **180 done, 5 pending, 5 N/A**.

Pristine and roadmap documents:

- [`aethermix-pro/docs/PRISTINE_SPEC.md`](aethermix-pro/docs/PRISTINE_SPEC.md)
- [`aethermix-pro/docs/PRISTINE_AUDIT.md`](aethermix-pro/docs/PRISTINE_AUDIT.md)
- [`aethermix-pro/docs/ROADMAP.md`](aethermix-pro/docs/ROADMAP.md)

## Build documents

The AetherMix Pro build follows this repository's documents, including
[`LOCKED IN LAW RULES.md`](LOCKED%20IN%20LAW%20RULES.md),
[`golden-curves.json`](golden-curves.json),
[`100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md`](100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md),
and the related root docs.
