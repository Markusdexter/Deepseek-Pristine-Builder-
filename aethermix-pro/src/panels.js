/**
 * AetherMix Pro — Feature Panels (pass 2)
 *
 * Wires undo/redo history, the preset manager, the AI mastering assistant and reference
 * matching into the existing UI. All state-changing actions go through the HistoryManager
 * so they can be undone with Ctrl+Z or the toolbar buttons.
 */

import { HistoryManager, bindHistoryKeyboard, bindGestureTracking } from "./history.js";
import {
  PresetManager,
  captureSessionState,
  applySessionState,
  downloadJson
} from "./presets.js";
import { MixAssistant, applySuggestionActions, GENRE_TARGETS } from "./assistant.js";
import { ReferenceMatcher } from "./reference.js";
import { SessionStorage, serializeSessionRecord, applyStoredSession } from "./storage.js";
import { initAnalysisLab } from "./analysis/analysis-panel.js"; // v1.3 ANALYSIS

const $ = (id) => document.getElementById(id);

/**
 * @param {object} ui  Exports from ui.js
 */
export function initPanels(ui) {
  const { engine, syncUIFromEngine, setStatus, ensureAnalyzer, hooks, onTransport, loudnessGraph, vectorscope } = ui;
  engine.init();

  /* ------------------------------------------------------------------ *
   * History
   * ------------------------------------------------------------------ */
  const history = new HistoryManager({
    capture: () => captureSessionState(engine),
    restore: (state) => {
      applySessionState(engine, state);
      syncUIFromEngine();
    },
    limit: 200
  });

  function refreshHistoryButtons(info) {
    const u = $("btnUndo");
    const r = $("btnRedo");
    if (u) {
      u.disabled = !info.canUndo;
      u.title = info.canUndo ? "Undo: " + info.undoLabel + " (Ctrl+Z)" : "Nothing to undo (Ctrl+Z)";
    }
    if (r) {
      r.disabled = !info.canRedo;
      r.title = info.canRedo ? "Redo: " + info.redoLabel + " (Ctrl+Shift+Z)" : "Nothing to redo (Ctrl+Shift+Z)";
    }
    const lab = $("historyLabel");
    if (lab) lab.textContent = info.depth ? info.depth + " step" + (info.depth === 1 ? "" : "s") : "";
  }
  hooks.commitAction = (label, fn) => history.commit(label, fn);
  history.onChange(refreshHistoryButtons);
  refreshHistoryButtons({ canUndo: false, canRedo: false, depth: 0 });

  $("btnUndo").addEventListener("click", () => {
    if (history.undo()) setStatus("Undo.");
  });
  $("btnRedo").addEventListener("click", () => {
    if (history.redo()) setStatus("Redo.");
  });
  bindHistoryKeyboard(history, window, {
    onUndo: () => setStatus("Undo: " + (history.redoLabel() || "")),
    onRedo: () => setStatus("Redo.")
  });

  // Coalesce slider drags / button clicks on mixer and master chain into single undo steps.
  bindGestureTracking(history, document.body);

  // Structural track changes (remove, demo session, file loads, drops) are recorded by
  // diffing snapshots around the action.
  const tracksHost = $("tracksContainer");
  let removeBefore = null;
  tracksHost.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("[data-rm]");
    removeBefore = btn ? captureSessionState(engine) : null;
    if (btn) history.cancelGesture();
  }, true);
  tracksHost.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("[data-rm]");
    if (btn && removeBefore) history.recordSnapshot("Remove track", removeBefore, captureSessionState(engine));
    removeBefore = null;
  }, false);

  const recordLater = (label, before, tries = 0) => {
    setTimeout(() => {
      const after = captureSessionState(engine);
      if (after.tracks.length === before.tracks.length && tries < 20) return recordLater(label, before, tries + 1);
      history.recordSnapshot(label, before, after);
    }, 250);
  };

  // Demo session replaces all tracks.
  const demoBtn = $("btnDemo");
  let demoBefore = null;
  demoBtn.addEventListener("click", () => { demoBefore = captureSessionState(engine); }, true);
  demoBtn.addEventListener("click", () => {
    if (demoBefore) history.recordSnapshot("Load demo session", demoBefore, captureSessionState(engine));
    demoBefore = null;
  }, false);
  hooks.beforeDemo = () => { demoBefore = captureSessionState(engine); };
  $("btnPlay").addEventListener("click", () => {
    if (!demoBefore) return;
    setTimeout(() => {
      if (demoBefore) history.recordSnapshot("Load demo session", demoBefore, captureSessionState(engine));
      demoBefore = null;
    }, 0);
  }, false);

  const fileInput = $("fileInput");
  let loadBefore = null;
  $("btnAddTrack").addEventListener("click", () => { loadBefore = captureSessionState(engine); }, true);
  fileInput.addEventListener("change", () => {
    const before = loadBefore || captureSessionState(engine);
    loadBefore = null;
    recordLater("Add tracks", before);
  });
  window.addEventListener("drop", () => {
    const before = captureSessionState(engine);
    recordLater("Add tracks (drop)", before);
  }, true);

  /* ------------------------------------------------------------------ *
   * Presets
   * ------------------------------------------------------------------ */
  const presets = new PresetManager(engine);
  const presetSelect = $("presetSelect");

  function refreshPresetList(selectedId) {
    const keep = selectedId || presetSelect.value;
    presetSelect.innerHTML = "";
    const groups = [
      ["Factory", presets.listFactory()],
      ["User", presets.listUser()]
    ];
    for (const [label, list] of groups) {
      if (!list.length) continue;
      const og = document.createElement("optgroup");
      og.label = label;
      for (const p of list) {
        const o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.name + (p.target ? "  (" + p.target.lufs + " LUFS)" : "");
        o.title = p.description || "";
        og.appendChild(o);
      }
      presetSelect.appendChild(og);
    }
    if (keep && presets.find(keep)) presetSelect.value = keep;
  }
  refreshPresetList();

  $("btnPresetApply").addEventListener("click", () => {
    const id = presetSelect.value;
    const p = presets.find(id);
    if (!p) return setStatus("Select a preset first.");
    try {
      history.commit("Apply preset: " + p.name, () => presets.apply(p));
      syncUIFromEngine();
      setStatus("Applied preset \"" + p.name + "\" — " + (p.description || ""));
    } catch (err) {
      setStatus("Preset error: " + err.message);
    }
  });
  presetSelect.addEventListener("dblclick", () => $("btnPresetApply").click());

  $("btnPresetSave").addEventListener("click", () => {
    const name = window.prompt("Preset name:", "My Master " + (presets.listUser().length + 1));
    if (name === null) return;
    try {
      const p = presets.saveCurrent(name);
      refreshPresetList(p.id);
      setStatus("Saved preset \"" + p.name + "\" to browser storage.");
    } catch (err) {
      setStatus("Could not save preset: " + err.message);
    }
  });

  $("btnPresetDelete").addEventListener("click", () => {
    const p = presets.find(presetSelect.value);
    if (!p) return;
    if (p.factory) return setStatus("Factory presets cannot be deleted.");
    if (presets.deleteUser(p.id)) {
      refreshPresetList();
      setStatus("Deleted preset \"" + p.name + "\".");
    }
  });

  $("btnPresetExport").addEventListener("click", () => {
    try {
      const p = presets.find(presetSelect.value);
      const json = presets.exportPresetJson(p ? p.id : undefined);
      const safe = (p ? p.name : "current-chain").replace(/[^a-z0-9-_]+/gi, "_");
      downloadJson("AetherMixPro_Preset_" + safe + ".json", json);
      setStatus("Exported preset JSON.");
    } catch (err) {
      setStatus("Export failed: " + err.message);
    }
  });

  $("btnSessionExport").addEventListener("click", () => {
    downloadJson("AetherMixPro_Session.json", presets.exportSessionJson());
    setStatus("Exported session JSON (master chain + track settings).");
  });

  const jsonInput = $("jsonImportInput");
  $("btnJsonImport").addEventListener("click", () => jsonInput.click());
  jsonInput.addEventListener("change", async () => {
    const file = jsonInput.files && jsonInput.files[0];
    jsonInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      let result;
      history.commit("Import " + file.name, () => { result = presets.importJson(text); });
      refreshPresetList(result.data && result.data.id);
      syncUIFromEngine();
      setStatus("Imported " + result.type + " from " + file.name + ".");
    } catch (err) {
      setStatus("Import failed: " + err.message);
    }
  });

  /* ------------------------------------------------------------------ *
   * AI assistant
   * ------------------------------------------------------------------ */
  const assistant = new MixAssistant(engine);
  const genreSel = $("assistGenre");
  for (const [key, g] of Object.entries(GENRE_TARGETS)) {
    const o = document.createElement("option");
    o.value = key;
    o.textContent = g.name + " (" + g.lufs + " LUFS)";
    genreSel.appendChild(o);
  }
  genreSel.value = assistant.genre;
  genreSel.addEventListener("change", () => {
    assistant.setGenre(genreSel.value);
    if (assistant.lastMetrics) renderSuggestions(assistant.suggest(captureSessionState(engine).master));
  });

  const fmt = (v, d = 1) => (Number.isFinite(v) && v > -69.5 ? v.toFixed(d) : "-inf");

  function renderMetrics(m) {
    const host = $("assistMetrics");
    const cells = [
      ["Integrated", fmt(m.integratedLUFS) + " LUFS"],
      ["True Peak", (m.truePeakDb > -99 ? m.truePeakDb.toFixed(2) : "-inf") + " dBTP"],
      ["Crest", m.crestDb.toFixed(1) + " dB"],
      ["Tilt", m.tilt.toFixed(2) + " dB/oct"],
      ["Correlation", m.correlation.toFixed(2)],
      ["Side/Mid", m.sideMidDb.toFixed(1) + " dB"]
    ];
    host.classList.remove("muted-label");
    host.innerHTML = cells.map(([k, v]) => "<div class=\"metric\"><span>" + k + "</span><b>" + v + "</b></div>").join("") +
      "<div class=\"band-bars\">" + m.bands.map((b) =>
        "<div class=\"band-bar\" title=\"" + b.name + ": " + b.db.toFixed(1) + " dB relative\"><i style=\"height:" +
        Math.max(2, Math.min(100, (b.db + 30) * 3.3)).toFixed(0) + "%\"></i><em>" + b.name + "</em></div>").join("") + "</div>";
  }

  function renderSuggestions(list) {
    const host = $("assistCards");
    host.innerHTML = "";
    if (!list.length) {
      host.innerHTML = "<div class=\"muted-label\">No issues detected for this target.</div>";
      return;
    }
    list.forEach((s, idx) => {
      const card = document.createElement("div");
      card.className = "suggestion-card sev-" + s.severity;
      card.innerHTML =
        "<div class=\"sug-head\"><span class=\"sug-cat\">" + s.category + "</span><b>" + s.title + "</b></div>" +
        "<p>" + s.detail + "</p>" +
        (s.actions.length ? "<button class=\"btn-mini btn-apply\" data-sug=\"" + idx + "\">Apply</button>" : "");
      host.appendChild(card);
    });
    host.querySelectorAll("[data-sug]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = list[Number(btn.dataset.sug)];
        if (!s) return;
        history.commit("Assistant: " + s.title, () => applySuggestionActions(engine, s.actions));
        syncUIFromEngine();
        btn.disabled = true;
        btn.textContent = "Applied";
        setStatus("Applied suggestion: " + s.title + " (Ctrl+Z to undo). Re-analyze to refresh.");
      });
    });
  }

  $("btnAssistAnalyze").addEventListener("click", async () => {
    ensureAnalyzer();
    if (engine.tracks.length === 0) return setStatus("Load tracks or Demo Session first.");
    setStatus("Assistant: rendering mix offline and analysing...");
    $("btnAssistAnalyze").disabled = true;
    try {
      const m = await assistant.analyze();
      renderMetrics(m);
      const list = assistant.suggest(captureSessionState(engine).master);
      renderSuggestions(list);
      setStatus("Assistant: " + list.filter((s) => s.actions.length).length + " suggestion(s) for " + GENRE_TARGETS[assistant.genre].name + ".");
    } catch (err) {
      setStatus("Assistant error: " + err.message);
    } finally {
      $("btnAssistAnalyze").disabled = false;
    }
  });

  /* ------------------------------------------------------------------ *
   * Reference matching
   * ------------------------------------------------------------------ */
  const reference = new ReferenceMatcher(engine);
  const refCanvas = $("refCanvas");
  const drawRef = () => reference.draw(refCanvas);
  drawRef();

  function updateRefInfo() {
    const info = $("refInfo");
    if (!reference.buffer) {
      info.textContent = "No reference loaded.";
    } else {
      const r = reference.refAnalysis;
      const m = reference.mixAnalysis;
      info.textContent = "Ref: " + reference.name + " (" + reference.buffer.duration.toFixed(1) + " s, " +
        fmt(r.integratedLUFS) + " LUFS, " + r.truePeakDb.toFixed(1) + " dBTP)" +
        (m ? " | Mix: " + fmt(m.integratedLUFS) + " LUFS" : "");
    }
    $("refMatchGain").textContent = reference.buffer && reference.mixAnalysis
      ? "Ref gain " + (reference.matchGainDb >= 0 ? "+" : "") + reference.matchGainDb.toFixed(1) + " dB"
      : "";
    const ab = $("btnRefAB");
    ab.textContent = reference.monitor === "B" ? "A/B: B (Reference)" : "A/B: A (Mix)";
    ab.classList.toggle("active-on", reference.monitor === "B");
    drawRef();
  }

  $("btnRefLoad").addEventListener("click", () => $("refFileInput").click());
  $("refFileInput").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    ensureAnalyzer();
    setStatus("Decoding reference " + f.name + "...");
    try {
      await reference.loadFile(f);
      updateRefInfo();
      setStatus("Reference loaded: " + reference.name + ". Click Compare.");
    } catch (err) {
      setStatus("Could not decode reference: " + err.message);
    }
  });

  $("btnRefCompare").addEventListener("click", async () => {
    ensureAnalyzer();
    if (!reference.buffer) return setStatus("Load a reference track first.");
    setStatus("Rendering mix and comparing with reference...");
    try {
      await reference.analyzeMix();
      updateRefInfo();
      setStatus("Reference comparison ready. Green dashed curve = reference minus mix.");
    } catch (err) {
      setStatus("Compare failed: " + err.message);
    }
  });

  $("refAmount").addEventListener("input", (e) => {
    reference.amount = Number(e.target.value);
    $("refAmountVal").textContent = Math.round(reference.amount * 100) + "%";
  });

  $("btnRefMatchEq").addEventListener("click", async () => {
    if (!reference.buffer) return setStatus("Load a reference track first.");
    try {
      if (!reference.mixAnalysis) await reference.analyzeMix();
      const moves = reference.computeMatchEq();
      history.commit("Reference match EQ", () => reference.applyMatchEq(moves));
      syncUIFromEngine();
      const names = ["", "Low Shelf", "Low Mid", "High Mid", "Presence", "Air Shelf"];
      $("refMoves").textContent = "Applied: " + moves.map((m) => names[m.bandIndex] + " " + (m.gainDelta >= 0 ? "+" : "") + m.gainDelta.toFixed(1) + " dB").join(", ");
      updateRefInfo();
      setStatus("Reference matching EQ applied (Ctrl+Z to undo). Click Compare to re-check.");
    } catch (err) {
      setStatus("Match EQ failed: " + err.message);
    }
  });

  $("btnRefAB").addEventListener("click", async () => {
    if (!reference.buffer) return setStatus("Load a reference track first.");
    ensureAnalyzer();
    if (!reference.mixAnalysis) {
      try { await reference.analyzeMix(); } catch {}
    }
    const m = reference.toggleAB();
    updateRefInfo();
    setStatus(m === "B" ? "Monitoring reference" + (reference.levelMatch ? " (level-matched)" : "") + "." : "Monitoring mix.");
  });

  $("refLevelMatch").addEventListener("change", (e) => {
    reference.setLevelMatch(e.target.checked);
    updateRefInfo();
  });

  onTransport((ev) => reference.syncTransport(ev));

  /* ------------------------------------------------------------------ *
   * DSP badge (worklet vs fallback)
   * ------------------------------------------------------------------ */
  const updateBadge = () => {
    const b = $("dspBadge");
    if (!b) return;
    const worklet = engine.limiterKind === "worklet-lookahead";
    b.textContent = worklet
      ? "Limiter: Worklet lookahead (3 ms)" + (engine.workletMeter ? " · Meter: audio thread" : "")
      : "Limiter: Dynamics fallback";
    b.classList.toggle("ok", worklet);
  };
  updateBadge();
  if (engine.workletsReady) engine.workletsReady.then(updateBadge);
  engine.onChange(updateBadge);


  /* ------------------------------------------------------------------ *
   * IndexedDB Sessions & Autosave (pass 3)
   * ------------------------------------------------------------------ */
  const storage = new SessionStorage();
  const sessionSelect = $("sessionSelect");
  const autosaveBadge = $("autosaveBadge");
  let autosaveTimer = null;

  async function refreshSessionList(selectedId) {
    if (!sessionSelect || !storage.isSupported()) return;
    try {
      const list = await storage.listSessions();
      const keep = selectedId || sessionSelect.value;
      sessionSelect.innerHTML = "";
      if (list.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "(No saved sessions)";
        sessionSelect.appendChild(opt);
        return;
      }
      for (const s of list) {
        const opt = document.createElement("option");
        opt.value = s.id;
        const when = s.savedAt ? new Date(s.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
        opt.textContent = `${s.name} (${s.trackCount} trk${when ? ", " + when : ""})`;
        sessionSelect.appendChild(opt);
      }
      if (keep && list.some((s) => s.id === keep)) sessionSelect.value = keep;
    } catch (err) {
      console.warn("AetherMix: could not list IndexedDB sessions.", err);
    }
  }

  async function saveAutosaveNow() {
    if (!storage.isSupported() || engine.tracks.length === 0) return false;
    try {
      const rec = serializeSessionRecord(engine, { name: "Autosave", history });
      await storage.saveAutosave(rec);
      if (autosaveBadge) {
        const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        autosaveBadge.textContent = "Autosave: " + t;
      }
      return true;
    } catch (err) {
      console.warn("AetherMix: autosave failed.", err);
      if (autosaveBadge) autosaveBadge.textContent = "Autosave: error";
      return false;
    }
  }

  function scheduleAutosave() {
    if (!storage.isSupported() || engine.tracks.length === 0) return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    if (autosaveBadge) autosaveBadge.textContent = "Autosave: pending...";
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      saveAutosaveNow();
    }, 1500);
  }

  history.onChange(() => scheduleAutosave());
  engine.onChange(() => scheduleAutosave());

  async function saveNamedSession(nameInput) {
    if (engine.tracks.length === 0) {
      setStatus("Load tracks or Demo Session before saving.");
      return null;
    }
    const name = nameInput || window.prompt("Session name:", "Session " + new Date().toLocaleDateString());
    if (!name || !name.trim()) return null;
    try {
      const rec = serializeSessionRecord(engine, { name: name.trim(), history });
      const id = await storage.saveSession(rec);
      await refreshSessionList(id);
      setStatus(`Saved session "${rec.name}" (${rec.trackCount} tracks + audio + history) to IndexedDB.`);
      return id;
    } catch (err) {
      setStatus("Save session failed: " + err.message);
      return null;
    }
  }

  async function openSavedSession(id) {
    if (!id) return false;
    try {
      const rec = await storage.loadSession(id);
      if (!rec) {
        setStatus("Saved session not found.");
        return false;
      }
      ensureAnalyzer();
      applyStoredSession(engine, rec, { history, syncUI: syncUIFromEngine });
      setStatus(`Opened session "${rec.name}" (${engine.tracks.length} tracks, ${history.undoStack.length} undo steps).`);
      return true;
    } catch (err) {
      setStatus("Open session failed: " + err.message);
      return false;
    }
  }

  if ($("btnSessionSave")) {
    $("btnSessionSave").addEventListener("click", () => saveNamedSession());
  }
  if ($("btnSessionOpen")) {
    $("btnSessionOpen").addEventListener("click", () => openSavedSession(sessionSelect?.value));
  }
  if ($("btnSessionDelete")) {
    $("btnSessionDelete").addEventListener("click", async () => {
      const id = sessionSelect?.value;
      if (!id) return;
      try {
        await storage.deleteSession(id);
        await refreshSessionList();
        setStatus("Deleted saved session from IndexedDB.");
      } catch (err) {
        setStatus("Delete failed: " + err.message);
      }
    });
  }

  // Restore autosave on startup if present (and list any saved sessions)
  if (storage.isSupported()) {
    refreshSessionList();
    storage.loadAutosave().then((rec) => {
      if (rec && engine.tracks.length === 0 && Array.isArray(rec.tracksAudio) && rec.tracksAudio.length > 0) {
        try {
          ensureAnalyzer();
          applyStoredSession(engine, rec, { history, syncUI: syncUIFromEngine });
          if (autosaveBadge) autosaveBadge.textContent = "Autosave: restored";
          setStatus(`Restored autosaved session (${engine.tracks.length} tracks, ${history.undoStack.length} undo steps).`);
        } catch (err) {
          console.warn("AetherMix: autosave restore skipped.", err);
        }
      }
    }).catch(() => {});
  } else if (autosaveBadge) {
    autosaveBadge.textContent = "Autosave: unavailable";
  }

  // Debug/testing handle
  window.AetherMix = {
    engine,
    history,
    presets,
    assistant,
    reference,
    storage,
    loudnessGraph,
    vectorscope,
    syncUIFromEngine,
    saveAutosaveNow,
    saveNamedSession,
    openSavedSession
  };
  // v1.3 ANALYSIS: Analysis Lab (spectrogram, whole-file analysis, masking, smart assistant, references)
  try {
    initAnalysisLab(ui, { history, reference, storage });
  } catch (err) {
    console.error("AetherMix: Analysis Lab failed to initialise", err);
  }
}
