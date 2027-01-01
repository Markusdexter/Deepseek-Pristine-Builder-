/**
 * AetherMix Pro v3.1 (V31-5) — Dynamic Lazy-Loading Registry for Studio Panels
 * Defers 58 rarely-used / secondary studio panel modules out of the critical cold-load
 * path via ES dynamic import(). Panels load on-demand when their Studio Suite tab is
 * opened, via loadAll(), or during post-TTI idle time.
 */

export const LAZY_PANEL_GROUPS = Object.freeze({
  dsp: [
    "./dsp/dsp-ui.js",
    "./dsp/spectral-ducking-ui.js",
    "./pdc-ui.js",
    "./dsp/track-tools-ui.js",
    "./sidechain-ui.js",
    "./dsp/resonance-notch-ui.js",
    "./dsp/headroom-budget-ui.js",
    "./dsp/ms-imager-ui.js",
    "./low-latency-ui.js",
    "./dsp/stem-ducking-matrix-ui.js",
    "./dsp/multiband-limiter-ui.js",
    "./dsp/modulation-matrix-ui.js",
    "./dsp/demasking-autoeq-ui.js",
    "./dsp/spectral-dereverb-ui.js",
    "./dsp/pitch-autotuner-ui.js",
    "./dsp/stem-separator-ui.js",
    "./dsp/analog-media-master-ui.js",
    "./dsp/convolution-reverb-ui.js",
    "./dsp/multiband-transient-shaper-ui.js",
    "./dsp/conv-worklet-ui.js",
    "./dsp/spectral-deesser-ui.js"
  ],
  analysis: [
    "./qc-report-ui.js",
    "./analysis/bark-cmaes-ui.js",
    "./analysis/bark-ref-match-ui.js",
    "./analysis/phase-sub-ui.js",
    "./analysis/mix-readiness-ui.js",
    "./analysis/abc-comparator-ui.js",
    "./analysis/spectral-match-blender-ui.js",
    "./analysis/downmix-qc-ui.js",
    "./analysis/translation-sim-ui.js",
    "./analysis/chord-key-detector-ui.js",
    "./broadcast-compliance-ui.js",
    "./stem-loudness-optimizer-ui.js",
    "./reference-playlist-ui.js"
  ],
  spatial: [
    "./dsp/binaural-hrtf-ui.js",
    "./adm-bwf-ui.js",
    "./dsp/spatial-object-panner-ui.js"
  ],
  export: [
    "./stem-ref-ui.js",
    "./album-sequencer-ui.js",
    "./project-archive-ui.js",
    "./delivery-verifier-ui.js",
    "./multi-platform-batch-ui.js",
    "./rf64-export-ui.js",
    "./mastering-certificate-ui.js",
    "./interchange-export-ui.js",
    "./release-bundle-ui.js"
  ],
  workflow: [
    "./v16-studio-ux.js",
    "./midi-ui.js",
    "./preset-morph-ui.js",
    "./clip-editing-ui.js",
    "./session-templates-ui.js",
    "./workspace-presets-ui.js",
    "./macro-morph-pad-ui.js",
    "./session-diff-ui.js",
    "./stem-organizer-ui.js",
    "./comping-lanes-ui.js",
    "./mix-notes-ui.js",
    "./collab-session-merge-ui.js",
    "./mackie-hui-bridge-ui.js"
  ]
});

const loadedSet = new Set();
const inFlight = new Map();

export function getAllLazySpecifiers() {
  return Object.values(LAZY_PANEL_GROUPS).flat();
}

export function getLazyStats() {
  const total = getAllLazySpecifiers().length;
  return { total, loaded: loadedSet.size, deferred: total - loadedSet.size };
}

async function loadSpecifier(spec) {
  if (loadedSet.has(spec)) return;
  if (inFlight.has(spec)) return inFlight.get(spec);
  const p = import(spec)
    .then(() => { loadedSet.add(spec); })
    .catch((err) => { console.error("AetherMix lazy panel failed:", spec, err); })
    .finally(() => { inFlight.delete(spec); });
  inFlight.set(spec, p);
  return p;
}

export async function loadTabPanels(tabKey) {
  const list = LAZY_PANEL_GROUPS[tabKey] || [];
  await Promise.all(list.map(loadSpecifier));
  if (typeof window !== "undefined" && window.AetherMixCoherence) {
    window.AetherMixCoherence.organizeStudioPanels();
  }
  return getLazyStats();
}

export async function loadAllLazyPanels() {
  const all = getAllLazySpecifiers();
  // Load in batches of 12 to avoid saturating HTTP/1.1 connection pool
  for (let i = 0; i < all.length; i += 12) {
    await Promise.all(all.slice(i, i + 12).map(loadSpecifier));
  }
  if (typeof window !== "undefined" && window.AetherMixCoherence) {
    window.AetherMixCoherence.organizeStudioPanels();
  }
  return getLazyStats();
}

export function initLazyPanels() {
  if (typeof window === "undefined") return;
  window.AetherMixLazy = {
    loadTab: loadTabPanels,
    loadAll: loadAllLazyPanels,
    getStats: getLazyStats,
    groups: LAZY_PANEL_GROUPS
  };

  // On-demand hydration when user clicks any Studio Suite tab
  document.addEventListener("click", (e) => {
    const btn = e.target?.closest?.("#v27StudioSuite [data-v27-tab], #v27StudioSuite [role='tab']");
    if (!btn) return;
    const raw = (btn.dataset.v27Tab || btn.textContent || "").toLowerCase();
    if (raw.includes("dsp") || raw.includes("fx")) loadTabPanels("dsp");
    else if (raw.includes("anal") || raw.includes("qc")) loadTabPanels("analysis");
    else if (raw.includes("spat") || raw.includes("3d")) loadTabPanels("spatial");
    else if (raw.includes("exp") || raw.includes("deliv")) loadTabPanels("export");
    else loadAllLazyPanels();
  });

  // Schedule post-TTI idle background hydration (well after initial interactive paint)
  const schedule = () => setTimeout(() => { loadAllLazyPanels(); }, 1800);
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}
