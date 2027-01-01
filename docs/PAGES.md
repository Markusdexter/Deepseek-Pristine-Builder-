# GitHub Pages publish folder

The GitHub Pages workflow `pages-build-deployment` builds this repository from `./docs`.
That folder was missing on main, so the Jekyll build failed with `ENOENT /github/workspace/docs`.

This repository cannot change Pages settings through the API. The configured source folder is therefore provided here.

Site content: the AetherMix Pro static runtime (`index.html`, `src/`, `icons/`, `manifest.webmanifest`, `sw.js`) copied from `aethermix-pro/`. That is the only complete browser app on main. `.nojekyll` keeps Pages from running the copied files through Jekyll.

The development source of truth remains `aethermix-pro/`. This folder is the Pages publish copy.
