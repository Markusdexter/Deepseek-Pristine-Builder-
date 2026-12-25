# AetherMix Pro

AetherMix Pro lives in [`aethermix-pro/`](aethermix-pro/). It is a browser-based
multi-track mixing and mastering suite written in pure JavaScript, HTML, and CSS
on the Web Audio API. There is no build step and no package install.

This import keeps the project's original git history under that subdirectory.
Existing root files and documents in this repository are unchanged.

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
node --test tests/*.test.mjs
```

The DOM-free DSP unit tests currently report 57/57 passing.

Headless-Chrome checks (needs Google Chrome and a local server):

```bash
cd aethermix-pro
python3 -m http.server 8765
# in another shell:
node tools/browser-check.mjs
```

`tools/browser-check.mjs` defaults to `http://localhost:8765/` when no URL is
given. See `aethermix-pro/README.md` for the full argument list.

## Build documents and staged integration

The AetherMix Pro build follows this repository's documents, including
[`LOCKED IN LAW RULES.md`](LOCKED%20IN%20LAW%20RULES.md),
[`golden-curves.json`](golden-curves.json),
[`100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md`](100_x5f_Algorithms_x5f_Maths_x5f_and_x5f_Implementation_x5f_Order.md),
and the related root docs.

Integration is staged. This branch lands the existing suite (mixer, master
chain, BS.1770 / true-peak metering, reference matching, offline WAV export,
presets, undo/redo, assistant, and automation lanes). Later stages — interactive
and dynamic EQ, mixer subgroups/VCA, mastering DSP, analysis, PWA, and Pristine
spec conformance — will be pushed to the same `aethermix-pro` branch.
