/**
 * AetherMix Pro — Service Worker (v1.3 platform)
 *
 * Offline app shell caching with versioned cache names. All URLs are resolved relative to the
 * service worker's own location, so the app works when hosted from a subpath
 * (e.g. https://user.github.io/aethermix-pro/).
 *
 * Strategy:
 *   - install: pre-cache the shell (HTML, JS, CSS, manifest, icons)
 *   - activate: delete old aethermix caches, take control of open clients
 *   - fetch (same-origin GET): stale-while-revalidate for shell assets, network-first for navigations
 *     with cached index fallback when offline
 *   - message "SKIP_WAITING": activate a waiting update immediately
 */

const VERSION = "1.3.0-platform.1";
const CACHE_PREFIX = "aethermix-shell-";
const CACHE_NAME = CACHE_PREFIX + VERSION;

const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./src/styles.css",
  "./src/platform.css",
  "./src/ui.js",
  "./src/panels.js",
  "./src/audio-engine.js",
  "./src/effects.js",
  "./src/fx-extra.js",
  "./src/metering.js",
  "./src/exporter.js",
  "./src/storage.js",
  "./src/audio-assert.js",
  "./src/analysis/bark-cmaes-ui-core.js",
  "./src/analysis/bark-cmaes-ui.js",
  "./src/dsp/resonance-notch-ui.js",
  "./src/analysis/bark-ref-match.js",
  "./src/analysis/bark-ref-match-ui.js",
  "./src/dsp/stem-bus-limiter-v22.js",
  "./src/dsp/headroom-budget-ui.js",
  "./src/analysis/phase-sub-visualizer.js",
  "./src/analysis/phase-sub-ui.js",
  "./src/session-templates.js",
  "./src/session-templates-ui.js",
  "./src/delivery-verifier.js",
  "./src/delivery-verifier-ui.js",
  "./src/analysis/mix-readiness.js",
  "./src/analysis/mix-readiness-ui.js",
  "./src/dsp/ms-dyn-imager-v23.js",
  "./src/dsp/ms-imager-ui.js",
  "./src/low-latency-mode.js",
  "./src/low-latency-ui.js",
  "./src/multi-platform-batch.js",
  "./src/multi-platform-batch-ui.js",
  "./src/analysis/abc-comparator.js",
  "./src/analysis/abc-comparator-ui.js",
  "./src/workspace-presets.js",
  "./src/workspace-presets-ui.js",
  "./src/analysis/spectral-match-blender.js",
  "./src/analysis/spectral-match-blender-ui.js",
  "./src/dsp/stem-ducking-matrix.js",
  "./src/dsp/stem-ducking-matrix-ui.js",
  "./src/analysis/downmix-qc.js",
  "./src/analysis/downmix-qc-ui.js",
  "./src/macro-morph-pad.js",
  "./src/macro-morph-pad-ui.js",
  "./src/session-diff.js",
  "./src/session-diff-ui.js",
  "./src/dsp/multiband-limiter-v25.js",
  "./src/dsp/multiband-limiter-ui.js",
  "./src/rf64-wav.js",
  "./src/rf64-export-ui.js",
  "./src/analysis/translation-sim.js",
  "./src/analysis/translation-sim-ui.js",
  "./src/dsp/modulation-matrix.js",
  "./src/dsp/modulation-matrix-ui.js",
  "./src/stem-organizer.js",
  "./src/stem-organizer-ui.js",
  "./src/dsp/binaural-hrtf-v26.js",
  "./src/dsp/binaural-hrtf-ui.js",
  "./src/adm-bwf.js",
  "./src/adm-bwf-ui.js",
  "./src/dsp/demasking-autoeq.js",
  "./src/dsp/demasking-autoeq-ui.js",
  "./src/comping-lanes.js",
  "./src/comping-lanes-ui.js",
  "./src/analysis/chord-key-detector.js",
  "./src/analysis/chord-key-detector-ui.js",
  "./src/dsp/spectral-dereverb.js",
  "./src/dsp/spectral-dereverb-ui.js",
  "./src/dsp/spatial-object-panner.js",
  "./src/dsp/spatial-object-panner-ui.js",
  "./src/broadcast-compliance.js",
  "./src/broadcast-compliance-ui.js",
  "./src/mix-notes.js",
  "./src/mix-notes-ui.js",
  "./src/dsp/pitch-autotuner.js",
  "./src/dsp/pitch-autotuner-ui.js",
  "./src/dsp/stem-separator.js",
  "./src/dsp/stem-separator-ui.js",
  "./src/dsp/analog-media-master.js",
  "./src/dsp/analog-media-master-ui.js",
  "./src/collab-session-merge.js",
  "./src/collab-session-merge-ui.js",
  "./src/dsp/convolution-reverb.js",
  "./src/dsp/convolution-reverb-ui.js",
  "./src/dsp/multiband-transient-shaper.js",
  "./src/dsp/multiband-transient-shaper-ui.js",
  "./src/stem-loudness-optimizer.js",
  "./src/stem-loudness-optimizer-ui.js",
  "./src/mackie-hui-bridge.js",
  "./src/mackie-hui-bridge-ui.js",
  "./src/mastering-certificate.js",
  "./src/mastering-certificate-ui.js",
  "./src/dsp/conv-worklet-kernel.js",
  "./src/dsp/conv-worklet-ui.js",
  "./src/dsp/spectral-deesser.js",
  "./src/dsp/spectral-deesser-ui.js",
  "./src/interchange-export.js",
  "./src/interchange-export-ui.js",
  "./src/reference-playlist.js",
  "./src/reference-playlist-ui.js",
  "./src/release-bundle.js",
  "./src/release-bundle-ui.js",
  "./src/debug-registry.js",
  "./src/a11y-hardening.js",
  "./src/lazy-panels.js",
  "./src/ui-coherence.js",
  "./src/fmx-snapshot.js",
  "./src/flac-codec.js",
  "./src/project-archive.js",
  "./src/project-archive-ui.js",
  "./src/project-archive-session.js",
  "./src/analysis/bark-psychoacoustics.js",
  "./src/analysis/cmaes-master.js",
  "./src/analysis.js",
  "./src/assistant.js",
  "./src/history.js",
  "./src/presets.js",
  "./src/reference.js",
  "./src/worklet-host.js",
  "./src/worklets/limiter-processor.js",
  "./src/worklets/meter-processor.js",
  "./src/worklets/cpu-meter-processor.js",
  "./src/platform.js",
  "./src/platform-ui.js",
  "./src/export-client.js",
  "./src/export-worker.js",
  "./src/resample.js",
  "./src/opus-export.js",
  "./src/opus-mux.js",
  "./src/ir-library.js",
  "./src/ir-manager.js",
  "./src/perf-monitor.js",
  "./src/robustness.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png"
];

const scopeUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cache individually so one missing optional file doesn't fail the whole install.
    await Promise.all(SHELL.map(async (path) => {
      try {
        const res = await fetch(new Request(scopeUrl(path), { cache: "reload" }));
        if (res.ok) await cache.put(scopeUrl(path), res);
      } catch {}
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING" || (event.data && event.data.type === "SKIP_WAITING")) self.skipWaiting();
  if (event.data && event.data.type === "GET_VERSION" && event.source) event.source.postMessage({ type: "SW_VERSION", version: VERSION });
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE_NAME);
        cache.put(scopeUrl("./index.html"), fresh.clone()).catch(() => {});
        return fresh;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(scopeUrl("./index.html"))) || (await cache.match(scopeUrl("./"))) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then((res) => {
      if (res && res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => null);
    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    const res = await network;
    return res || Response.error();
  })());
});
