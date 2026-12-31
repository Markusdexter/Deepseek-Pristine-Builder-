/**
 * AetherMix Pro — Platform entry (v1.3)
 * Loaded before ui.js so the hidden-tab animation-frame throttle is installed before the
 * visualizer loop starts. Boots the platform UI after DOMContentLoaded.
 */
import { installHiddenTabThrottle } from "./perf-monitor.js";
import { installIrManager } from "./ir-manager.js";

installHiddenTabThrottle();
installIrManager();

window.addEventListener("DOMContentLoaded", () => {
  import("./platform-ui.js")
    .then((m) => m.initPlatform())
    .catch((err) => console.error("AetherMix: platform init failed", err));
});
