/**
 * Headless Chrome smoke test via the DevTools protocol (no dependencies, Node 22+).
 * Usage: node tools/browser-check.mjs [url] [screenshotPath]
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] || "http://localhost:8765/";
const shot = process.argv[3] || "";
const port = 9333 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), "aether-chrome-"));
const chrome = spawn("google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required",
  "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "--window-size=1500,1900", "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWsUrl() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch("http://127.0.0.1:" + port + "/json")).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Chrome did not start");
}

const errors = [];
const logs = [];
let id = 0;
const pending = new Map();
let ws;
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("Eval failed: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); };

try {
  ws = new WebSocket(await getWsUrl());
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
      return;
    }
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) {
      const text = msg.params.args.map((a) => a.value ?? a.description).join(" ");
      (msg.params.type === "error" ? errors : logs).push("console." + msg.params.type + ": " + text);
    }
    if (msg.method === "Runtime.exceptionThrown") {
      errors.push("exception: " + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    }
    if (msg.method === "Log.entryAdded" && ["error"].includes(msg.params.entry.level)) {
      errors.push("log: " + msg.params.entry.text + " " + (msg.params.entry.url || ""));
    }
  });
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 1900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url });
  await sleep(2500);

  check("panels initialised", await evaluate("!!window.AetherMix"));
  const kind = await evaluate("window.AetherMix.engine.limiterKind");
  check("worklet limiter active", kind === "worklet-lookahead", kind);
  check("worklet meter active", await evaluate("!!window.AetherMix.engine.workletMeter"));

  await evaluate("document.getElementById('btnDemo').click()");
  await sleep(500);
  const nTracks = await evaluate("window.AetherMix.engine.tracks.length");
  check("demo session loads 3 tracks", nTracks === 3, "tracks=" + nTracks);
  check("demo recorded in history", await evaluate("window.AetherMix.history.canUndo()"));

  await evaluate("document.getElementById('btnPlay').click()");
  await sleep(3000);
  const meters = await evaluate("JSON.stringify(window.AetherMix.engine.pollMeters())");
  const m = JSON.parse(meters);
  check("playback running", await evaluate("window.AetherMix.engine.isPlaying"));
  check("meters report loudness while playing", m.momentary > -69, meters);
  check("meter source is worklet", m.source === "worklet", m.source);

  await evaluate("(() => { const s = document.getElementById('presetSelect'); s.value = 'factory-edm'; document.getElementById('btnPresetApply').click(); })()");
  await sleep(200);
  const edmDrive = await evaluate("window.AetherMix.engine.masterLimiter.driveDb");
  check("EDM preset applied", edmDrive === 6, "drive=" + edmDrive);
  await evaluate("document.getElementById('btnUndo').click()");
  await sleep(200);
  const undoDrive = await evaluate("window.AetherMix.engine.masterLimiter.driveDb");
  check("undo restores limiter drive", undoDrive === 0, "drive=" + undoDrive);
  await evaluate("document.getElementById('btnRedo').click()");
  await sleep(200);
  check("redo re-applies preset", (await evaluate("window.AetherMix.engine.masterLimiter.driveDb")) === 6);
  const uiDrive = await evaluate("document.getElementById('limDrive').value");
  check("UI synced after redo", Number(uiDrive) === 6, "slider=" + uiDrive);

  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", modifiers: 2, windowsVirtualKeyCode: 90 });
  await sleep(200);
  check("Ctrl+Z undoes", (await evaluate("window.AetherMix.engine.masterLimiter.driveDb")) === 0);

  await evaluate("window.AetherMix.presets.saveCurrent('Smoke Test Preset')");
  check("user preset saved", await evaluate("window.AetherMix.presets.listUser().some(p => p.name === 'Smoke Test Preset')"));
  const exported = await evaluate("window.AetherMix.presets.exportSessionJson()");
  check("session JSON export", JSON.parse(exported).format === "aethermix-pro-session");

  await evaluate("document.getElementById('btnAssistAnalyze').click()");
  await sleep(3000);
  const cards = await evaluate("document.querySelectorAll('#assistCards .suggestion-card').length");
  check("assistant produced suggestion cards", cards > 0, "cards=" + cards);
  const applied = await evaluate("(() => { const b = document.querySelector('#assistCards [data-sug]'); if (!b) return 'none'; b.click(); return b.textContent; })()");
  check("assistant Apply works", applied === "Applied" || applied === "none", applied);

  const scan = await evaluate("(async () => { const buf = await window.AetherMix.engine.renderOffline(); const r = window.AetherMix.engine.lufsMeter.analyzeBuffer(buf); return JSON.stringify(r); })()");
  const sr = JSON.parse(scan);
  check("offline render + BS.1770 scan", Number.isFinite(sr.integratedLUFS), scan);
  check("offline true peak within ceiling (+0.5 dB)", sr.truePeakDb <= 0.5, "tp=" + sr.truePeakDb);

  await evaluate("document.querySelector('[data-rm]').click()");
  await sleep(200);
  const afterRm = await evaluate("window.AetherMix.engine.tracks.length");
  await evaluate("document.getElementById('btnUndo').click()");
  await sleep(200);
  const afterUndo = await evaluate("window.AetherMix.engine.tracks.length");
  check("remove track undo restores track", afterRm === 2 && afterUndo === 3, afterRm + " -> " + afterUndo);

  const refRes = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const ref = window.AetherMix.reference;" +
    "const sr = e.ctx.sampleRate; const n = sr * 4;" +
    "const b = e.ctx.createBuffer(2, n, sr);" +
    "for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) { const t = i / sr; d[i] = 0.3*Math.sin(2*Math.PI*80*t) + 0.1*Math.sin(2*Math.PI*3000*t + c) + 0.05*Math.sin(2*Math.PI*12000*t); } }" +
    "ref.setBuffer(b, 'Synthetic Ref');" +
    "await ref.analyzeMix();" +
    "const moves = ref.computeMatchEq();" +
    "ref.setMonitor('B'); const mon = ref.monitor; ref.setMonitor('A');" +
    "return JSON.stringify({ moves, mon, matchGainDb: ref.matchGainDb });" +
    "})()");
  const rr = JSON.parse(refRes);
  check("reference compare + match EQ + A/B", rr.moves.length === 5 && rr.mon === "B", refRes);


  // --- Pass 3 (v1.2) functional checks ---
  const lraText = await evaluate("document.getElementById('lraReadout').textContent");
  check("LRA readout rendered", lraText.includes("LU"), lraText);

  const histLen = await evaluate("window.AetherMix.loudnessGraph.history.length");
  check("loudness history graph populated", histLen > 0, "points=" + histLen);

  const corrVal = await evaluate("window.AetherMix.vectorscope.smoothedCorrelation");
  check("stereo vectorscope correlation active", Number.isFinite(corrVal), "r=" + Number(corrVal).toFixed(2));

  // Reference B-mode routes spectrum & meters to reference signal
  const refBCheck = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const ref = window.AetherMix.reference;" +
    "ref.setMonitor('B');" +
    "await new Promise(r => setTimeout(r, 350));" +
    "const m = e.pollMeters();" +
    "const badge = document.getElementById('monitorSourceBadge').textContent;" +
    "ref.setMonitor('A');" +
    "return JSON.stringify({ monitorSource: m.monitorSource, badge });" +
    "})()");
  const rb = JSON.parse(refBCheck);
  check("reference B-mode routes meters & badge", rb.monitorSource === "B" && rb.badge.includes("Reference"), refBCheck);

  // Per-track inserts (add delay & reverb, reorder, undo) + Aux Send/Return buses
  const insRes = await evaluate("(() => {" +
    "const e = window.AetherMix.engine; const tr = e.tracks[0];" +
    "const before = tr.inserts.length;" +
    "window.AetherMix.history.commit('Add delay', () => tr.addInsert('delay'));" +
    "window.AetherMix.history.commit('Add reverb', () => tr.addInsert('reverb'));" +
    "const afterAdd = tr.inserts.length;" +
    "const lastTypeBefore = tr.inserts[tr.inserts.length - 1].type;" +
    "window.AetherMix.history.commit('Reorder insert', () => tr.moveInsert(tr.inserts.length - 1, 0));" +
    "const firstTypeAfter = tr.inserts[0].type;" +
    "tr.setSendReverb(0.35); tr.setSendDelay(0.25);" +
    "window.AetherMix.syncUIFromEngine();" +
    "return JSON.stringify({ before, afterAdd, lastTypeBefore, firstTypeAfter });" +
    "})()");
  const ir = JSON.parse(insRes);
  check("per-track inserts add & reorder", ir.afterAdd === ir.before + 2 && ir.firstTypeAfter === "reverb", insRes);

  // Advanced export: 32-bit float WAV + loudness normalization + true-peak verification + stems
  const expRes = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine;" +
    "const w32 = await e.exportWav({ bitDepth: 32, normalize: true, targetLUFS: -14, ceilingDb: -1.0 });" +
    "const w16ns = await e.exportWav({ bitDepth: 16, dither: 'noise-shaped', normalize: false });" +
    "const stems = await e.exportStems({ bitDepth: 16, dither: 'tpdf' });" +
    "return JSON.stringify({" +
    "  w32Size: w32.blob.size, ceilingPassed: w32.verification.ceilingPassed," +
    "  finalLUFS: w32.verification.finalLUFS, tp: w32.verification.verifiedTruePeakDb," +
    "  w16nsSize: w16ns.blob.size, stemCount: stems.length" +
    "});" +
    "})()");
  const er = JSON.parse(expRes);
  check("32-bit float normalized export + TP verification", er.w32Size > 44 && er.ceilingPassed, expRes);
  check("16-bit noise-shaped WAV + stems export (3 stems)", er.w16nsSize > 44 && er.stemCount === 3, "stems=" + er.stemCount);

  // Take screenshot while demo session with inserts/meters/graph/vectorscope is active!
  if (shot) {
    await evaluate("window.scrollTo(0, 0)");
    await sleep(300);
    const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(shot, Buffer.from(s.data, "base64"));
  }

  // IndexedDB named session save/list + autosave restore across full page reload
  const idbRes = await evaluate("(async () => {" +
    "const id = await window.AetherMix.saveNamedSession('Smoke Session');" +
    "const list = await window.AetherMix.storage.listSessions();" +
    "const autoOk = await window.AetherMix.saveAutosaveNow();" +
    "const undoBefore = window.AetherMix.history.undoStack.length;" +
    "return JSON.stringify({ id, listLen: list.length, autoOk, undoBefore });" +
    "})()");
  const idb = JSON.parse(idbRes);
  check("IndexedDB session save & list", !!idb.id && idb.listLen >= 1 && idb.autoOk, idbRes);

  // Reload page and verify autosave + undo history restore automatically
  // ---- v1.3 DSP: mastering processors as track inserts and master stages ----
  const dspTypes = ["clipper", "deesser", "transient", "exciter", "tape", "midside", "glue"];
  const dspPanel = JSON.parse(await evaluate("JSON.stringify({ panel: !!document.getElementById('dspMasterPanel'), cards: document.querySelectorAll('#dspMasterGrid .dsp-card').length, rack: !!window.AetherMix.masterDsp, kinds: window.AetherMix.masterDsp ? Object.values(window.AetherMix.masterDsp.stages).map(s => s.kind) : [], menu: [...document.querySelectorAll('select[data-ins-sel]')].some(s => s.querySelector('option[value=clipper]')) })"));
  check("v1.3 DSP master panel with 7 processor cards", dspPanel.panel && dspPanel.cards === 7 && dspPanel.rack, JSON.stringify(dspPanel));
  check("v1.3 DSP master stages run on AudioWorklet", dspPanel.kinds.length === 7 && dspPanel.kinds.every(k => k === "worklet"), dspPanel.kinds.join(","));
  check("v1.3 DSP processors listed in track insert menus", dspPanel.menu);

  const peakOf = "const peakOf = (b) => { let p = 0; let bad = false; for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { if (!Number.isFinite(d[i])) bad = true; p = Math.max(p, Math.abs(d[i])); } } return { p, bad }; };";
  for (const type of dspTypes) {
    const res = await evaluate("(async () => {" + peakOf +
      "const e = window.AetherMix.engine; const tr = e.tracks[0];" +
      "const sel = document.querySelector('[data-ins-sel=\"' + tr.id + '\"]'); sel.value = '" + type + "';" +
      "document.querySelector('[data-ins-add=\"' + tr.id + '\"]').click();" +
      "await new Promise(r => setTimeout(r, 150));" +
      "const slot = tr.inserts[tr.inserts.length - 1];" +
      "const title = document.querySelector('[data-ins-toggle=\"' + slot.id + '\"]');" +
      "const params = title ? title.closest('.insert-slot').querySelector('.insert-params') : null;" +
      "const controls = params ? params.querySelectorAll('[data-dsp-key]').length : 0;" +
      "const rendered = peakOf(await e.renderOffline());" +
      "const stem = peakOf(await e.renderStemOffline(tr));" +
      "return JSON.stringify({ type: slot.type, kind: slot.processor.kind, enabled: slot.enabled, title: title ? title.textContent : '', controls, rendered, stem });" +
      "})()");
    const r = JSON.parse(res);
    const ok = r.type === type && r.kind === "worklet" && r.enabled && r.controls > 0 &&
      !r.rendered.bad && r.rendered.p > 0.01 && !r.stem.bad && r.stem.p > 0.001;
    check("v1.3 DSP insert " + type + ": added via UI, audio flows, offline render + stem", ok, res);
  }

  const masterClip = JSON.parse(await evaluate("(async () => {" + peakOf +
    "const e = window.AetherMix.engine; const rack = window.AetherMix.masterDsp;" +
    "const lim = e.masterLimiter.getState(); e.masterLimiter.setParams({ bypass: true });" +
    "rack.stages.clipper.setParams({ bypass: true }); const off = peakOf(await e.renderOffline());" +
    "rack.stages.clipper.setParams({ bypass: false, driveDb: 12, ceilingDb: -12, mode: 'hard', knee: 0 }); const on = peakOf(await e.renderOffline());" +
    "rack.stages.clipper.setParams({ bypass: true, driveDb: 0, ceilingDb: -0.3, mode: 'soft', knee: 0.5 }); e.masterLimiter.setState(lim);" +
    "return JSON.stringify({ off: off.p, on: on.p, bad: off.bad || on.bad, ceiling: Math.pow(10, -12 / 20) });" +
    "})()"));
  check("v1.3 DSP master clipper limits offline render before the limiter", !masterClip.bad && masterClip.on <= masterClip.ceiling * 1.03 && masterClip.on < masterClip.off, JSON.stringify(masterClip));

  const sess = JSON.parse(await evaluate("(() => {" +
    "const A = window.AetherMix; const e = A.engine; const rack = A.masterDsp;" +
    "A.history.commit('DSP test', () => { rack.setStage('glue', { bypass: false, thresholdDb: -22, mix: 0.6 }); rack.setStage('tape', { bypass: false, drive: 0.45, wow: 0.2 }); });" +
    "const json = JSON.parse(A.presets.exportSessionJson());" +
    "const saved = { glue: json.master.dsp && json.master.dsp.glue.thresholdDb, tape: json.master.dsp && json.master.dsp.tape.drive, inserts: json.tracks[0].inserts.map(i => i.type) };" +
    "A.history.undo(); const undone = rack.stages.glue.bypass;" +
    "A.history.redo(); const redone = { bypass: rack.stages.glue.bypass, thr: rack.stages.glue.getState().thresholdDb };" +
    "const uiThr = document.querySelector('[data-dsp-card=glue] [data-dsp-key=thresholdDb]').value;" +
    "return JSON.stringify({ saved, undone, redone, uiThr });" +
    "})()"));
  check("v1.3 DSP master state saved in session JSON with DSP inserts", sess.saved.glue === -22 && sess.saved.tape === 0.45 && dspTypes.every(t => sess.saved.inserts.includes(t)), JSON.stringify(sess.saved));
  check("v1.3 DSP undo/redo restores master DSP state", sess.undone === true && sess.redone.bypass === false && sess.redone.thr === -22, JSON.stringify({ undone: sess.undone, redone: sess.redone }));
  check("v1.3 DSP panel syncs after redo", Number(sess.uiThr) === -22, "slider=" + sess.uiThr);

  const oldSess = JSON.parse(await evaluate("(async () => {" +
    "const A = window.AetherMix; const rack = A.masterDsp;" +
    "const json = JSON.parse(A.presets.exportSessionJson()); delete json.master.dsp;" +
    "json.tracks.forEach(t => { t.inserts = t.inserts.filter(i => ['eq','compressor','saturator','delay','reverb'].includes(i.type)); });" +
    "rack.setStage('clipper', { bypass: false, driveDb: 6 });" +
    "let err = null; try { A.presets.importJson(JSON.stringify(json)); } catch (e) { err = e.message; }" +
    "await new Promise(r => setTimeout(r, 100));" +
    "const clip = rack.stages.clipper.getState();" +
    "const types = A.engine.tracks[0].inserts.map(i => i.type);" +
    "return JSON.stringify({ err, clipBypass: clip.bypass, clipDrive: clip.driveDb, types, tracks: A.engine.tracks.length });" +
    "})()"));
  check("v1.3 DSP older session (no master DSP, v1.2 inserts) loads and resets DSP to bypassed", !oldSess.err && oldSess.clipBypass === true && oldSess.clipDrive === 0 && oldSess.tracks === 3, JSON.stringify(oldSess));

  await send("Page.reload");
  await sleep(2500);
  const afterReload = await evaluate("JSON.stringify({ tracks: window.AetherMix.engine.tracks.length, undoLen: window.AetherMix.history.undoStack.length, badge: document.getElementById('autosaveBadge').textContent })");
  const ar = JSON.parse(afterReload);
  check("autosave + undo history restored after reload", ar.tracks === 3 && ar.undoLen > 0, afterReload);

  await evaluate("document.getElementById('btnStop').click()");
} catch (err) {
  errors.push("harness: " + err.message);
} finally {
  chrome.kill("SIGKILL");
}

let failed = 0;
for (const r of results) {
  console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + r.detail + "]" : ""));
  if (!r.ok) failed++;
}
console.log("Console errors: " + errors.length);
for (const e of errors) console.log("  " + e);
for (const w of logs) console.log("  (warn) " + w);
process.exit(failed || errors.length ? 1 : 0);
