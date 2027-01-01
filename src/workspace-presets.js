/**
 * AetherMix Pro v2.3 Milestone 5 (V23-5) — Full Keyboard Studio Navigation
 * & Collapsible Rack Workspace Presets (Mix / Master / QC / All).
 */

export const WORKSPACE_PRESETS = Object.freeze({
  all: { id: "all", label: "All Panels", hotkey: "Alt+0", visiblePanels: null },
  mix: {
    id: "mix",
    label: "Mix View",
    hotkey: "Alt+1",
    visiblePanels: [
      "sidechainRouterPanel", "clipEditPanel", "v21ResonanceNotchPanel",
      "v22HeadroomPanel", "v23LowLatencyPanel", "v23MsImagerPanel",
    ],
  },
  master: {
    id: "master",
    label: "Master View",
    hotkey: "Alt+2",
    visiblePanels: [
      "barkCmaPanel", "v21BarkRefBlindPanel", "v22PhaseSubPanel",
      "v22TemplatesPanel", "v23MsImagerPanel", "v23AbcPanel", "v23BatchMasterPanel",
    ],
  },
  qc: {
    id: "qc",
    label: "QC & Delivery",
    hotkey: "Alt+3",
    visiblePanels: [
      "qcReportPanel", "v22ReadinessPanel", "v22DeliveryPanel",
      "v23BatchMasterPanel", "albumSequencerPanel", "projectArchivePanel",
    ],
  },
});

export function resolveHotkeyPreset(ev) {
  if (!ev || !ev.altKey) return null;
  if (ev.key === "0") return "all";
  if (ev.key === "1") return "mix";
  if (ev.key === "2") return "master";
  if (ev.key === "3") return "qc";
  return null;
}

export class WorkspacePresetManager {
  constructor(initialPreset = "all") {
    this.activePreset = WORKSPACE_PRESETS[initialPreset] ? initialPreset : "all";
    this.overrides = new Map();
  }

  setPreset(presetId) {
    if (!WORKSPACE_PRESETS[presetId]) throw new Error("Unknown workspace preset: " + presetId);
    this.activePreset = presetId;
    this.overrides.clear();
    return WORKSPACE_PRESETS[presetId];
  }

  isPanelExpanded(panelId) {
    if (this.overrides.has(panelId)) return this.overrides.get(panelId);
    const preset = WORKSPACE_PRESETS[this.activePreset];
    if (!preset || !preset.visiblePanels) return true;
    return preset.visiblePanels.includes(panelId);
  }

  togglePanel(panelId) {
    const next = !this.isPanelExpanded(panelId);
    this.overrides.set(panelId, next);
    return next;
  }
}
