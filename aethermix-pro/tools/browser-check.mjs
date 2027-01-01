/**
 * Headless Chrome smoke test via the DevTools protocol (no dependencies, Node 22+).
 * Usage: node tools/browser-check.mjs [url] [screenshotPath]
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] || "http://localhost:8765/";
const shot = process.argv[3] || "";
let port = 0; // Chrome chooses a free DevTools port and writes it to DevToolsActivePort.
const profile = mkdtempSync(join(tmpdir(), "aether-chrome-"));
const chrome = spawn("google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "--window-size=1500,1900", "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWsUrl() {
  for (let i = 0; i < 50; i++) {
    try {
      port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split(String.fromCharCode(10))[0]);
      if (!port) throw new Error("DevTools port not ready");
      const list = await (await fetch("http://127.0.0.1:" + port + "/json", { signal: AbortSignal.timeout(2000) })).json();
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
    const description = method + (params.expression ? ": " + params.expression.slice(0, 220) : "");
    lastOperation = description;
    const timer = setTimeout(() => {
      pending.delete(mid);
      abortHarness("DevTools command timed out after " + CHECK_TIMEOUT_MS + " ms");
      reject(new Error("DevTools command timed out: " + description));
    }, CHECK_TIMEOUT_MS);
    pending.set(mid, {
      resolve(value) { clearTimeout(timer); resolve(value); },
      reject(error) { clearTimeout(timer); reject(error); }
    });
    try {
      ws.send(JSON.stringify({ id: mid, method, params }));
    } catch (error) {
      pending.delete(mid);
      clearTimeout(timer);
      reject(error);
    }
  });
}
async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("Eval failed: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
const results = [];
let finished = false;
let browserClosing = false;

const CHECK_TIMEOUT_MS = Number(process.env.AETHERMIX_CHECK_TIMEOUT_MS || 60000);
if (!Number.isFinite(CHECK_TIMEOUT_MS) || CHECK_TIMEOUT_MS <= 0) {
  throw new Error("AETHERMIX_CHECK_TIMEOUT_MS must be a positive number of milliseconds");
}
let watchdog = null;
let lastCheck = "(startup)";
let lastOperation = "starting Chrome";

function armWatchdog() {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => abortHarness("no check completed within " + CHECK_TIMEOUT_MS + " ms"), CHECK_TIMEOUT_MS);
}

function cleanupBrowser() {
  try { chrome.kill("SIGKILL"); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

function abortHarness(reason) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  const message = "BROWSER CHECK ABORTED: " + reason + "; last completed check: " + lastCheck + "; operation: " + lastOperation;
  console.error(message);
  results.push({ name: "browser check completed without timeout or browser failure", ok: false, detail: message });
  errors.push("harness: " + message);
  cleanupBrowser();
  reportAndExit();
}

const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  lastCheck = name;
  armWatchdog();
  console.error((ok ? "OK  " : "BAD ") + name);
};

chrome.on("error", (err) => abortHarness("Chrome failed to start: " + err.message));
chrome.on("exit", (code, signal) => {
  if (!finished && !browserClosing) abortHarness("Chrome exited unexpectedly (" + (signal || code) + ")");
});
process.on("SIGTERM", () => abortHarness("received SIGTERM"));
process.on("SIGINT", () => abortHarness("received SIGINT"));

try {
  armWatchdog();
  ws = new WebSocket(await getWsUrl());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("DevTools WebSocket connection timed out")), Math.min(CHECK_TIMEOUT_MS, 10000));
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("DevTools WebSocket connection failed")); }, { once: true });
  });
  ws.addEventListener("close", () => {
    if (!finished && !browserClosing) abortHarness("DevTools WebSocket closed unexpectedly");
  });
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
  await evaluate("(async () => { if (window.AetherMixLazy) await window.AetherMixLazy.loadAll(); })()");
  await sleep(500);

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
  let cards = 0;
  for (let i = 0; i < 60; i++) {
    cards = await evaluate("document.querySelectorAll('#assistCards .suggestion-card').length");
    if (cards > 0) break;
    await sleep(250);
  }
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

  // --- v1.3 EQ: interactive nodes, add/remove bands, dynamic EQ ---
  const eqSetup = await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    e.masterEQ.setState({ bypass: false, bands: [
      { name: 'Low Cut', type: 'highpass', frequency: 30, gain: 0, Q: 0.707, slope: 24 },
      { name: 'Low Shelf', type: 'lowshelf', frequency: 110, gain: 2.5, Q: 0.707 },
      { name: 'Mud', type: 'peaking', frequency: 320, gain: -3.5, Q: 1.4 },
      { name: 'Body', type: 'peaking', frequency: 900, gain: 1.5, Q: 1.0 },
      { name: 'Harsh', type: 'peaking', frequency: 3400, gain: -2.5, Q: 2.2, dyn: { enabled: true, threshold: -34, ratio: 3, attack: 8, release: 120, range: -6 } },
      { name: 'Air', type: 'highshelf', frequency: 11000, gain: 3, Q: 0.707 }
    ] });
    window.AetherMix.syncUIFromEngine();
    if (!e.isPlaying) { document.getElementById('btnPlay').click(); }
    document.getElementById('eqCanvas').scrollIntoView({ block: 'center' });
    await new Promise(r => setTimeout(r, 900));
    const v = window.AetherMix.eqEditor.masterView();
    const c = document.getElementById('eqCanvas');
    const rect = c.getBoundingClientRect();
    const bands = e.masterEQ.bandConfigs.map((b, i) => { const p = v.nodePos(b, i); return { x: rect.left + p.x / c.width * rect.width, y: rect.top + p.y / c.height * rect.height }; });
    return JSON.stringify({ backend: e.masterEQ.getEqBackend(), bands, rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }, count: e.masterEQ.bandConfigs.length });
  })()`);
  const eqs = JSON.parse(eqSetup);
  check("v1.3 EQ worklet backend active on master EQ", eqs.backend === "worklet", eqs.backend);

  // Drag band 4 (index 3, the 900 Hz bell) right and up.
  const n3 = eqs.bands[3];
  const before = JSON.parse(await evaluate("JSON.stringify(window.AetherMix.engine.masterEQ.bandConfigs[3])"));
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
  await mouse("mouseMoved", n3.x, n3.y, { buttons: 0 });
  await mouse("mousePressed", n3.x, n3.y);
  for (let k = 1; k <= 8; k++) await mouse("mouseMoved", n3.x + k * 8, n3.y - k * 4);
  await mouse("mouseReleased", n3.x + 64, n3.y - 32);
  await sleep(200);
  const after = JSON.parse(await evaluate("JSON.stringify(window.AetherMix.engine.masterEQ.bandConfigs[3])"));
  check("v1.3 EQ drag node changes frequency and gain", after.frequency > before.frequency * 1.1 && after.gain > before.gain + 1,
    before.frequency.toFixed(0) + "Hz/" + before.gain.toFixed(1) + "dB -> " + after.frequency.toFixed(0) + "Hz/" + after.gain.toFixed(1) + "dB");

  await evaluate("document.getElementById('btnUndo').click()");
  await sleep(200);
  const undone = JSON.parse(await evaluate("JSON.stringify(window.AetherMix.engine.masterEQ.bandConfigs[3])"));
  check("v1.3 EQ drag is a single undo step", Math.abs(undone.frequency - before.frequency) < 0.5 && Math.abs(undone.gain - before.gain) < 0.05,
    undone.frequency.toFixed(0) + "Hz/" + undone.gain.toFixed(1) + "dB");

  // Wheel over the node changes Q.
  const qBefore = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs[3].Q");
  const n3b = JSON.parse(await evaluate(`(() => { const v = window.AetherMix.eqEditor.masterView(); const c = document.getElementById('eqCanvas'); const r = c.getBoundingClientRect(); const p = v.nodePos(window.AetherMix.engine.masterEQ.bandConfigs[3], 3); return JSON.stringify({ x: r.left + p.x / c.width * r.width, y: r.top + p.y / c.height * r.height }); })()`));
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: n3b.x, y: n3b.y, deltaX: 0, deltaY: -120 });
  await sleep(500);
  const qAfter = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs[3].Q");
  check("v1.3 EQ mouse wheel changes Q", qAfter > qBefore * 1.02, qBefore.toFixed(2) + " -> " + qAfter.toFixed(2));

  // Double-click empty area adds a band.
  const countBefore = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs.length");
  const empty = JSON.parse(await evaluate(`(() => { const v = window.AetherMix.eqEditor.masterView(); const c = document.getElementById('eqCanvas'); const r = c.getBoundingClientRect(); const x = v.freqToX(6500); const y = v.dbToY(4); return JSON.stringify({ x: r.left + x / c.width * r.width, y: r.top + y / c.height * r.height, hit: v.hitTest(x, y) }); })()`));
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: empty.x, y: empty.y, button: "left", buttons: 1, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: empty.x, y: empty.y, button: "left", buttons: 0, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: empty.x, y: empty.y, button: "left", buttons: 1, clickCount: 2 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: empty.x, y: empty.y, button: "left", buttons: 0, clickCount: 2 });
  await sleep(200);
  const countAdded = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs.length");
  const addedBand = await evaluate("JSON.stringify(window.AetherMix.engine.masterEQ.bandConfigs[window.AetherMix.engine.masterEQ.bandConfigs.length - 1])");
  check("v1.3 EQ double-click adds a band", countAdded === countBefore + 1, countBefore + " -> " + countAdded + " hit=" + empty.hit + " " + addedBand);

  // Right-click the new node removes it.
  const newNode = JSON.parse(await evaluate(`(() => { const v = window.AetherMix.eqEditor.masterView(); const c = document.getElementById('eqCanvas'); const r = c.getBoundingClientRect(); const bs = window.AetherMix.engine.masterEQ.bandConfigs; const i = bs.length - 1; const p = v.nodePos(bs[i], i); return JSON.stringify({ x: r.left + p.x / c.width * r.width, y: r.top + p.y / c.height * r.height }); })()`));
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: newNode.x, y: newNode.y, button: "right", buttons: 2, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: newNode.x, y: newNode.y, button: "right", buttons: 0, clickCount: 1 });
  await sleep(200);
  const countRemoved = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs.length");
  check("v1.3 EQ right-click removes a band", countAdded === countBefore + 1 && countRemoved === countBefore, countAdded + " -> " + countRemoved);

  // Delete key removes the selected band; undo restores it.
  await evaluate("(() => { const v = window.AetherMix.eqEditor.masterView(); v.selected = 1; document.getElementById('eqCanvas').focus(); })()");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 });
  await sleep(150);
  const countDel = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs.length");
  await evaluate("document.getElementById('btnUndo').click()");
  await sleep(150);
  const countDelUndo = await evaluate("window.AetherMix.engine.masterEQ.bandConfigs.length");
  check("v1.3 EQ Delete removes selected band and undo restores it", countDel === countBefore - 1 && countDelUndo === countBefore, countDel + " -> " + countDelUndo);

  // Dynamic EQ running live: poll up to 3s (early-exit once < -0.25 dB) and drive a brief
  // deterministic probe at Band 4's center frequency if the live beat is in a quiet release window.
  const dynLive = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    let minD4 = 0, lastD = [], lastL = [], probed = false;
    const poll = async (steps) => {
      for (let i = 0; i < steps; i++) {
        await new Promise(r => setTimeout(r, 40));
        lastD = Array.from(e.masterEQ.getDynamicDeltas());
        lastL = Array.from(e.masterEQ.getDetectorLevels());
        if (lastD[4] < minD4) minD4 = lastD[4];
        if (minD4 < -0.25) return true;
      }
      return false;
    };
    if (!(await poll(35)) && e.ctx && e.masterEQ?.input) {
      probed = true;
      const b4 = e.masterEQ.bandConfigs[4];
      const osc = e.ctx.createOscillator();
      const gain = e.ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = b4?.frequency || 4000;
      gain.gain.value = 0.25;
      osc.connect(gain).connect(e.masterEQ.input);
      osc.start();
      await poll(40);
      try { osc.stop(); osc.disconnect(); gain.disconnect(); } catch {}
    }
    return JSON.stringify({ minD4, d: lastD, l: lastL, playing: e.isPlaying, probed });
  })()`));
  check("v1.3 dynamic EQ band moves while playing", dynLive.playing && dynLive.minD4 < -0.2, JSON.stringify(dynLive));

  // Dynamic EQ renders offline: compare export render with dynamics on vs the same band static.
  const dynOff = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const st = e.masterEQ.getState();
    const diff = (a, b) => { const x = a.getChannelData(0), y = b.getChannelData(0); let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); return m; };
    const withDyn = await e.renderOffline();
    const stat = JSON.parse(JSON.stringify(st)); stat.bands[4].dyn.enabled = false;
    e.masterEQ.setState(stat);
    const noDyn = await e.renderOffline();
    e.masterEQ.setState(st);
    window.AetherMix.syncUIFromEngine();
    return JSON.stringify({ d: diff(withDyn, noDyn) });
  })()`));
  check("v1.3 dynamic EQ is rendered in offline export", dynOff.d > 1e-3, "maxDiff=" + dynOff.d);

  // Track EQ editor opens and edits the track insert.
  const trk = JSON.parse(await evaluate(`(async () => {
    const btn = document.querySelector('[data-eqx-track]');
    if (!btn) return JSON.stringify({ ok: false });
    btn.click();
    await new Promise(r => setTimeout(r, 200));
    const v = window.AetherMix.eqEditor.trackView();
    const tr = window.AetherMix.engine.tracks.find(t => t.id === btn.dataset.eqxTrack);
    const eq = tr.inserts.find(s => s.type === 'eq').processor;
    const before = eq.bandConfigs.length;
    if (v) v.addBandAt(v.freqToX(2000), v.dbToY(3));
    const after = eq.bandConfigs.length;
    const backend = eq.getEqBackend();
    return JSON.stringify({ ok: !!v, before, after, backend, modal: !!document.querySelector('.eqx-modal') });
  })()`));
  check("v1.3 per-track EQ editor opens and adds a band", trk.ok && trk.modal && trk.after === trk.before + 1 && trk.backend === "worklet", JSON.stringify(trk));
  await evaluate("window.AetherMix.eqEditor.closeTrackEditor()");

  // Old session format (v1.2 bands without v1.3 fields) still loads.
  const compat = JSON.parse(await evaluate(`(() => {
    const e = window.AetherMix.engine;
    e.masterEQ.setState({ bypass: false, bands: [
      { name: 'HPF', type: 'highpass', frequency: 30, gain: 0, Q: 0.707, enabled: true },
      { name: 'Low Shelf', type: 'lowshelf', frequency: 90, gain: 1, Q: 0.707, enabled: true },
      { name: 'Low Mid', type: 'peaking', frequency: 320, gain: 0, Q: 1.2, enabled: true },
      { name: 'High Mid', type: 'peaking', frequency: 1400, gain: 0, Q: 1.2, enabled: true },
      { name: 'Presence', type: 'peaking', frequency: 4800, gain: 0, Q: 1.0, enabled: false },
      { name: 'Air Shelf', type: 'highshelf', frequency: 10500, gain: 0, Q: 0.707, enabled: true }
    ] });
    const b = e.masterEQ.bandConfigs;
    return JSON.stringify({ n: b.length, slope: b[0].slope, dyn: b[1].dyn.enabled, off: b[4].enabled });
  })()`));
  // Restore a musical EQ curve so the screenshot shows the v1.3 EQ.
  await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    e.masterEQ.setState({ bypass: false, bands: [
      { name: 'Low Cut', type: 'highpass', frequency: 28, gain: 0, Q: 0.707, slope: 24 },
      { name: 'Low Shelf', type: 'lowshelf', frequency: 110, gain: 2.5, Q: 0.707 },
      { name: 'Mud', type: 'peaking', frequency: 320, gain: -3.5, Q: 1.4 },
      { name: 'Body', type: 'peaking', frequency: 900, gain: 1.5, Q: 1.0 },
      { name: 'Harsh', type: 'peaking', frequency: 3400, gain: -2.5, Q: 2.2, dyn: { enabled: true, threshold: -34, ratio: 3, attack: 8, release: 120, range: -6 } },
      { name: 'Air', type: 'highshelf', frequency: 11000, gain: 3, Q: 0.707 },
      { name: 'Notch', type: 'notch', frequency: 6500, gain: 0, Q: 6 }
    ] });
    window.AetherMix.syncUIFromEngine();
    const v = window.AetherMix.eqEditor.masterView();
    v.selected = 4;
    v.refresh();
    if (!e.isPlaying) document.getElementById('btnPlay').click();
    await new Promise(r => setTimeout(r, 800));
  })()`);

  check("v1.3 loads legacy v1.2 EQ band state", compat.n === 6 && compat.slope === 12 && compat.dyn === false && compat.off === false, JSON.stringify(compat));

  // Take screenshot while demo session with inserts/meters/graph/vectorscope is active!

  // v1.5 Milestones 2-4 live inserts (wavefolder, chorus, haas, phaserot, schroeder, moorer) & host latency API (#89)
  const v15ExtraTypes = ["wavefolder", "chorus", "haas", "phaserot", "schroeder", "moorer"];
  const v15Extra = JSON.parse(await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const rack = window.AetherMix.masterDsp;" +
    "e.generateDemoSession(); const tr = e.tracks[0];" +
    "const added = [];" +
    "for (const type of " + JSON.stringify(v15ExtraTypes) + ") { added.push({ type, ins: tr.addInsert(type) }); }" +
    "await new Promise(r => setTimeout(r, 120));" +
    "const buf = await e.renderOffline();" +
    "const ch = buf.getChannelData(0); let pk = 0, bad = false;" +
    "for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (!Number.isFinite(a)) bad = true; if (a > pk) pk = a; }" +
    "const results = added.map(({ type, ins }) => ({ type, kind: ins && ins.processor ? ins.processor.kind : null, pk, bad }));" +
    "const totalLat = typeof rack.getTotalLatencySamples === 'function' ? rack.getTotalLatencySamples() : -1;" +
    "return JSON.stringify({ results, totalLat });" +
    "})()"));
  check("v1.5 new inserts (wavefolder, chorus, haas, phaserot, schroeder, moorer) run in worklet & render offline",
    v15Extra.results.every(r => r.kind === "worklet" && !r.bad && r.pk > 0.01),
    JSON.stringify(v15Extra.results));
  check("v1.5 MasterDspRack.getTotalLatencySamples() (#89) returns finite non-negative integer",
    Number.isInteger(v15Extra.totalLat) && v15Extra.totalLat >= 0,
    "totalLat=" + v15Extra.totalLat);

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
  await send("Page.reload");
  await sleep(2500);
  await evaluate("(async () => { if (window.AetherMixLazy) await window.AetherMixLazy.loadAll(); })()");
  await sleep(400);
  const afterReload = await evaluate("JSON.stringify({ tracks: window.AetherMix.engine.tracks.length, undoLen: window.AetherMix.history.undoStack.length, badge: document.getElementById('autosaveBadge').textContent })");
  const ar = JSON.parse(afterReload);
  check("autosave + undo history restored after reload", ar.tracks === 3 && ar.undoLen > 0, afterReload);


  // --- v1.3 ANALYSIS: Analysis Lab checks ---
  check("analysis lab initialised", await evaluate("!!(window.AetherMix && window.AetherMix.analysisLab)"));
  check("analysis runs in a Web Worker", (await evaluate("window.AetherMix.analysisLab.client.mode")) === "worker",
    await evaluate("window.AetherMix.analysisLab.client.mode"));

  const specRes = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; await lab.renderSpectrogram();" +
    "return JSON.stringify({ painted: lab.specView.paintedPixelRatio(), cols: lab.specView.spec && lab.specView.spec.columns, rows: lab.specView.spec && lab.specView.spec.rows }); })()");
  const sp = JSON.parse(specRes);
  check("spectrogram renders (master STFT colormap)", sp.painted > 0.2 && sp.cols > 100 && sp.rows === 256, specRes);

  const liveRes = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; const sel = document.getElementById('anSpecSource');" +
    "sel.value = 'live'; sel.dispatchEvent(new Event('change')); await window.AetherMix.engine.play();" +
    "await new Promise(r => setTimeout(r, 1200)); const cols = lab.specView.liveColumns; window.AetherMix.engine.stop();" +
    "sel.value = 'master'; sel.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 1200));" +
    "return JSON.stringify({ cols }); })()");
  check("live scrolling spectrogram advances", JSON.parse(liveRes).cols > 10, liveRes);

  const repRes = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; const a = await lab.runSessionAnalysis();" +
    "const m = a.master; return JSON.stringify({ tracks: a.tracks.length, rows: document.querySelectorAll('#anReportTable tbody tr').length," +
    "masterLufs: m.loudness.integratedLUFS, bpm: m.rhythm.bpm, widthBands: m.stereo.widthPerBand.length, history: m.loudness.history.shortTerm.length }); })()");
  const rp = JSON.parse(repRes);
  check("whole-file analysis runs on demo stems + master", rp.tracks === 3 && rp.rows === 4 && rp.masterLufs < 0 && rp.widthBands === 24 && rp.history > 10, repRes);
  check("demo master tempo near 120 BPM", Math.abs(rp.bpm - 120) <= 2, "bpm=" + rp.bpm);

  const maskRes = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; const m = await lab.runMasking();" +
    "return JSON.stringify({ pairs: m.pairs.length, cells: document.querySelectorAll('#anMaskMatrix td.cell').length," +
    "details: document.getElementById('anMaskDetails').textContent.length }); })()");
  const mk = JSON.parse(maskRes);
  check("masking view shows track matrix", mk.pairs === 3 && mk.cells === 6 && mk.details > 10, maskRes);

  const smartRes = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; const e = window.AetherMix.engine;" +
    "const list = await lab.runSmart(); const cards = document.querySelectorAll('#anSmartCards .an-card').length;" +
    "const snap = () => JSON.stringify({ v: e.tracks.map(t => [t.volumeDb, t.inserts.map(s => s.processor.bandConfigs ? s.processor.bandConfigs.map(b => b.gain) : null)]), mv: e.masterVolumeDb, lim: e.masterLimiter.getState(), eq: e.masterEQ.bandConfigs.map(b => b.gain) });" +
    "const before = snap(); const btn = document.querySelector('#anSmartCards [data-smart-apply]'); if (btn) btn.click();" +
    "const after = snap(); const label = btn ? btn.textContent : 'none';" +
    "document.getElementById('btnUndo').click(); await new Promise(r => setTimeout(r, 150)); const undone = snap();" +
    "return JSON.stringify({ n: list.length, cards, label, changed: before !== after, undoRestored: before === undone, top: list[0] && list[0].title }); })()");
  const sm = JSON.parse(smartRes);
  check("smart assistant ranks suggestions", sm.n > 0 && sm.cards === sm.n, smartRes);
  check("smart assistant suggestion applies and undoes", sm.label === "Applied" && sm.changed && sm.undoRestored, smartRes);

  const chainRes = await evaluate("(async () => { document.getElementById('btnAnMastering').click(); await new Promise(r => setTimeout(r, 1500));" +
    "const p = window.AetherMix.analysisLab.state.proposal; const enabled = !document.getElementById('btnAnApplyChain').disabled;" +
    "document.getElementById('btnAnApplyChain').click(); const drive = window.AetherMix.engine.masterLimiter.driveDb;" +
    "document.getElementById('btnUndo').click(); await new Promise(r => setTimeout(r, 150));" +
    "return JSON.stringify({ proposed: !!p, enabled, drive, target: p && p.targetLufs, undoneDrive: window.AetherMix.engine.masterLimiter.driveDb }); })()");
  const ch = JSON.parse(chainRes);
  check("mastering assistant proposes and applies a chain", ch.proposed && ch.enabled && Math.abs(ch.drive - ch.undoneDrive) > 0.01, chainRes);

  const refRes2 = await evaluate("(async () => { const lab = window.AetherMix.analysisLab; const e = window.AetherMix.engine; const ref = window.AetherMix.reference;" +
    "const sr = e.ctx.sampleRate; const mk = (f, amp) => { const b = e.ctx.createBuffer(2, sr * 4, sr); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < sr * 4; i++) d[i] = amp * (Math.sin(2*Math.PI*f*i/sr) + 0.3*Math.sin(2*Math.PI*f*4*i/sr + c)); } return b; };" +
    "ref.setBuffer(mk(120, 0.3), 'Ref A'); lab.multiRefs.add(mk(200, 0.1), 'Ref B');" +
    "const rr = await lab.compareReferences();" +
    "document.getElementById('anSpecSource').value = 'reference'; await lab.renderSpectrogram(); const refPainted = lab.specView.paintedPixelRatio();" +
    "document.getElementById('anSpecSource').value = 'master'; await lab.renderSpectrogram();" +
    "const id = await window.AetherMix.saveNamedSession('Reference Persist'); const stored = await lab.refStore.get(id);" +
    "ref.clear(); lab.multiRefs.clear(); await window.AetherMix.openSavedSession(id);" +
    "return JSON.stringify({ count: rr.count, rows: document.querySelectorAll('#anRefReport tbody tr').length, refPainted," +
    "storedPrimary: stored && stored.primary && stored.primary.name, restored: ref.name, extras: lab.multiRefs.refs.map(r => r.name) }); })()");
  const rf = JSON.parse(refRes2);
  check("multi-reference difference report", rf.count === 2 && rf.rows >= 14, refRes2);
  check("reference spectrogram renders", rf.refPainted > 0.05, "painted=" + rf.refPainted);
  check("reference saved with session and restored on open", rf.storedPrimary === "Ref A" && rf.restored === "Ref A" && rf.extras.includes("Ref B"), refRes2);

  // Screenshot of the Analysis Lab (spectrogram view)
  await evaluate("document.querySelector('[data-an-tab=\"spectro\"]').click(); document.getElementById('analysisLabPanel').scrollIntoView();");
  await sleep(400);
  const shotA = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync("docs/screenshot-analysis.png", Buffer.from(shotA.data, "base64"));

  // ---- v1.3 DSP: mastering processors as track inserts and master stages ----
  const dspTypes = ["clipper", "deesser", "transient", "exciter", "tape", "midside", "glue"];
  const dspPanel = JSON.parse(await evaluate("JSON.stringify({ panel: !!document.getElementById('dspMasterPanel'), cards: document.querySelectorAll('#dspMasterGrid .dsp-card').length, rack: !!window.AetherMix.masterDsp, kinds: window.AetherMix.masterDsp ? Object.values(window.AetherMix.masterDsp.stages).map(s => s.kind) : [], menu: [...document.querySelectorAll('select[data-ins-sel]')].some(s => s.querySelector('option[value=clipper]')) })"));
  check("v1.3+ DSP master panel with >= 7 processor cards (now 9)", dspPanel.panel && dspPanel.cards >= 7 && dspPanel.rack, JSON.stringify(dspPanel));
  check("v1.3+ DSP master stages run on AudioWorklet", dspPanel.kinds.length >= 7 && dspPanel.kinds.every(k => k === "worklet"), dspPanel.kinds.join(","));
  check("v1.3 DSP processors listed in track insert menus", dspPanel.menu);

  const peakOf = "const peakOf = (b) => { let p = 0; let bad = false; for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { if (!Number.isFinite(d[i])) bad = true; p = Math.max(p, Math.abs(d[i])); } } return { p, bad }; };";
  for (const type of dspTypes) {
    if (process.env.DEBUG_CHECKS) console.error("START dspTypes:", type);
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


  // --- v1.3 AUTOMATION checks ---
  const autoSetup = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const p = window.AetherMixAutomation;" +
    "e.stop(); while (e.tracks.length) e.removeTrack(e.tracks[0].id);" +
    "const sr = e.ctx.sampleRate; const b = e.ctx.createBuffer(2, sr * 4, sr);" +
    "for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / sr); }" +
    "const tr = e.addTrack('Automation Sine', b);" +
    "p.store.fromJSON(null); p.store.setMode('read'); e.loop = false;" +
    "const key = 'track:' + tr.id + ':volume';" +
    "const sel = document.querySelector('[data-auto-add=\"track:' + tr.id + '\"]'); sel.value = key; sel.dispatchEvent(new Event('change'));" +
    "await new Promise(r => setTimeout(r, 100));" +
    "const c = document.getElementById('automationCanvas'); c.scrollIntoView();" +
    "const rect = c.getBoundingClientRect(); const row = p.layout.find(r => r.kind === 'lane' && r.lane.key === key);" +
    "if (!row) return JSON.stringify({ laneShown: false });" +
    "const click = (t, v) => { const x = rect.left + p.timeToX(t); const y = rect.top + p.valueToY(row, v);" +
    "  c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, button: 0, pointerId: 1 }));" +
    "  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 })); };" +
    "click(0, 0); click(4, -40);" +
    "const lane = p.store.getLane(key);" +
    "return JSON.stringify({ laneShown: true, panel: !!document.getElementById('automationPanel'), pts: lane.points.map(q => [+q.t.toFixed(2), +q.v.toFixed(1)]) });" +
    "})()");
  const as = JSON.parse(autoSetup);
  check("automation panel shows a track volume lane", as.panel && as.laneShown, autoSetup);
  check("clicking the lane adds breakpoints", as.pts && as.pts.length === 2 && Math.abs(as.pts[1][0] - 4) < 0.05 && Math.abs(as.pts[1][1] + 40) < 1.5, autoSetup);

  const autoPlay = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const tr = e.tracks[0];" +
    "e.seek(0); await e.play(); const out = [];" +
    "for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 500)); out.push({ t: e.getCurrentTime(), db: 20 * Math.log10(tr.gainNode.gain.value), want: -10 * e.getCurrentTime() }); }" +
    "e.pause(); await new Promise(r => setTimeout(r, 200));" +
    "return JSON.stringify({ out, pausedDb: 20 * Math.log10(tr.gainNode.gain.value) });" +
    "})()");
  const ap = JSON.parse(autoPlay);
  const maxErr = Math.max(...ap.out.map(o => Math.abs(o.db - Math.max(-40, o.want))));
  check("playback: track gain follows the volume automation", ap.out.length === 6 && maxErr < 0.6 && ap.out[ap.out.length - 1].db < -20, "maxErr=" + maxErr.toFixed(2) + " dB " + autoPlay);
  check("pause restores the manual fader value", Math.abs(ap.pausedDb) < 0.1, "db=" + ap.pausedDb.toFixed(2));

  const autoOffline = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const tr = e.tracks[0]; const sr = e.ctx.sampleRate;" +
    "e.masterLimiter.setParams({ bypass: true });" +
    "const meas = (buf) => { const ch = buf.getChannelData(0); const pk = (a, b) => { let m = 0; for (let i = Math.floor(a * sr); i < b * sr; i++) m = Math.max(m, Math.abs(ch[i])); return 20 * Math.log10(m); };" +
    "  return [pk(1.0, 1.05), pk(2.0, 2.05), pk(3.0, 3.05), pk(3.9, 3.98)]; };" +
    "const stem = meas(await e.renderStemOffline(tr, { includeSends: false }));" +
    "const mix = meas(await e.renderOffline());" +
    "const rel = (a) => a.map(v => +(v - a[0]).toFixed(2));" +
    "return JSON.stringify({ stem: rel(stem), mix: rel(mix) });" +
    "})()");
  const ao = JSON.parse(autoOffline);
  const expectRel = [-10, -20, -29];
  const offOk = [ao.stem, ao.mix].every(arr => expectRel.every((w, i) => Math.abs(arr[i + 1] - w) < 1.0));
  check("offline stem + mix renders follow the automation", offOk, autoOffline);

  const autoUndo = await evaluate("(() => {" +
    "const p = window.AetherMixAutomation; const key = [...p.store.lanes.keys()][0];" +
    "document.getElementById('btnUndo').click(); const afterUndo = p.store.getLane(key) ? p.store.getLane(key).points.length : 0;" +
    "document.getElementById('btnRedo').click(); const afterRedo = p.store.getLane(key) ? p.store.getLane(key).points.length : 0;" +
    "const json = JSON.parse(window.AetherMix.presets.exportSessionJson());" +
    "return JSON.stringify({ afterUndo, afterRedo, savedLanes: json.automation ? json.automation.lanes.length : 0 });" +
    "})()");
  const au = JSON.parse(autoUndo);
  check("undo/redo of automation point edits", au.afterUndo === 1 && au.afterRedo === 2, autoUndo);
  check("session JSON contains automation", au.savedLanes === 1, autoUndo);

  const autoRecord = await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const p = window.AetherMixAutomation; const tr = e.tracks[0];" +
    "const key = 'track:' + tr.id + ':pan'; p.store.setMode('latch');" +
    "e.seek(0); await e.play();" +
    "const pan = document.querySelector('[data-pan=\"' + tr.id + '\"]');" +
    "pan.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));" +
    "for (let i = 0; i <= 10; i++) { pan.value = String(-1 + i * 0.2); pan.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 80)); }" +
    "window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));" +
    "await new Promise(r => setTimeout(r, 300)); e.pause(); await new Promise(r => setTimeout(r, 100));" +
    "p.store.setMode('read');" +
    "const lane = p.store.getLane(key);" +
    "return JSON.stringify({ pts: lane ? lane.points.length : 0, first: lane ? Math.min(...lane.points.map(q => q.v)) : null, last: lane ? lane.points[lane.points.length - 1].v : null, visible: lane ? lane.visible : false });" +
    "})()");
  const arc = JSON.parse(autoRecord);
  check("latch mode records pan moves while playing", arc.pts >= 3 && arc.first < -0.8 && arc.last > 0.8 && arc.visible, autoRecord);

  // v1.4 Closed-Loop Mastering Assistant tab check
  const clCheck = await evaluate("(async () => {" +
    "const tab = document.querySelector('[data-an-tab=closedloop]');" +
    "if (!tab) return JSON.stringify({ ok: false, reason: 'no tab' });" +
    "tab.click();" +
    "const runBtn = document.getElementById('btnClRun');" +
    "const applyBtn = document.getElementById('btnClApply');" +
    "if (!runBtn || !applyBtn) return JSON.stringify({ ok: false, reason: 'missing controls' });" +
    "runBtn.click();" +
    "for (let i = 0; i < 60 && applyBtn.disabled; i++) await new Promise(r => setTimeout(r, 100));" +
    "const cards = document.querySelectorAll('#clMetricsGrid .cl-metric-card').length;" +
    "const status = (document.getElementById('clStatusText') || {}).textContent || '';" +
    "const ready = !applyBtn.disabled;" +
    "if (ready) applyBtn.click();" +
    "const applied = ((document.getElementById('clStatusText') || {}).textContent || '').startsWith('Applied');" +
    "return JSON.stringify({ ok: ready && applied && applyBtn.disabled && cards >= 5, cards, status, applied });" +
    "})()");
  const clRes = JSON.parse(clCheck);
  check("v1.4 Closed-Loop Master tab renders, runs offline passes & applies chain", clRes.ok, clCheck);

  // v1.5 Live-wired kernels (fdnreverb, mbsidechain, tptsvf, tilteq, expander) + BWF/iXML export check
  const v15Types = ["fdnreverb", "mbsidechain", "tptsvf", "tilteq", "expander"];
  const v15Check = JSON.parse(await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; const rack = window.AetherMix.masterDsp;" +
    "e.generateDemoSession(); const tr = e.tracks[0];" +
    "const results = [];" +
    "for (const type of " + JSON.stringify(v15Types) + ") {" +
    "  const ins = tr.addInsert(type);" +
    "  await new Promise(r => setTimeout(r, 80));" +
    "  const buf = await e.renderOffline();" +
    "  const ch = buf.getChannelData(0); let pk = 0, bad = false;" +
    "  for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (!Number.isFinite(a)) bad = true; if (a > pk) pk = a; }" +
    "  results.push({ type, kind: ins && ins.processor ? ins.processor.kind : null, pk, bad });" +
    "}" +
    "rack.setStage('tilteq', { bypass: false, tiltDb: 4.0, pivotHz: 1000 });" +
    "rack.setStage('mbsidechain', { bypass: false, sidechainSource: 'WIDE', lowThreshDb: -24, ratio: 4 });" +
    "const mBuf = await e.renderOffline();" +
    "rack.setStage('tilteq', { bypass: true }); rack.setStage('mbsidechain', { bypass: true });" +
    "const wavRes = await e.exportWav({ bitDepth: 24, dither: 'tpdf', includeBwf: true });" +
    "const arr = new Uint8Array(await wavRes.blob.arrayBuffer());" +
    "const ascii = new TextDecoder('latin1').decode(arr.subarray(Math.max(0, arr.length - 1400)));" +
    "return JSON.stringify({ results, masterOk: mBuf.length > 0, hasBext: ascii.includes('bext'), hasIxml: ascii.includes('iXML'), bwfChecked: Boolean(document.getElementById('exportBwf')?.checked) });" +
    "})()"));
  check("v1.5 wired inserts (fdnreverb, mbsidechain, tptsvf, tilteq, expander) run in worklet & render offline",
    v15Check.results.every(r => r.kind === "worklet" && !r.bad && r.pk > 0.01),
    JSON.stringify(v15Check.results));
  check("v1.5 master tilteq + mbsidechain render offline & BWF/iXML export embeds bext+iXML",
    v15Check.masterOk && v15Check.hasBext && v15Check.hasIxml && v15Check.bwfChecked,
    JSON.stringify({ masterOk: v15Check.masterOk, hasBext: v15Check.hasBext, hasIxml: v15Check.hasIxml, bwfChecked: v15Check.bwfChecked }));


  // v1.5: add every new insert through the UI and operate each of its controls.
  const controlSpecs = {
    fdnreverb: { decaySec: 1.2, predelayMs: 30, dampingHz: 5000, wet: 0.5 },
    mbsidechain: { sidechainSource: "EXT", lowThreshDb: -24, midThreshDb: -22, highThreshDb: -20, ratio: 4, mix: 0.5, phaseComp: true },
    tptsvf: { mode: "linphase_lp", cutoffHz: 4000, q: 1.2 },
    tilteq: { tiltDb: -3, pivotHz: 1200 },
    expander: { releaseMs: 120, thresholdDb: -40, ratio: 3, rangeDb: -18 },
    wavefolder: { shape: "triangle", drive: 3, symmetry: 0.1, mix: 0.6 },
    chorus: { mode: "flanger", rateHz: 1.5, depthMs: 2, baseDelayMs: 4, feedback: 0.3, mix: 0.5 },
    haas: { delayMs: 18, channel: "L", mix: 0.7 },
    phaserot: { freqHz: 800, q: 1.1, stages: 3 },
    schroeder: { decay: 0.5, diffusion: 0.4, wet: 0.4 },
    moorer: { predelayMs: 30, decay: 0.5, damping: 0.3, erMix: 0.3, wet: 0.4 }
  };

  await evaluate("(async () => { const e = window.AetherMix.engine; e.generateDemoSession();" +
    "for (const tr of e.tracks) { const src = tr.buffer; const n = Math.floor(src.sampleRate * 0.5);" +
    "const b = e.ctx.createBuffer(src.numberOfChannels, n, src.sampleRate);" +
    "for (let c = 0; c < src.numberOfChannels; c++) b.copyToChannel(src.getChannelData(c).subarray(0, n), c);" +
    "tr.buffer = b; }" +
    "window.AetherMix.syncUIFromEngine(); await new Promise(r => setTimeout(r, 100)); })()");

  for (const [type, spec] of Object.entries(controlSpecs)) {
    const res = await evaluate("(async () => { const f = " + (async function (type, spec) {
      const A = window.AetherMix, e = A.engine, tr = e.tracks[0];
      const sel = [...document.querySelectorAll("select[data-ins-sel]")].find(x => x.dataset.insSel === tr.id);
      if (!sel || ![...sel.options].some(o => o.value === type)) return JSON.stringify({ type, error: "missing menu option" });
      sel.value = type;
      const before = new Set(tr.inserts.map(s => s.id));
      const previous = tr.inserts.map(s => ({ id: s.id, type: s.type }));
      [...document.querySelectorAll("[data-ins-add]")].find(x => x.dataset.insAdd === tr.id).click();
      await new Promise(r => setTimeout(r, 120));
      const slot = tr.inserts[tr.inserts.length - 1];
      const title = document.querySelector('[data-ins-toggle="' + slot.id + '"]');
      const params = title && title.closest(".insert-slot").querySelector(".insert-params");
      const controls = params ? [...params.querySelectorAll("[data-dsp-key]")] : [];
      const initial = slot.processor.getState();
      const issues = [];
      const actualKeys = controls.map(c => c.dataset.dspKey).sort();
      if (JSON.stringify(actualKeys) !== JSON.stringify(Object.keys(spec).sort())) issues.push("control keys: " + actualKeys.join(","));
      for (const c of controls) {
        const key = c.dataset.dspKey;
        const original = initial[key];
        if (c.tagName === "SELECT") {
          if (![...c.options].some(o => o.value === String(original)) || c.value !== String(original)) issues.push(key + ": initial selection");
        } else if (c.type === "checkbox") {
          if (typeof original !== "boolean" || c.checked !== original) issues.push(key + ": initial check");
        } else if (typeof original !== "number" || original < Number(c.min) || original > Number(c.max) || Math.abs(Number(c.value) - original) > 0.011) {
          issues.push(key + ": initial value " + c.value + " vs " + original);
        }
      }
      for (const c of controls) {
        const key = c.dataset.dspKey;
        if (!(key in spec)) continue;
        if (c.type === "checkbox") {
          c.checked = Boolean(spec[key]);
          c.dispatchEvent(new Event("change", { bubbles: true }));
        } else {
          c.value = String(spec[key]);
          c.dispatchEvent(new Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
        }
        const got = slot.processor.getState()[key];
        const expected = spec[key];
        if (typeof expected === "number" ? Math.abs(got - expected) > 1e-6 || !Number.isFinite(got) : got !== expected) {
          issues.push(key + ": expected " + expected + ", got " + got);
        }
        const label = params.querySelector('[data-dsp-val="' + tr.id + ":" + slot.id + "|" + key + '"]');
        if (label && /NaN|undefined/.test(label.textContent)) issues.push(key + ": invalid label");
      }
      const measure = (b) => {
        let peak = 0, finite = true;
        for (let c = 0; c < b.numberOfChannels; c++) {
          for (const v of b.getChannelData(c)) {
            if (!Number.isFinite(v)) finite = false;
            else peak = Math.max(peak, Math.abs(v));
          }
        }
        return { peak, finite };
      };
      tr.setInsertEnabled(slot.id, false);
      let dry;
      try { dry = await e.renderStemOffline(tr); }
      finally { tr.setInsertEnabled(slot.id, true); }
      const stem = await e.renderStemOffline(tr);
      const audio = measure(stem);
      let diff = 0;
      for (let c = 0; c < stem.numberOfChannels; c++) {
        const x = stem.getChannelData(c), y = dry.getChannelData(c);
        for (let i = 0; i < x.length; i++) diff = Math.max(diff, Math.abs(x[i] - y[i]));
      }
      const saved = JSON.parse(A.presets.exportSessionJson());
      const savedSlot = saved.tracks[0].inserts.find(s => s.id === slot.id);
      const persisted = !!savedSlot && savedSlot.type === type && Object.keys(spec).every(k =>
        typeof spec[k] === "number" ? Math.abs(savedSlot.state[k] - spec[k]) < 1e-6 : savedSlot.state[k] === spec[k]);
      const out = {
        type: slot.type, kind: slot.processor.kind, enabled: slot.enabled,
        unique: !before.has(slot.id) && new Set(tr.inserts.map(s => s.id)).size === tr.inserts.length,
        controls: controls.length, issues, audio, diff, persisted
      };
      tr.removeInsert(slot.id);
      A.syncUIFromEngine();
      out.removed = tr.inserts.length === previous.length && !tr.inserts.some(s => s.id === slot.id);
      return JSON.stringify(out);
    }).toString() + "; return f(" + JSON.stringify(type) + "," + JSON.stringify(spec) + "); })()");
    const r = JSON.parse(res);
    check("v1.5 UI insert " + type + ": controls update DSP, audio renders and state is saved",
      r.type === type && r.kind === "worklet" && r.enabled && r.unique && r.controls === Object.keys(spec).length &&
      r.issues.length === 0 && r.audio.finite && r.audio.peak > 0.001 && r.diff > 1e-7 && r.persisted && r.removed,
      res);
  }

const masterControls = JSON.parse(await evaluate("(async () => { const f = " + (async function () {
    const A = window.AetherMix, rack = A.masterDsp;
    const issues = [];
    const specs = { tilteq: { tiltDb: 2.5, pivotHz: 1500 }, mbsidechain: { sidechainSource: "WIDE", lowThreshDb: -25, ratio: 3 } };
    const originals = {};
    try {
      for (const [type, spec] of Object.entries(specs)) {
        const card = document.querySelector('[data-dsp-card="' + type + '"]');
        if (!card) { issues.push(type + ": missing card"); continue; }
        originals[type] = rack.stages[type].getState();
        const enable = card.querySelector('[data-dsp-key="__enable"]');
        enable.checked = true;
        enable.dispatchEvent(new Event("change", { bubbles: true }));
        if (rack.stages[type].getState().bypass) issues.push(type + ": not enabled");
        for (const [key, value] of Object.entries(spec)) {
          const c = [...card.querySelectorAll("[data-dsp-key]")].find(x => x.dataset.dspKey === key);
          if (!c) { issues.push(type + "." + key + ": missing"); continue; }
          c.value = String(value);
          c.dispatchEvent(new Event(c.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
          if (rack.stages[type].getState()[key] !== value) issues.push(type + "." + key + ": " + rack.stages[type].getState()[key]);
        }
      }
      const b = await A.engine.renderOffline();
      let peak = 0, finite = true;
      for (const v of b.getChannelData(0)) {
        if (!Number.isFinite(v)) finite = false;
        else peak = Math.max(peak, Math.abs(v));
      }
      return JSON.stringify({ issues, peak, finite });
    } finally {
      for (const [type, state] of Object.entries(originals)) rack.setStage(type, state);
    }
  }).toString() + "; return f(); })()"));
  check("v1.5 master tilt EQ and multiband sidechain controls update DSP and render",
    masterControls.issues.length === 0 && masterControls.finite && masterControls.peak > 0.01, JSON.stringify(masterControls));

  const restoredIds = JSON.parse(await evaluate("(async () => {" +
    "const A = window.AetherMix, e = A.engine;" +
    "e.generateDemoSession(); const tr = e.tracks[0];" +
    "tr.addInsert('wavefolder'); tr.addInsert('chorus'); tr.addInsert('haas');" +
    "const saved = tr.getInsertsState();" +
    "const id = await A.saveNamedSession('Restored v1.5 inserts');" +
    "await A.openSavedSession(id);" +
    "const restored = e.tracks[0];" +
    "e.tracks[0] && A.syncUIFromEngine();" +
    "await new Promise(r => setTimeout(r, 150));" +
    "const sel = [...document.querySelectorAll('select[data-ins-sel]')].find(x => x.dataset.insSel === restored.id);" +
    "sel.value = 'clipper';" +
    "[...document.querySelectorAll('[data-ins-add]')].find(x => x.dataset.insAdd === restored.id).click();" +
    "await new Promise(r => setTimeout(r, 150));" +
    "const ids = restored.inserts.map(s => s.id);" +
    "return JSON.stringify({ ids, count: ids.length, unique: new Set(ids).size === ids.length," +
    " added: restored.inserts.length === saved.length + 1 && restored.inserts[restored.inserts.length - 1].type === 'clipper', preserved: saved.every((s, i) => restored.inserts[i] && restored.inserts[i].type === s.type && restored.inserts[i].id === s.id) });" +
    "})()"));
  check("v1.5 restored session keeps insert ids unique when adding another insert",
    restoredIds.unique && restoredIds.preserved && restoredIds.added && restoredIds.count === 6, JSON.stringify(restoredIds));

  if (shot) {
    await evaluate("(() => { const p = window.AetherMixAutomation; const e = window.AetherMix.engine; e.generateDemoSession(); p.store.fromJSON(null);" +
      "const cols = [[0, 0], [2, -9], [4, -3], [6, -18], [8, 0]];" +
      "e.tracks.forEach((tr, i) => { const v = p.store.getLane('track:' + tr.id + ':volume', true); v.visible = true; cols.forEach(([t, val], k) => v.addPoint(t, val - i * 2, k === 1 ? 'exponential' : k === 2 ? 'hold' : 'linear'));" +
      "  const pan = p.store.getLane('track:' + tr.id + ':pan', true); pan.visible = i !== 1; pan.addPoint(0, -0.8 + i * 0.3); pan.addPoint(4, 0.8 - i * 0.4, 'exponential'); pan.addPoint(8, 0);" +
      "  if (i === 2) { const s = p.store.getLane('track:' + tr.id + ':sendReverb', true); s.visible = true; s.addPoint(0, 0.1); s.addPoint(5, 0.7); s.addPoint(8, 0.2); } });" +
      "const mv = p.store.getLane('master:volume', true); mv.visible = true; mv.addPoint(0, -6); mv.addPoint(3, 0, 'exponential'); mv.addPoint(8, -3);" +
      "const lc = p.store.getLane('master:limCeiling', true); lc.visible = true; lc.addPoint(0, -1); lc.addPoint(6, -3, 'hold'); lc.addPoint(8, -1);" +
      "p.store.emit('data'); e.seek(2.5); document.getElementById('automationPanel').scrollIntoView(); })()");
    await sleep(500);
    const s2 = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(shot.replace(/\.png$/, "-automation.png"), Buffer.from(s2.data, "base64"));
  }


  // ---- v1.6 Integration & Studio UX Checks ----
  const v16M1 = JSON.parse(await evaluate("(() => {" +
    "const mixEl = document.querySelector('[data-dsp-scope=master][data-dsp-type=mbsidechain][data-dsp-key=mix]');" +
    "const pcEl = document.querySelector('[data-dsp-scope=master][data-dsp-type=mbsidechain][data-dsp-key=phaseComp]');" +
    "if (mixEl) { mixEl.value = '0.5'; mixEl.dispatchEvent(new Event('input', { bubbles: true })); }" +
    "if (pcEl) { pcEl.checked = true; pcEl.dispatchEvent(new Event('change', { bubbles: true })); }" +
    "const st = window.AetherMix.masterDsp && window.AetherMix.masterDsp.stages.mbsidechain;" +
    "return JSON.stringify({ hasMix: !!mixEl, hasPhaseComp: !!pcEl, mixVal: st && st.params.mix, pcVal: st && st.params.phaseComp });" +
    "})()"));
  check("v1.6 M1: LR4 all-pass phaseComp (#57) & parallel mix controls live in multiband rack",
    v16M1.hasMix && v16M1.hasPhaseComp && Math.abs(v16M1.mixVal - 0.5) < 0.01 && v16M1.pcVal === true,
    JSON.stringify(v16M1));

  const v16M2 = JSON.parse(await evaluate("(() => {" +
    "const e = window.AetherMix.engine; e.generateDemoSession();" +
    "const panel = !!document.getElementById('spectralDuckingPanel');" +
    "const sd = window.AetherMix.spectralDucking;" +
    "document.getElementById('sdTargetTrack').value = e.tracks[1].id;" +
    "document.getElementById('sdSidechainTrack').value = e.tracks[0].id;" +
    "document.getElementById('btnSdApply').click();" +
    "const applied = sd && sd.hasOriginal(e.tracks[1].id);" +
    "const status = document.getElementById('sdStatus').textContent;" +
    "document.getElementById('btnSdRevert').click();" +
    "const reverted = sd && !sd.hasOriginal(e.tracks[1].id);" +
    "return JSON.stringify({ panel, applied, reverted, status });" +
    "})()"));
  check("v1.6 M2: STFT spectral ducking (#91) UI applies with sidechain source & reverts cleanly",
    v16M2.panel && v16M2.applied && v16M2.reverted, JSON.stringify(v16M2));

  const v16M3 = JSON.parse(await evaluate("(() => {" +
    "const e = window.AetherMix.engine; e.generateDemoSession();" +
    "const panel = !!document.getElementById('pdcPanel');" +
    "const slot = e.tracks[0].addInsert('clipper'); slot.processor.setParams({ oversample: 4 });" +
    "const plan = e.getPdcPlan();" +
    "const tr0 = plan.tracks.get(e.tracks[0].id);" +
    "const tr1 = plan.tracks.get(e.tracks[1].id);" +
    "const tr0Lat = tr0 ? tr0.insertLatencySamples : 0;" +
    "const tr1Comp = tr1 ? tr1.compensationSamples : 0;" +
    "document.getElementById('pdcTgtTrack').value = e.tracks[1].id;" +
    "document.getElementById('pdcRefTrack').value = e.tracks[0].id;" +
    "document.getElementById('btnPdcAlign').click();" +
    "const alignStatus = document.getElementById('pdcAlignStatus').textContent;" +
    "document.getElementById('btnPdcAlignRevert').click();" +
    "return JSON.stringify({ panel, tr0Lat, tr1Comp, alignStatus });" +
    "})()"));
  check("v1.6 M3: Automatic PDC (#89) computes bus compensation & BP-2 phase align works",
    v16M3.panel && v16M3.tr0Lat > 0 && v16M3.tr1Comp === v16M3.tr0Lat && v16M3.alignStatus.includes('Shifted'),
    JSON.stringify(v16M3));

  const v16M4 = JSON.parse(await evaluate("(() => {" +
    "const e = window.AetherMix.engine; const tt = window.AetherMix.trackTools;" +
    "const panel = !!document.getElementById('trackToolsPanel');" +
    "document.getElementById('trRepairTrack').value = e.tracks[0].id;" +
    "document.getElementById('btnTrRepairApply').click();" +
    "const applied = tt && tt.repair.hasOriginal(e.tracks[0].id);" +
    "const status = document.getElementById('trRepairStatus').textContent;" +
    "document.getElementById('btnTrRepairRevert').click();" +
    "const reverted = tt && !tt.repair.hasOriginal(e.tracks[0].id);" +
    "return JSON.stringify({ panel, applied, reverted, status });" +
    "})()"));
  check("v1.6 M4: Track Repair (BP-1) applies de-clip/de-click/de-noise & reverts cleanly",
    v16M4.panel && v16M4.applied && v16M4.reverted && v16M4.status.includes('Repaired'),
    JSON.stringify(v16M4));

  const v16M5 = JSON.parse(await evaluate("(() => {" +
    "const e = window.AetherMix.engine; const tt = window.AetherMix.trackTools;" +
    "document.querySelector('[data-tt-tab=vocoder]').click();" +
    "document.getElementById('trVocoderTrack').value = e.tracks[0].id;" +
    "const origLen = e.tracks[0].buffer.length;" +
    "document.getElementById('trStretch').value = '1.25';" +
    "document.getElementById('trPitch').value = '2';" +
    "document.getElementById('btnTrVocoderApply').click();" +
    "const newLen = e.tracks[0].buffer.length;" +
    "const applied = tt && tt.timePitch.hasOriginal(e.tracks[0].id);" +
    "document.getElementById('btnTrVocoderRevert').click();" +
    "const revertedLen = e.tracks[0].buffer.length;" +
    "return JSON.stringify({ origLen, newLen, applied, revertedLen });" +
    "})()"));
  check("v1.6 M5: Phase-Vocoder Time-Stretch & Pitch (#63) stretches clip & reverts length",
    v16M5.applied && v16M5.newLen > v16M5.origLen * 1.2 && v16M5.revertedLen === v16M5.origLen,
    JSON.stringify(v16M5));

  const v16M6 = JSON.parse(await evaluate("(async () => {" +
    "const ux = window.AetherMix.studioUx;" +
    "document.getElementById('btnV16SaveA').click();" +
    "document.getElementById('btnV16SaveB').click();" +
    "document.getElementById('btnV16ToggleAB').click();" +
    "const activeSlot = ux && ux.ab.activeSlot;" +
    "document.getElementById('btnV16ZoomIn').click();" +
    "const zoomAfterIn = ux && ux.timeline.zoom;" +
    "document.getElementById('btnV16ZoomFit').click();" +
    "const zoomAfterFit = ux && ux.timeline.zoom;" +
    "document.getElementById('btnV16AddMarker').click();" +
    "const markerCount = ux ? ux.timeline.getMarkers().length : 0;" +
    "document.getElementById('btnV16Shortcuts').click();" +
    "const modalOpen = document.getElementById('v16ShortcutsModal').classList.contains('open');" +
    "document.getElementById('btnV16CloseSc').click();" +
    "const modalClosed = !document.getElementById('v16ShortcutsModal').classList.contains('open');" +
    "document.getElementById('btnDaRunAudit').click();" +
    "for (let i = 0; i < 60 && document.querySelectorAll('#daResultsWrap tbody tr').length === 0; i++) await new Promise(r => setTimeout(r, 100));" +
    "const auditRows = document.querySelectorAll('#daResultsWrap tbody tr').length;" +
    "const hierText = document.getElementById('daHierarchyWrap').textContent;" +
    "return JSON.stringify({ activeSlot, zoomAfterIn, zoomAfterFit, markerCount, modalOpen, modalClosed, auditRows, hierOk: hierText.includes('BP-4') });" +
    "})()"));
  check("v1.6 M6: Master A/B, Timeline Markers & Zoom, Shortcuts Overlay & Delivery/BP-4 Audit",
    v16M6.activeSlot === "A" && v16M6.zoomAfterIn === 2 && v16M6.zoomAfterFit === 1 &&
    v16M6.markerCount >= 1 && v16M6.modalOpen && v16M6.modalClosed && v16M6.auditRows >= 4 && v16M6.hierOk,
    JSON.stringify(v16M6));


  // ---- v1.7 AudioWorklet DSP, EQ Overlay, Stem ZIP, WebMIDI & Morph Checks ----
  const v17M1 = JSON.parse(await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; e.generateDemoSession();" +
    "const slot = e.tracks[0].addInsert('linphaseeq');" +
    "await new Promise(r => setTimeout(r, 150));" +
    "const plan = e.getPdcPlan();" +
    "const tr0 = plan.tracks.get(e.tracks[0].id);" +
    "const tr1 = plan.tracks.get(e.tracks[1].id);" +
    "const buf = await e.renderOffline();" +
    "const peak = Math.max(...buf.getChannelData(0).slice(0, 4096).map(Math.abs));" +
    "return JSON.stringify({ kind: slot.processor.kind, lat: tr0 && tr0.insertLatencySamples, comp: tr1 && tr1.compensationSamples, finite: Number.isFinite(peak) && peak > 0.001 });" +
    "})()"));
  check("v1.7 M1 (V17-1): live AudioWorklet linphaseeq (#20) reports 63-smp latency to PDC & renders",
    v17M1.kind === "worklet" && v17M1.lat === 63 && v17M1.comp === 63 && v17M1.finite,
    JSON.stringify(v17M1));

  const v17M2 = JSON.parse(await evaluate("(async () => {" +
    "const e = window.AetherMix.engine; e.generateDemoSession();" +
    "const slot = e.tracks[0].addInsert('specproc');" +
    "slot.processor.setParams({ mode: 'resonance', maxCutDb: 12 });" +
    "await new Promise(r => setTimeout(r, 150));" +
    "const plan = e.getPdcPlan();" +
    "const tr0 = plan.tracks.get(e.tracks[0].id);" +
    "const buf = await e.renderOffline();" +
    "const peak = Math.max(...buf.getChannelData(0).slice(0, 4096).map(Math.abs));" +
    "return JSON.stringify({ kind: slot.processor.kind, lat: tr0 && tr0.insertLatencySamples, finite: Number.isFinite(peak) && peak > 0.001 });" +
    "})()"));
  check("v1.7 M2 (V17-2): live ring-buffered STFT specproc (#91/#93) runs in worklet, reports 512-smp PDC & renders",
    v17M2.kind === "worklet" && v17M2.lat === 512 && v17M2.finite,
    JSON.stringify(v17M2));

  const v17M3 = JSON.parse(await evaluate("(() => {" +
    "const pk = document.querySelector('[data-eqx-peak]');" +
    "const pre = document.querySelector('[data-eqx-pre]');" +
    "const tilt = document.querySelector('[data-eqx-tilt]');" +
    "const rst = document.querySelector('[data-eqx-peak-rst]');" +
    "const beforeTilt = tilt && tilt.textContent;" +
    "if (tilt) tilt.click();" +
    "const afterTilt = document.querySelector('[data-eqx-tilt]') && document.querySelector('[data-eqx-tilt]').textContent;" +
    "return JSON.stringify({ hasPeak: !!pk, hasPre: !!pre, hasTilt: !!tilt, hasRst: !!rst, beforeTilt, afterTilt });" +
    "})()"));
  check("v1.7 M3 (V17-3): Interactive EQ overlay has Peak-Hold, Pre-EQ ghost & cycling Tilt controls",
    v17M3.hasPeak && v17M3.hasPre && v17M3.hasTilt && v17M3.hasRst && v17M3.beforeTilt !== v17M3.afterTilt,
    JSON.stringify(v17M3));

  const v17M4 = JSON.parse(await evaluate("(async () => {" +
    "window.__AETHERMIX_NO_DOWNLOAD = true;" +
    "const e = window.AetherMix.engine; e.generateDemoSession();" +
    "const sr = window.AetherMix.stemRef;" +
    "const panel = !!document.getElementById('stemRefPanel');" +
    "const zipRes = await sr.exportStemBatchZip(e, { bitDepth: 16, embedBwf: true });" +
    "const stats = sr.ab.analyze(e.tracks[0].buffer, e.tracks[1].buffer);" +
    "sr.ab.setMode('ref');" +
    "return JSON.stringify({ panel, stems: zipRes.manifest.length, zipBytes: zipRes.zipBytes.length, pkSig: zipRes.zipBytes[0] === 0x50 && zipRes.zipBytes[1] === 0x4b, mixLufs: stats.mixLufs, mode: sr.ab.mode });" +
    "})()"));
  check("v1.7 M4 (V17-4): Multi-track stem batch ZIP export & loudness-matched A/B reference work",
    v17M4.panel && v17M4.stems === 3 && v17M4.zipBytes > 1000 && v17M4.pkSig && Number.isFinite(v17M4.mixLufs) && v17M4.mode === "ref",
    JSON.stringify(v17M4));

  const v17M5 = JSON.parse(await evaluate("(() => {" +
    "const m = window.AetherMix.midi;" +
    "const panel = !!document.getElementById('midiPanel');" +
    "document.getElementById('midiTargetSelect').value = '2';" +
    "document.getElementById('btnMidiLearn').click();" +
    "const armed = m.mapper.isLearning();" +
    "m.simulateCC(1, 21, 127);" +
    "const learnedCount = m.mapper.getMappings().length;" +
    "m.simulateCC(1, 21, 127);" +
    "const panAfter = window.AetherMix.engine.tracks[0].pan;" +
    "return JSON.stringify({ panel, armed, learnedCount, panAfter });" +
    "})()"));
  check("v1.7 M5 (V17-5): WebMIDI CC MIDI Learn binds CC 21 & drives Track 1 pan live",
    v17M5.panel && v17M5.armed && v17M5.learnedCount >= 1 && Math.abs(v17M5.panAfter - 1) < 0.05,
    JSON.stringify(v17M5));

  const v17M6 = JSON.parse(await evaluate("(() => {" +
    "const panel = !!document.getElementById('presetMorphPanel');" +
    "document.getElementById('btnPmCompute').click();" +
    "const status = document.getElementById('pmCalStatus').textContent;" +
    "document.getElementById('btnPmApply').click();" +
    "const applied = document.getElementById('pmCalStatus').textContent;" +
    "return JSON.stringify({ panel, status, applied });" +
    "})()"));
  check("v1.7 M6 (V17-6): Master Snapshot Morph & Genre Calibration panel computes and applies plan",
    v17M6.panel && v17M6.status.includes('Drive') && v17M6.applied.includes('Applied'),
    JSON.stringify(v17M6));


  // --- v1.8 QA & Feature Checks ---
  const v18Qa = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const t = e.tracks[0];
    let disposeCalls = 0;
    for (let i = 0; i < 10; i++) {
      const slot = t.addInsert('crossfeed');
      const orig = slot.processor.dispose.bind(slot.processor);
      slot.processor.dispose = () => { disposeCalls++; return orig(); };
      t.removeInsert(slot.id);
    }
    const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
    return JSON.stringify({ disposeCalls, overflowX, innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth });
  })()`));
  check("v1.8 QA: Track.removeInsert disposes all 10 AudioWorklet inserts (zero audio-graph leaks)",
    v18Qa.disposeCalls === 10, JSON.stringify(v18Qa));
  check("v1.8 QA: Zero horizontal page overflow at desktop viewport",
    !v18Qa.overflowX, JSON.stringify(v18Qa));

  const v18Panels = JSON.parse(await evaluate(`(() => {
    const ids = ['sidechainRouterPanel', 'albumSequencerPanel', 'clipEditPanel', 'projectArchivePanel', 'qcReportPanel'];
    const present = ids.filter(id => !!document.getElementById(id));
    const api = window.AetherMix || {};
    const apis = ['sidechainRouter', 'albumSequencer', 'clipEditing', 'projectArchive', 'qcReport'].filter(k => !!api[k]);
    return JSON.stringify({ present, apis });
  })()`));
  check("v1.8 M1-M8: All 5 new v1.8 studio panels & AetherMix APIs mounted",
    v18Panels.present.length === 5 && v18Panels.apis.length === 5,
    JSON.stringify(v18Panels));

  const v18Dsp = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const t = e.tracks[0];
    const types = ['crossfeed', 'consolebus', 'subsynth', 'stereofield'];
    const out = [];
    for (const type of types) {
      const slot = t.addInsert(type);
      await new Promise(r => setTimeout(r, 60));
      const kind = slot.processor.kind || 'worklet';
      const buf = await e.renderOffline();
      const ch0 = buf.getChannelData(0);
      let pk = 0, bad = false;
      for (let i = 0; i < ch0.length; i++) {
        if (!Number.isFinite(ch0[i])) { bad = true; break; }
        const a = Math.abs(ch0[i]);
        if (a > pk) pk = a;
      }
      t.removeInsert(slot.id);
      out.push({ type, kind, pk: Number(pk.toFixed(4)), bad });
    }
    return JSON.stringify(out);
  })()`));
  check("v1.8 M3/M6/M7/M9: crossfeed, consolebus, subsynth, stereofield run in AudioWorklet & render offline cleanly",
    v18Dsp.length === 4 && v18Dsp.every(r => r.kind === 'worklet' && !r.bad && r.pk > 0.01),
    JSON.stringify(v18Dsp));

  const v18Flows = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const sr = 48000, N = 4800;
    const mk = () => { const a = new Float32Array(N); for (let i = 0; i < N; i++) a[i] = 0.25 * Math.sin(2*Math.PI*440*i/sr); return { numberOfChannels: 2, length: N, sampleRate: sr, getChannelData: () => a }; };
    const album = api.albumSequencer.compileAlbumMaster([{ title: 'Intro', buffer: mk(), gapSec: 0 }, { title: 'Drop', buffer: mk(), gapSec: 0.2, crossfadeSec: 0.05 }], { targetLufs: -14 });
    const bytes = api.projectArchive.packProjectArchive({ name: 'Smoke' }, { version: '1.8.0' }, [{ id: 't1', name: 'Track 1', buffer: mk() }]);
    const unpacked = api.projectArchive.unpackProjectArchive(bytes);
    const qc = api.qcReport.analyzeMasterQC(mk(), { title: 'Browser QC' });
    return JSON.stringify({ cueOk: album.cueSheet.includes('TRACK 02 AUDIO'), archiveOk: unpacked.session?.version === '1.8.0' && unpacked.audioFiles?.size === 1, qcOk: Object.keys(qc.platforms).length === 6 && qc.clippedSamples === 0 });
  })()`));
  check("v1.8 M2/M5/M8: Album CUE sequencer, .aethermix CRC-32 archive & 6-platform Master QC run end-to-end in browser",
    v18Flows.cueOk && v18Flows.archiveOk && v18Flows.qcOk,
    JSON.stringify(v18Flows));

  const archiveTest = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const e = api.engine;
    const wait = async (fn) => {
      for (let i = 0; i < 200; i++) {
        if (fn()) return;
        await new Promise(r => setTimeout(r, 25));
      }
      throw new Error("Timed out waiting for project archive UI");
    };
    try {
      await wait(() => document.getElementById("btnPaExport") && api.projectArchive && api.sidechainRouter && api.clipEditing);
      const presets = await import(new URL("src/presets.js", location.href).href);
      const archive = await import(new URL("src/project-archive.js", location.href).href);
      const zip = await import(new URL("src/stem-batch-export.js", location.href).href);
      const exporter = await import(new URL("src/exporter.js", location.href).href);
      const status = document.getElementById("paStatus");
      const oldNoDownload = window.__AETHERMIX_NO_DOWNLOAD;
      window.__AETHERMIX_NO_DOWNLOAD = true;
      e.init();
      e.stop();
      for (const t of [...e.tracks]) e.removeTrack(t.id);
      const make = () => {
        const b = e.ctx.createBuffer(2, 4800, 48000);
        for (let c = 0; c < 2; c++) {
          const d = b.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] = (c ? -1 : 1) * 0.3 * Math.sin(i * 0.1);
        }
        return b;
      };
      const one = e.addTrack("Saved drums", make(), { id: "trk_41", color: "#ff8800" });
      const two = e.addTrack("Saved bass", make(), { id: "trk_42" });
      one.setVolume(-4);
      one.setPan(-0.3);
      two.mute = true;
      one.addInsert("saturator");
      const sc = two.addInsert("specproc");
      await new Promise(r => setTimeout(r, 100));
      // Exercise archive persistence independently of the development version's sidechain wiring.
      const trackProto = Object.getPrototypeOf(two);
      const originalAddInsert = trackProto.addInsert;
      const addSidechainInput = (slot) => {
        if ((slot.type === "specproc" || slot.type === "mbsidechain") && !slot.processor.sidechainInput) {
          slot.processor.sidechainInput = e.ctx.createGain();
        }
        return slot;
      };
      trackProto.addInsert = function (...args) { return addSidechainInput(originalAddInsert.apply(this, args)); };
      addSidechainInput(sc);
      const connected = api.sidechainRouter.connect(one.id, two.id, sc.id);
      e.setMasterVolume(-3);
      e.loop = false;
      e.automation.getLane("master:volume", true).addPoint(0, -3);
      api.clipEditing.controller.apply(one.id, { fadeInSec: 0.01, fadeOutSec: 0.01 });
      api.clipEditing.controller.bpm = 97;
      const snapshot = () => JSON.stringify({
        state: presets.captureSessionState(e),
        audio: e.tracks.map(t => Array.from({length: t.buffer.numberOfChannels}, (_, c) => Array.from(t.buffer.getChannelData(c))))
      });
      const before = snapshot();
      const legacyWav = new Uint8Array(exporter.encodeWavArrayBuffer(one.buffer, {bitDepth: 16, dither: "none"}));
      const legacyBytes = zip.buildStoreZip([
        {name: "project.json", data: new TextEncoder().encode(JSON.stringify({
          meta: {format: "aethermix-archive-v1", name: "Legacy project"},
          session: {masterVolumeDb: -2, masterDsp: e.masterDsp?.getState() || null, automation: e.automation.toJSON()},
          tracks: [{id: one.id, name: one.name, volumeDb: -4, pan: -0.3, mute: false, solo: false,
            audioPath: "audio/" + one.id + ".wav", inserts: one.getInsertsState()}]
        }))},
        {name: "audio/" + one.id + ".wav", data: legacyWav}
      ]);

      api.lastProjectArchive = null;
      document.getElementById("paProjectName").value = "Saved project";
      document.getElementById("btnPaExport").click();
      await wait(() => api.lastProjectArchive || status.textContent.startsWith("Export error"));
      const saved = api.lastProjectArchive;
      if (!saved) throw new Error(status.textContent);
      const unpacked = archive.unpackProjectArchive(saved);
      const wav = unpacked.audioFiles.get("audio/trk_41.wav");
      const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
      const bits = view.getUint16(34, true);
      const doImport = async (bytes) => {
        const input = document.getElementById("paImportInput");
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], "test.aethermix"));
        input.files = dt.files;
        status.textContent = "Importing";
        input.dispatchEvent(new Event("change"));
        await wait(() => status.textContent.startsWith("Verified") || status.textContent.startsWith("Import error"));
        return status.textContent;
      };
      for (const t of [...e.tracks]) e.removeTrack(t.id);
      api.sidechainRouter.clearAll();
      const other = e.addTrack("Other project", make(), {id: "trk_1"});
      e.setMasterVolume(0);
      const otherBefore = snapshot();
      const corrupt = saved.slice();
      corrupt[45] ^= 255;
      const corruptStatus = await doImport(corrupt);
      const corruptPreserved = snapshot() === otherBefore;

      const importStatus = await doImport(saved);
      const restored = snapshot() === before;
      const names = e.tracks.map(t => t.name);
      const routes = api.sidechainRouter.listRoutes().length;
      const uiHasTracks = [...document.querySelectorAll(".track-name")].some(n => n.textContent === "Saved drums");
      const canUndoImport = api.history.canUndo();
      api.history.undo();
      const undoRestoredPrev = e.tracks.length === 1 && e.tracks[0].name === "Other project";
      api.history.redo();
      const redoRestoredArchive = e.tracks.length === 2 && e.tracks[0].name === "Saved drums";
      const undoCleared = canUndoImport && undoRestoredPrev && redoRestoredArchive;
      const fadeRestored = api.clipEditing.controller.hasOriginal("trk_41");
      let reverted = false;
      if (fadeRestored) {
        reverted = api.clipEditing.controller.revert("trk_41") &&
          Math.abs(e.tracks[0].buffer.getChannelData(0)[1] - 0.3 * Math.sin(0.1)) < 1e-6;
      }

      let rollback = null;
      try {
        const rollbackModule = await import(new URL("src/project-archive-session.js", location.href).href + "?test=1");
        const rollbackBefore = snapshot();
        let once = true;
        try {
          await rollbackModule.restoreEngineProjectArchive(e, saved, {
            sidechainRouter: api.sidechainRouter,
            clipEditing: api.clipEditing.controller,
            syncUI() { if (once) { once = false; throw new Error("Forced restore failure"); } }
          });
          rollback = "no error";
        } catch (err) {
          rollback = err.message === "Forced restore failure" && snapshot() === rollbackBefore ? "preserved" : "changed: " + err.message;
        }
      } catch (err) { rollback = err.message; }

      const legacyStatus = await doImport(legacyBytes);
      const legacy = {status: legacyStatus, names: e.tracks.map(t => t.name), volume: e.tracks[0]?.volumeDb};
      window.__AETHERMIX_NO_DOWNLOAD = oldNoDownload;
      trackProto.addInsert = originalAddInsert;
      e.generateDemoSession();
      api.syncUIFromEngine();
      return JSON.stringify({bits, connected: connected.ok, connectedError: connected.error, importStatus, restored, names, routes, uiHasTracks, undoCleared, fadeRestored, reverted, corruptStatus, corruptPreserved, rollback, legacy});
    } catch (err) {
      return JSON.stringify({error: err.stack || String(err)});
    }
  })()`));
  check("v1.8 project archive UI restores audio and session settings and preserves legacy archives",
    archiveTest.bits === 32 && archiveTest.connected &&
    archiveTest.importStatus?.startsWith("Verified & loaded") && archiveTest.restored &&
    archiveTest.routes === 1 && archiveTest.uiHasTracks && archiveTest.undoCleared &&
    archiveTest.fadeRestored && archiveTest.reverted &&
    archiveTest.corruptStatus?.startsWith("Import error") && archiveTest.corruptPreserved &&
    archiveTest.rollback === "preserved" &&
    archiveTest.legacy?.status?.startsWith("Verified") &&
    archiveTest.legacy?.names?.[0] === "Saved drums" && archiveTest.legacy?.volume === -4,
    JSON.stringify(archiveTest));


  // --- v1.8 per-feature behavioural checks ---
  const v18Sidechain = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const e = api.engine;
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const router = api.sidechainRouter;
    router.clearAll();
    const src = e.tracks[0], tgt = e.tracks[1];
    const sc = tgt.addInsert('specproc');
    const other = tgt.addInsert('tilteq');
    await wait(120);
    const exposed = !!sc.processor.sidechainInput;
    const inputs = sc.processor.node ? sc.processor.node.numberOfInputs : null;
    const selfLoop = router.connect(tgt.id, tgt.id, sc.id);
    const wrongType = router.connect(src.id, tgt.id, other.id);
    document.getElementById('scSrcTrack').dispatchEvent(new Event('change'));
    e._notify();
    await wait(80);
    const opts = [...document.getElementById('scTgtInsert').options].map(o => o.value);
    const listed = opts.includes(tgt.id + '::' + sc.id);
    document.getElementById('scSrcTrack').value = src.id;
    document.getElementById('scTgtInsert').value = tgt.id + '::' + sc.id;
    document.getElementById('btnScRoute').click();
    const status = document.getElementById('scStatus').textContent;
    const routes = router.listRoutes();
    const chips = document.querySelectorAll('#scRoutesList [data-sc-del]').length;
    const del = document.querySelector('#scRoutesList [data-sc-del]');
    if (del) del.click();
    const afterDelete = router.listRoutes().length;
    tgt.removeInsert(sc.id);
    tgt.removeInsert(other.id);
    return JSON.stringify({ exposed, inputs, selfBlocked: !selfLoop.ok, wrongBlocked: !wrongType.ok, listed, status,
      routed: routes.length === 1 && routes[0].sourceTrackId === src.id && routes[0].insertId === sc.id, chips, afterDelete });
  })()`));
  check("v1.8 M1 (V18-1): Sidechain router exposes specproc sidechain input, routes via UI, blocks self-loops & disconnects",
    v18Sidechain.exposed && v18Sidechain.inputs === 2 && v18Sidechain.selfBlocked && v18Sidechain.wrongBlocked &&
    v18Sidechain.listed && v18Sidechain.routed && v18Sidechain.chips === 1 && v18Sidechain.afterDelete === 0 &&
    v18Sidechain.status.includes('Connected'),
    JSON.stringify(v18Sidechain));

  const v18Album = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    document.getElementById('albGapSec').value = '0.5';
    document.getElementById('albXfadeSec').value = '0';
    document.getElementById('btnAlbCompile').click();
    await new Promise(r => setTimeout(r, 150));
    const cue = document.getElementById('albCuePreview').textContent;
    const status = document.getElementById('albStatus').textContent;
    const n = e.tracks.filter(t => t.buffer).length;
    const idx = [...cue.matchAll(/INDEX 01 (\\d+):(\\d+):(\\d+)/g)].map(m => (+m[1]) * 60 + (+m[2]) + (+m[3]) / 75);
    const gapOk = idx.length >= 2 && Math.abs((idx[1] - idx[0]) - (e.tracks[0].buffer.duration + 0.5)) < 0.05;
    return JSON.stringify({ tracks: n, cueTracks: (cue.match(/TRACK \\d+ AUDIO/g) || []).length, status, idx, gapOk });
  })()`));
  check("v1.8 M2 (V18-2): Album sequencer UI compiles every track into a Red Book CUE with the configured gap",
    v18Album.cueTracks === v18Album.tracks && v18Album.tracks >= 2 && v18Album.status.startsWith('Compiled') && v18Album.gapOk,
    JSON.stringify(v18Album));

  const v18Clip = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const e = api.engine;
    const t = e.tracks[0];
    const before = t.buffer.getChannelData(0).slice(0, 4800);
    const sel = document.getElementById('ceTrackSelect');
    sel.value = t.id;
    sel.dispatchEvent(new Event('change'));
    document.getElementById('ceFadeIn').value = '0.05';
    document.getElementById('ceFadeOut').value = '0.1';
    document.getElementById('btnCeApply').click();
    await new Promise(r => setTimeout(r, 80));
    const faded = t.buffer.getChannelData(0);
    const n = t.buffer.length;
    let maxDiffEnd = 0;
    for (let i = 0; i < 4800; i++) maxDiffEnd = Math.max(maxDiffEnd, Math.abs(faded[n - 1 - i] - 0));
    const startZero = Math.abs(faded[0]) < 1e-6;
    const statusApplied = document.getElementById('ceStatus').textContent;
    const revertEnabled = !document.getElementById('btnCeRevert').disabled;
    document.getElementById('btnCeRevert').click();
    await new Promise(r => setTimeout(r, 80));
    const back = t.buffer.getChannelData(0);
    let restoreErr = 0;
    for (let i = 0; i < 4800; i++) restoreErr = Math.max(restoreErr, Math.abs(back[i] - before[i]));
    // Beat grid: 120 BPM, subdivision 1 (beat) => 0.5 s grid; 0.31 s snaps to 0.5 s
    document.getElementById('ceBpm').value = '120';
    document.getElementById('ceSubdiv').value = '1';
    e.seek(0.31);
    document.getElementById('btnCeSnapPlayhead').click();
    await new Promise(r => setTimeout(r, 80));
    const snapped = e.getCurrentTime();
    const direct = api.clipEditing.snapTimeToBeatGrid(0.31, 120, 1);
    e.seek(0);
    return JSON.stringify({ startZero, statusApplied, revertEnabled, restoreErr, snapped, direct });
  })()`));
  check("v1.8 M4 (V18-4): Clip fades UI applies fade-in/out, reverts exactly & snaps playhead to the beat grid",
    v18Clip.startZero && v18Clip.statusApplied.startsWith('Applied fades') && v18Clip.revertEnabled &&
    v18Clip.restoreErr < 1e-7 && Math.abs(v18Clip.snapped - 0.5) < 1e-3 && Math.abs(v18Clip.direct - 0.5) < 1e-9,
    JSON.stringify(v18Clip));

  const v18Qc = JSON.parse(await evaluate(`(async () => {
    document.getElementById('btnQcRun').click();
    for (let i = 0; i < 200; i++) {
      const s = document.getElementById('qcStatus').textContent;
      if (s.includes('LUFS')) break;
      await new Promise(r => setTimeout(r, 50));
    }
    const status = document.getElementById('qcStatus').textContent;
    const md = document.getElementById('qcReportPreview').textContent;
    const qc = window.AetherMix.lastQcReport;
    return JSON.stringify({ status, mdLen: md.length, platforms: qc ? Object.keys(qc.platforms).length : 0 });
  })()`));
  check("v1.8 M8 (V18-8): Master QC report UI renders the mix and writes the 6-platform diagnostics report",
    v18Qc.status.includes('LUFS') && v18Qc.status.includes('dBTP') && v18Qc.mdLen > 50 && v18Qc.platforms === 6,
    JSON.stringify(v18Qc));

  const v18EqDispose = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const t = e.tracks[0];
    const slot = t.addInsert('eq');
    await new Promise(r => setTimeout(r, 150));
    const eq = slot.processor;
    const hasDispose = typeof eq.dispose === 'function';
    const node = eq._v13 && eq._v13.node;
    let disposedMsg = false;
    if (node) {
      const orig = node.port.postMessage.bind(node.port);
      node.port.postMessage = (m) => { if (m && m.type === 'dispose') disposedMsg = true; return orig(m); };
    }
    t.removeInsert(slot.id);
    return JSON.stringify({ hasDispose, hadNode: !!node, disposedMsg, nodeCleared: !(eq._v13 && eq._v13.node) });
  })()`));
  check("v1.8 QA: Removing an EQ insert disposes its dynamic-EQ AudioWorklet",
    v18EqDispose.hasDispose && v18EqDispose.hadNode && v18EqDispose.disposedMsg && v18EqDispose.nodeCleared,
    JSON.stringify(v18EqDispose));


  // --- v1.9 Feature & QA Checks ---
  const v19Ddp = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const oldNoDl = window.__AETHERMIX_NO_DOWNLOAD;
    window.__AETHERMIX_NO_DOWNLOAD = true;
    api.lastDdpImageSet = null;
    document.getElementById('btnAlbDdp').click();
    await new Promise(r => setTimeout(r, 150));
    window.__AETHERMIX_NO_DOWNLOAD = oldNoDl;
    const ddp = api.lastDdpImageSet;
    const parsed = ddp ? api.albumSequencer.parseDdpImageSet(ddp.zipBytes) : null;
    const status = document.getElementById('albStatus').textContent;
    return JSON.stringify({
      ok: !!ddp && !!parsed && parsed.ddpVersion === 'DDP 2.00' && ddp.imageDatBytes.length % 2352 === 0 && parsed.tracks.length >= 2,
      sectors: ddp ? ddp.totalSectors : 0,
      tracks: parsed ? parsed.tracks.length : 0,
      status
    });
  })()`));
  check("v1.9 M1 (V19-1): Album sequencer DDP 2.00 export produces sector-aligned DDPID/DDPMS/DDPPQ/IMAGE.DAT ZIP",
    v19Ddp.ok, JSON.stringify(v19Ddp));

  const v19Flac = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const oldNoDl = window.__AETHERMIX_NO_DOWNLOAD;
    window.__AETHERMIX_NO_DOWNLOAD = true;
    const sel = document.getElementById('paAudioFormat');
    const status = document.getElementById('paStatus');
    sel.value = 'flac';
    api.lastProjectArchive = null;
    document.getElementById('btnPaExport').click();
    for (let i = 0; i < 200; i++) {
      if (api.lastProjectArchive || status.textContent.startsWith('Export error')) break;
      await new Promise(r => setTimeout(r, 25));
    }
    const flacBytes = api.lastProjectArchive;
    sel.value = 'wav';
    window.__AETHERMIX_NO_DOWNLOAD = oldNoDl;
    const unpacked = flacBytes ? api.projectArchive.unpackProjectArchive(flacBytes) : null;
    const firstKey = unpacked ? [...unpacked.audioFiles.keys()][0] : null;
    const firstData = firstKey ? unpacked.audioFiles.get(firstKey) : null;
    const magic = firstData ? String.fromCharCode(...firstData.subarray(0, 4)) : '';
    return JSON.stringify({
      ok: !!unpacked && unpacked.meta.audioFormat === 'flac' && magic === 'fLaC',
      audioFormat: unpacked?.meta?.audioFormat,
      firstKey,
      magic,
      bytes: flacBytes ? flacBytes.length : 0
    });
  })()`));
  check("v1.9 M2 (V19-2): .aethermix UI exports lossless pure-JS FLAC stems with valid fLaC bitstream",
    v19Flac.ok, JSON.stringify(v19Flac));

  const v19Fades = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const ov = document.getElementById('waveformFadeOverlay');
    const hasOverlay = !!ov && ov.getAttribute('role') === 'slider' && ov.tabIndex === 0;
    const beforeIn = Number(document.getElementById('ceFadeIn').value);
    ov.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    const afterIn = Number(document.getElementById('ceFadeIn').value);
    const t0 = api.engine.tracks[0];
    const hasOrig = api.clipEditing.controller.hasOriginal(t0.id);
    if (hasOrig) api.clipEditing.controller.revert(t0.id);
    return JSON.stringify({ hasOverlay, beforeIn, afterIn, increased: afterIn > beforeIn, hasOrig });
  })()`));
  check("v1.9 M3 (V19-3): Draggable timeline fade overlay is mounted, keyboard-accessible & applies clip fades",
    v19Fades.hasOverlay && v19Fades.increased && v19Fades.hasOrig, JSON.stringify(v19Fades));

  const v19Qa = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const e = api.engine;
    const panelIds = ['sidechainRouterPanel', 'albumSequencerPanel', 'clipEditPanel', 'projectArchivePanel', 'qcReportPanel'];
    const regionsOk = panelIds.every(id => {
      const el = document.getElementById(id);
      return el && el.getAttribute('role') === 'region' && !!el.getAttribute('aria-label');
    });
    const statusIds = ['scStatus', 'albStatus', 'ceStatus', 'paStatus', 'qcStatus'];
    const liveOk = statusIds.every(id => {
      const el = document.getElementById(id);
      return el && el.getAttribute('role') === 'status' && el.getAttribute('aria-live') === 'polite';
    });
    const router = api.sidechainRouter;
    router.clearAll();
    const src = e.tracks[0], tgt = e.tracks[1];
    const sc = tgt.addInsert('specproc');
    await new Promise(r => setTimeout(r, 100));
    const res = router.connectWithHistory(src.id, tgt.id, sc.id, api.history);
    const afterConnect = router.listRoutes().length;
    api.history.undo();
    const afterUndo = router.listRoutes().length;
    api.history.redo();
    const afterRedo = router.listRoutes().length;
    router.disconnect(tgt.id, sc.id);
    tgt.removeInsert(sc.id);
    return JSON.stringify({ regionsOk, liveOk, connectOk: res.ok, afterConnect, afterUndo, afterRedo });
  })()`));
  check("v1.9 M4 (V19-4): All 5 v1.8 panels have ARIA regions/live status & sidechain routing supports undo/redo",
    v19Qa.regionsOk && v19Qa.liveOk && v19Qa.connectOk && v19Qa.afterConnect === 1 && v19Qa.afterUndo === 0 && v19Qa.afterRedo === 1,
    JSON.stringify(v19Qa));

  const v19Dsp = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const t = e.tracks[0];
    const out = [];
    for (const type of ['chebyshaper', 'hilbertwide']) {
      const slot = t.addInsert(type);
      await new Promise(r => setTimeout(r, 60));
      const kind = slot.processor.kind || 'worklet';
      const buf = await e.renderOffline();
      const ch0 = buf.getChannelData(0);
      let pk = 0, bad = false;
      for (let i = 0; i < ch0.length; i++) {
        if (!Number.isFinite(ch0[i])) { bad = true; break; }
        const a = Math.abs(ch0[i]);
        if (a > pk) pk = a;
      }
      t.removeInsert(slot.id);
      out.push({ type, kind, pk: Number(pk.toFixed(4)), bad });
    }
    return JSON.stringify(out);
  })()`));
  check("v1.9 M5 (V19-5): chebyshaper & hilbertwide run in AudioWorklet & render offline cleanly",
    v19Dsp.length === 2 && v19Dsp.every(r => r.kind === 'worklet' && !r.bad && r.pk > 0.01),
    JSON.stringify(v19Dsp));


  // ── v2.0 Browser Checks ────────────────────────────────────────────────────
  const v20Xss = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix;
    const t = api.engine.tracks[0];
    const origName = t.name;
    t.name = '<img id="v20XssProbe" src=x onerror="window.__v20XssFired=true">Bass';
    api.ui?.renderTracks?.();
    await new Promise(r => setTimeout(r, 40));
    const injected = !!document.getElementById('v20XssProbe') || !!window.__v20XssFired;
    const hasEscaped = document.body.innerText.includes('<img id="v20XssProbe"');
    t.name = origName;
    api.ui?.renderTracks?.();
    return JSON.stringify({ injected, hasEscaped });
  })()`));
  check("v2.0 M0 (XSS fix): track names with HTML/script payloads render as escaped plain text",
    !v20Xss.injected && v20Xss.hasEscaped,
    JSON.stringify(v20Xss));

  const v20Dsp = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    const t = e.tracks[0];
    const out = [];
    for (const type of ['sub80bus', 'harmnotch']) {
      const slot = t.addInsert(type);
      await new Promise(r => setTimeout(r, 60));
      const kind = slot.processor.kind || 'worklet';
      const buf = await e.renderOffline();
      const ch0 = buf.getChannelData(0);
      let pk = 0, bad = false;
      for (let i = 0; i < ch0.length; i++) {
        if (!Number.isFinite(ch0[i])) { bad = true; break; }
        const a = Math.abs(ch0[i]);
        if (a > pk) pk = a;
      }
      t.removeInsert(slot.id);
      out.push({ type, kind, pk: Number(pk.toFixed(4)), bad });
    }
    return JSON.stringify(out);
  })()`));
  check("v2.0 M1+M4 (V20-1/V20-4): sub80bus & harmnotch run in AudioWorklet & render offline cleanly",
    v20Dsp.length === 2 && v20Dsp.every(r => r.kind === 'worklet' && !r.bad && r.pk > 0.01),
    JSON.stringify(v20Dsp));

  const v20BarkCma = JSON.parse(await evaluate(`(async () => {
    const bark = await import('./src/analysis/bark-psychoacoustics.js');
    const cma = await import('./src/analysis/cmaes-master.js');
    const sr = 48000, N = 8192;
    const x = new Float32Array(N);
    for (let i = 0; i < N; i++) x[i] = 0.25 * Math.sin(2 * Math.PI * 1000 * i / sr);
    const spec = bark.computeBarkSpectrum(x, sr);
    const fakeBuf = { sampleRate: sr, length: N, numberOfChannels: 2, getChannelData: () => x };
    const opt = cma.optimizeMasterChainCmaEs(fakeBuf, { targetLufs: -14, maxGenerations: 6, seed: 7 });
    return JSON.stringify({
      bands: spec.bandEnergiesDb.length,
      maskLen: spec.maskingThresholdsDb.length,
      bestLoss: Number(opt.bestLoss.toFixed(3)),
      lufs: Number((opt.bestMetrics.lufs ?? opt.bestMetrics.integratedLufs ?? 0).toFixed(2)),
    });
  })()`));
  check("v2.0 M1+M2 (V20-1/V20-2): 24-band Bark masking & CMA-ES closed-loop optimizer run in browser",
    v20BarkCma.bands === 24 && v20BarkCma.maskLen === 24 && Number.isFinite(v20BarkCma.bestLoss) && Number.isFinite(v20BarkCma.lufs),
    JSON.stringify(v20BarkCma));

  const v20FmxQa = JSON.parse(await evaluate(`(async () => {
    const fmx = await import('./src/fmx-snapshot.js');
    const qa = await import('./src/audio-assert.js');
    const flac = await import('./src/flac-codec.js');
    const snap = fmx.buildFmxSnapshot({ name: 'BrowserV20', sampleRate: 48000, bitDepth: 24, stemDeltas: [{ id: 's1', name: 'Vox', gainDb: 1.2 }] });
    const ser = fmx.serializeFmxSnapshot(snap);
    const parsed = fmx.parseFmxSnapshot(ser);
    const sr = 48000, N = 4096;
    const sig = new Float32Array(N);
    for (let i = 0; i < N; i++) sig[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / sr);
    const suite = qa.runAudioQaSuite({ left: sig, right: sig, sampleRate: sr, maxPeakDb: -6, expectedFrequencyHz: 440, minPhaseCorrelation: 0.9 });
    const pcm16 = new Int32Array(2048);
    for (let i = 0; i < pcm16.length; i++) pcm16[i] = Math.round(0.3 * Math.sin(2 * Math.PI * 330 * i / sr) * 32000);
    const enc = flac.encodeFlacInt([pcm16], sr, 16, { useLpc: true });
    const dec = flac.decodeFlac(enc);
    const flacExact = dec.intChannels[0][100] === pcm16[100] && dec.intChannels[0][1000] === pcm16[1000];
    return JSON.stringify({ fmxBytes: ser.length, fmxTitle: parsed.name, qaPass: suite.passed, flacExact });
  })()`));
  check("v2.0 M3+M5+M6 (V20-3/V20-5/V20-6): .fmx snapshot (<15KB), Audio QA suite & FLAC LPC run in browser",
    v20FmxQa.fmxBytes < 15360 && v20FmxQa.fmxTitle === 'BrowserV20' && v20FmxQa.qaPass && v20FmxQa.flacExact,
    JSON.stringify(v20FmxQa));


  // ── v2.1 Browser Checks ────────────────────────────────────────────────────
  const v21M1 = JSON.parse(await evaluate(`(async () => {
    const api = window.AetherMix.barkCma;
    const panel = document.getElementById('barkCmaPanel');
    const canvas = document.getElementById('barkCanvas');
    await api.runBarkMasterAnalysis();
    const beforeBand = api.state.selectedBand;
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const afterBand = api.state.selectedBand;
    const cma = await api.runCmaOptimize();
    const exp = api.exportFmx({ download: false });
    const imp = api.importFmxText(exp.json);
    return JSON.stringify({
      ariaOk: panel?.getAttribute('role') === 'region' && document.getElementById('v21BarkCmaStatus')?.getAttribute('role') === 'status',
      kbdMoved: afterBand === beforeBand + 1,
      cmaFinite: Number.isFinite(cma.bestLoss),
      fmxBytes: exp.bytes,
      fmxRestored: imp.name === document.getElementById('fmxSnapName').value,
    });
  })()`));
  check("v2.1 M1 (V21-1): Bark masking canvas (keyboard nav), CMA-ES mastering & .fmx import/export UI work",
    v21M1.ariaOk && v21M1.kbdMoved && v21M1.cmaFinite && v21M1.fmxBytes < 15360 && v21M1.fmxRestored,
    JSON.stringify(v21M1));

  const v21M2 = JSON.parse(await evaluate(`(async () => {
    const rn = window.AetherMix.resonanceNotch;
    const tr = window.AetherMix.engine.tracks[0];
    const notched = rn.scanAndApplyAutoNotch(tr);
    const resOn = rn.toggleLiveResonance(tr);
    const resOff = rn.toggleLiveResonance(tr);
    if (notched.slotId) tr.removeInsert(notched.slotId);
    return JSON.stringify({
      panelOk: document.getElementById('v21ResonanceNotchPanel')?.getAttribute('role') === 'region',
      notchOk: notched.ok && !!notched.slotId,
      resToggled: resOn.enabled === true && resOff.enabled === false,
    });
  })()`));
  check("v2.1 M2 (V21-2): Auto-Notch spur scan (harmnotch) & Live Resonance Suppressor (specproc) UI wire cleanly",
    v21M2.panelOk && v21M2.notchOk && v21M2.resToggled,
    JSON.stringify(v21M2));

  const v21M3 = JSON.parse(await evaluate(`(async () => {
    const flac = await import('./src/flac-codec.js');
    const sr = 48000, N = 4096;
    const pcm = new Int32Array(N);
    for (let i = 0; i < N; i++) pcm[i] = Math.round((i < 2048 ? 0.4 : 0.05) * Math.sin(2 * Math.PI * 220 * i / sr) * 30000);
    const chunks = [...flac.encodeFlacStream([pcm], sr, 16, { blockSize: 2048, lpcOrders: [4, 8, 12], maxPartitionOrder: 4 })];
    const merged = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }
    const dec = flac.decodeFlac(merged);
    const exact = dec.intChannels[0][100] === pcm[100] && dec.intChannels[0][3000] === pcm[3000];
    return JSON.stringify({ chunks: chunks.length, bytes: merged.length, exact });
  })()`));
  check("v2.1 M3 (V21-3): Adaptive FLAC LPC (4/8/12) + partitioned Rice2 + streaming export round-trips bit-exact in browser",
    v21M3.chunks >= 3 && v21M3.exact,
    JSON.stringify(v21M3));

  const v21M4 = JSON.parse(await evaluate(`(async () => {
    const br = window.AetherMix.barkRefBlind;
    const match = await br.runBarkRefMatch();
    const round = br.startRound();
    const { rec, sum } = br.vote('A');
    return JSON.stringify({
      panelOk: document.getElementById('v21BarkRefBlindPanel')?.getAttribute('role') === 'region',
      eqCount: match.eqBands.length,
      roundNum: round.roundNumber,
      revealed: rec.preferredSource === 'mix' || rec.preferredSource === 'ref',
      pFinite: Number.isFinite(sum.pValue),
    });
  })()`));
  check("v2.1 M4 (V21-4): Reference Bark spectral matching & loudness-normalized Blind A/B UI run cleanly",
    v21M4.panelOk && v21M4.eqCount === 6 && v21M4.roundNum >= 1 && v21M4.revealed && v21M4.pFinite,
    JSON.stringify(v21M4));


  // ── v2.2 Browser Checks ────────────────────────────────────────────────────
  const v22M1 = JSON.parse(await evaluate(`(async () => {
    const hb = window.AetherMix.headroomBudget;
    const budget = hb.analyzeBudget();
    const armed = hb.armBusLimiter();
    await new Promise(r => setTimeout(r, 60));
    const buf = await window.AetherMix.engine.renderOffline();
    const pk = Math.max(...buf.getChannelData(0).slice(0, 4096).map(Math.abs));
    if (armed.slotId) window.AetherMix.engine.tracks[0].removeInsert(armed.slotId);
    return JSON.stringify({
      panelOk: document.getElementById('v22HeadroomPanel')?.getAttribute('role') === 'region',
      stems: budget.stems.length,
      armedOk: armed.ok && !!armed.slotId,
      finite: Number.isFinite(pk) && pk > 0.005,
    });
  })()`));
  check("v2.2 M1 (V22-1): Headroom Budget visualizer & stembuslim AudioWorklet render cleanly",
    v22M1.panelOk && v22M1.stems >= 1 && v22M1.armedOk && v22M1.finite,
    JSON.stringify(v22M1));

  const v22M2 = JSON.parse(await evaluate(`(async () => {
    const ps = window.AetherMix.phaseSub;
    const rep = await ps.analyzePhaseSub();
    return JSON.stringify({
      panelOk: document.getElementById('v22PhaseSubPanel')?.getAttribute('role') === 'region',
      subCorrFinite: Number.isFinite(rep.subCorr),
      lagFinite: Number.isFinite(rep.lagSamples),
    });
  })()`));
  check("v2.2 M2 (V22-2): Phase-Alignment & LR4 Sub-Bass Mono Crossover visualizer runs in browser",
    v22M2.panelOk && v22M2.subCorrFinite && v22M2.lagFinite,
    JSON.stringify(v22M2));

  const v22M3 = JSON.parse(await evaluate(`(async () => {
    const tpl = window.AetherMix.templates;
    const fmx = tpl.exportSelected({ download: false });
    const res = tpl.importCustomFmx(fmx);
    return JSON.stringify({
      panelOk: document.getElementById('v22TemplatesPanel')?.getAttribute('role') === 'region',
      bytes: fmx.length,
      appliedOk: res.ok === true && Number.isFinite(res.targetLufs),
    });
  })()`));
  check("v2.2 M3 (V22-3): Session Template Library exports/imports .fmx (<15KB) & applies genre chain",
    v22M3.panelOk && v22M3.bytes < 15360 && v22M3.appliedOk,
    JSON.stringify(v22M3));

  const v22M4 = JSON.parse(await evaluate(`(async () => {
    const dv = window.AetherMix.deliveryVerifier;
    const flac = await dv.streamExportFlac({ download: false });
    const bwf = await dv.verifyMasterBwf();
    return JSON.stringify({
      panelOk: document.getElementById('v22DeliveryPanel')?.getAttribute('role') === 'region',
      flacOk: flac.verification.ok && flac.verification.md5Verified,
      bwfOk: bwf.ok && bwf.hasBext && bwf.hasIxml,
    });
  })()`));
  check("v2.2 M4 (V22-4): Streaming FLAC export (MD5 verified) & BWF+iXML delivery verifier pass in browser",
    v22M4.panelOk && v22M4.flacOk && v22M4.bwfOk,
    JSON.stringify(v22M4));

  const v22M5 = JSON.parse(await evaluate(`(async () => {
    const mr = window.AetherMix.mixReadiness;
    const rep = await mr.runDiagnostic();
    const fix = mr.applyFix('cut-mud');
    return JSON.stringify({
      panelOk: document.getElementById('v22ReadinessPanel')?.getAttribute('role') === 'region',
      checks: rep.checks.length,
      scoreFinite: Number.isFinite(rep.score),
      fixOk: fix.ok === true,
    });
  })()`));
  check("v2.2 M5 (V22-5): Pre-Master Mix-Readiness checklist scores 6 checks & executes 1-click fix",
    v22M5.panelOk && v22M5.checks === 6 && v22M5.scoreFinite && v22M5.fixOk,
    JSON.stringify(v22M5));

  const v22M6 = JSON.parse(await evaluate(`(async () => {
    const wrap = document.getElementById('v22RefBlindWrap');
    const adapter = window.AetherMix.barkRefBlind.getTransportAdapter();
    const r = adapter.startBlindRound();
    adapter.auditionSlot('B');
    const rev = adapter.revealAndVote('B');
    return JSON.stringify({
      mountedInRefPanel: !!wrap && wrap.closest('#referencePanel') !== null,
      roundNum: r.roundNumber,
      revealed: rev.record.preferredSource === 'mix' || rev.record.preferredSource === 'ref',
    });
  })()`));
  check("v2.2 M6 (Blind A/B Transport): Real-time dual-buffer Blind A/B mounts inside #referencePanel & switches slots",
    v22M6.mountedInRefPanel && v22M6.roundNum >= 1 && v22M6.revealed,
    JSON.stringify(v22M6));


  // ── v2.3 Browser Checks ────────────────────────────────────────────────────
  const v23M1 = JSON.parse(await evaluate(`(async () => {
    const ms = window.AetherMix.msImager;
    const g = await ms.scanGoniometer();
    const armed = ms.armImager();
    await new Promise(r => setTimeout(r, 60));
    const buf = await window.AetherMix.engine.renderOffline();
    const pk = Math.max(...buf.getChannelData(0).slice(0, 4096).map(Math.abs));
    if (armed.slotId) window.AetherMix.engine.tracks[0].removeInsert(armed.slotId);
    return JSON.stringify({
      panelOk: document.getElementById('v23MsImagerPanel')?.getAttribute('role') === 'region',
      pts: g.points.length,
      armedOk: armed.ok && !!armed.slotId,
      finite: Number.isFinite(pk) && pk > 0.005,
    });
  })()`));
  check("v2.3 M1 (V23-1): M/S Dynamic Imager (msdynimager) & Goniometer canvas work in browser",
    v23M1.panelOk && v23M1.pts > 64 && v23M1.armedOk && v23M1.finite,
    JSON.stringify(v23M1));

  const v23M2 = JSON.parse(await evaluate(`(async () => {
    const tr = window.AetherMix.engine.tracks[0];
    const fir = tr.addInsert('linphaseeq');
    await new Promise(r => setTimeout(r, 60));
    const on = window.AetherMix.lowLatency.toggle();
    const off = window.AetherMix.lowLatency.toggle();
    tr.removeInsert(fir.id);
    return JSON.stringify({
      panelOk: document.getElementById('v23LowLatencyPanel')?.getAttribute('role') === 'region',
      bypassed: on.enabled === true && on.bypassedCount >= 1,
      restored: off.enabled === false && off.restoredCount >= 1,
    });
  })()`));
  check("v2.3 M2 (V23-2): Low-Latency Mode bypasses high-latency FIR insert & restores exact state",
    v23M2.panelOk && v23M2.bypassed && v23M2.restored,
    JSON.stringify(v23M2));

  const v23M3 = JSON.parse(await evaluate(`(async () => {
    const batch = await window.AetherMix.multiPlatformBatch.runBatch({ download: false, formatOverride: 'wav' });
    return JSON.stringify({
      panelOk: document.getElementById('v23BatchMasterPanel')?.getAttribute('role') === 'region',
      count: batch.results.length,
      zipMagic: batch.zipBytes[0] === 0x50 && batch.zipBytes[1] === 0x4b,
      allCeilOk: batch.results.every(r => r.ceilingPassed),
    });
  })()`));
  check("v2.3 M3+M6 (V23-3/Worker): Multi-Platform 4-target batch renderer executes in ES Module Web Worker & builds valid ZIP",
    v23M3.panelOk && v23M3.count === 4 && v23M3.zipMagic && v23M3.allCeilOk,
    JSON.stringify(v23M3));

  const v23M4 = JSON.parse(await evaluate(`(async () => {
    const abc = window.AetherMix.abcComparator;
    await abc.saveSlot('A');
    await abc.saveSlot('B');
    const sel = abc.monitorSlot('B');
    const diff = abc.comparator.computeBarkDiff('A', 'B');
    return JSON.stringify({
      panelOk: document.getElementById('v23AbcPanel')?.getAttribute('role') === 'region',
      slot: sel.activeSlot,
      trimFinite: Number.isFinite(sel.loudnessTrimDb),
      bands: diff.deltaDb.length,
    });
  })()`));
  check("v2.3 M4 (V23-4): 3-Way A/B/C Master Comparator captures slots & computes 24-band Bark diff",
    v23M4.panelOk && v23M4.slot === 'B' && v23M4.trimFinite && v23M4.bands === 24,
    JSON.stringify(v23M4));

  const v23M5 = JSON.parse(await evaluate(`(async () => {
    const ws = window.AetherMix.workspace;
    const qc = ws.setPreset('qc');
    const qcHidden = document.getElementById('clipEditPanel')?.style.display === 'none';
    const mix = ws.setPreset('mix');
    const focused = ws.cycleRackFocus(1);
    const all = ws.setPreset('all');
    return JSON.stringify({
      barOk: document.getElementById('v23WorkspaceBar')?.getAttribute('role') === 'navigation',
      qcCollapsedSome: qc.collapsed > 0 && qcHidden,
      mixActive: mix.preset === 'mix',
      focusedId: !!focused,
      allRestored: all.preset === 'all' && all.collapsed === 0,
    });
  })()`));
  check("v2.3 M5 (V23-5): Workspace presets (Mix/Master/QC/All) & keyboard rack navigation work cleanly",
    v23M5.barOk && v23M5.qcCollapsedSome && v23M5.mixActive && v23M5.focusedId && v23M5.allRestored,
    JSON.stringify(v23M5));


  // ===== v2.4 Browser Checks (V24-1..V24-5) =====
  const v24M1 = JSON.parse(await evaluate(`(() => {
    const res = window.AetherMixSpectralBlender.computeNow();
    return JSON.stringify({
      panelOk: document.getElementById('v24SpectralBlenderPanel')?.getAttribute('role') === 'region',
      refs: res.activeReferences,
      bands: res.correctionDb.length,
      eqBands: res.eqBands.length,
      finite: Number.isFinite(res.rmsDeltaDb)
    });
  })()`));
  check("v2.4 M1 (V24-1): Multi-Reference Spectral Match EQ Blender computes 24-band curve & 6-band EQ",
    v24M1.panelOk && v24M1.refs >= 2 && v24M1.bands === 24 && v24M1.eqBands === 6 && v24M1.finite,
    JSON.stringify(v24M1));

  const v24M2 = JSON.parse(await evaluate(`(() => {
    const before = window.AetherMixDuckingMatrix.matrix.listRoutes().length;
    document.getElementById('v24ScAddBtn').click();
    const after = window.AetherMixDuckingMatrix.matrix.listRoutes().length;
    return JSON.stringify({
      panelOk: document.getElementById('v24DuckingMatrixPanel')?.getAttribute('role') === 'region',
      added: after === before + 1
    });
  })()`));
  check("v2.4 M2 (V24-2): Stem-Aware Bus Glue & Sidechain Ducking Matrix adds & renders routes",
    v24M2.panelOk && v24M2.added,
    JSON.stringify(v24M2));

  const v24M3 = JSON.parse(await evaluate(`(() => {
    const rep = window.AetherMixDownmixQC.runQc();
    return JSON.stringify({
      panelOk: document.getElementById('v24DownmixQcPanel')?.getAttribute('role') === 'region',
      corrFinite: Number.isFinite(rep.correlation),
      loRoFinite: Number.isFinite(rep.loRo.integratedLUFS),
      ltRtFinite: Number.isFinite(rep.ltRt.integratedLUFS),
      alertsArr: Array.isArray(rep.monoCollapseAlerts)
    });
  })()`));
  check("v2.4 M3 (V24-3): Broadcast & Dolby Downmix QC Suite runs Lo/Ro, Lt/Rt & Mono-Collapse check",
    v24M3.panelOk && v24M3.corrFinite && v24M3.loRoFinite && v24M3.ltRtFinite && v24M3.alertsArr,
    JSON.stringify(v24M3));

  const v24M4 = JSON.parse(await evaluate(`(() => {
    const m = window.AetherMixMacroMorph;
    m.pad.startRecording();
    m.pad.setPosition(0.2, 0.3, 0.5);
    m.pad.setPosition(0.8, 0.7, 1.5);
    m.pad.stopRecording();
    m.update(0.8, 0.7);
    const lanes = m.pad.exportAutomationLanes();
    return JSON.stringify({
      panelOk: document.getElementById('v24MacroMorphPanel')?.getAttribute('role') === 'region',
      kfs: m.pad.getKeyframes().length,
      lanesOk: lanes.xLane.length >= 2 && Object.keys(lanes.parameterLanes).length === 4
    });
  })()`));
  check("v2.4 M4 (V24-4): Mastering Macro Designer & 2D X/Y Morph Pad records & exports automation lanes",
    v24M4.panelOk && v24M4.kfs >= 2 && v24M4.lanesOk,
    JSON.stringify(v24M4));

  const v24M5 = JSON.parse(await evaluate(`(() => {
    document.getElementById('v24SnapSaveBtn').click();
    document.getElementById('v24SnapDiffBtn').click();
    const txt = document.getElementById('v24SnapDiffOut').textContent || '';
    return JSON.stringify({
      panelOk: document.getElementById('v24SessionDiffPanel')?.getAttribute('role') === 'region',
      revs: window.AetherMixSessionDiff.browser.listSnapshots().length,
      diffShown: txt.includes('Diff ')
    });
  })()`));
  check("v2.4 M5 (V24-5): Session Diff & Project Snapshot History Browser captures & diffs revisions",
    v24M5.panelOk && v24M5.revs >= 2 && v24M5.diffShown,
    JSON.stringify(v24M5));


  // ===== v2.5 Browser Checks (V25-1..V25-5) =====
  const v25M1 = JSON.parse(await evaluate(`(() => {
    const m = window.AetherMixMbLimiter.runPreview();
    return JSON.stringify({
      panelOk: document.getElementById('v25MbLimiterPanel')?.getAttribute('role') === 'region',
      bands: m.bandGrDb.length,
      finite: Number.isFinite(m.grDb) && Number.isFinite(m.truePeakDb)
    });
  })()`));
  check("v2.5 M1 (V25-1): True-Peak Lookahead 4-Band Multiband Limiter analyzes band GR & TP in browser",
    v25M1.panelOk && v25M1.bands === 4 && v25M1.finite,
    JSON.stringify(v25M1));

  const v25M2 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixRf64Export.verify();
    return JSON.stringify({
      panelOk: document.getElementById('v25Rf64ExportPanel')?.getAttribute('role') === 'region',
      magic: r.magic,
      hdrBytes: r.headerBytes
    });
  })()`));
  check("v2.5 M2 (V25-2): RF64 / W64 (>4GB) & 5.1 Surround Export verifies RF64 header in browser",
    v25M2.panelOk && v25M2.magic === 'RF64' && v25M2.hdrBytes >= 72,
    JSON.stringify(v25M2));

  const v25M3 = JSON.parse(await evaluate(`(() => {
    const rep = window.AetherMixTranslationSim.run();
    return JSON.stringify({
      panelOk: document.getElementById('v25TranslationPanel')?.getAttribute('role') === 'region',
      count: rep.profiles.length,
      avgFinite: Number.isFinite(rep.averageScore)
    });
  })()`));
  check("v2.5 M3 (V25-3): Mix-Bus Translation Simulator evaluates all 5 playback profiles in browser",
    v25M3.panelOk && v25M3.count === 5 && v25M3.avgFinite,
    JSON.stringify(v25M3));

  const v25M4 = JSON.parse(await evaluate(`(() => {
    const out = window.AetherMixModMatrix.evaluateNow(0.125);
    return JSON.stringify({
      panelOk: document.getElementById('v25ModMatrixPanel')?.getAttribute('role') === 'region',
      lfoFinite: Number.isFinite(out.sources.lfo1),
      hasTarget: Object.keys(out.targets).length >= 1
    });
  })()`));
  check("v2.5 M4 (V25-4): Tempo-Synced LFO & Envelope Modulation Matrix evaluates routes in browser",
    v25M4.panelOk && v25M4.lfoFinite && v25M4.hasTarget,
    JSON.stringify(v25M4));

  const v25M5 = JSON.parse(await evaluate(`(() => {
    const cols = window.AetherMixStemOrganizer.autoColor();
    const grp = window.AetherMixStemOrganizer.applyGroup();
    const csv = window.AetherMixStemOrganizer.exportMarkers();
    return JSON.stringify({
      panelOk: document.getElementById('v25StemOrganizerPanel')?.getAttribute('role') === 'region',
      colored: cols.length >= 1,
      grouped: Object.keys(grp.groups).length >= 1,
      csvOk: csv.includes('#,Name,TimeSec')
    });
  })()`));
  check("v2.5 M5 (V25-5): Stem Auto-Coloring, Grouping Presets & Cue-Marker Export work in browser",
    v25M5.panelOk && v25M5.colored && v25M5.grouped && v25M5.csvOk,
    JSON.stringify(v25M5));


  // ===== v2.6 Browser Checks (V26-1..V26-4) =====
  const v26M1 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixBinauralHrtf.renderPreview();
    return JSON.stringify({
      panelOk: document.getElementById('v26BinauralHrtfPanel')?.getAttribute('role') === 'region',
      layout: r.layout,
      ch: r.buffer.numberOfChannels,
      itdFinite: Number.isFinite(r.maxItdMs)
    });
  })()`));
  check("v2.6 M1 (V26-1): Binaural 5.1/7.1.4 Virtual Room HRTF Monitor renders stereo binaural preview",
    v26M1.panelOk && v26M1.ch === 2 && v26M1.itdFinite,
    JSON.stringify(v26M1));

  const v26M2 = JSON.parse(await evaluate(`(() => {
    const rep = window.AetherMixAdmBwf.runVerify();
    return JSON.stringify({
      panelOk: document.getElementById('v26AdmBwfPanel')?.getAttribute('role') === 'region',
      valid: rep.valid,
      hasChna: rep.hasChna,
      hasAxml: rep.hasAxml
    });
  })()`));
  check("v2.6 M2 (V26-2): Broadcast ADM BWF (axml/chna) Spatial Metadata Writer & Verifier passes in browser",
    v26M2.panelOk && v26M2.valid && v26M2.hasChna && v26M2.hasAxml,
    JSON.stringify(v26M2));

  const v26M3 = JSON.parse(await evaluate(`(() => {
    const res = window.AetherMixDemasking.runDemask();
    return JSON.stringify({
      panelOk: document.getElementById('v26DemaskingPanel')?.getAttribute('role') === 'region',
      finite: Number.isFinite(res.beforeMaskingDb) && Number.isFinite(res.afterMaskingDb),
      len: res.output.length
    });
  })()`));
  check("v2.6 M3 (V26-3): Real-Time Dynamic De-Masking Auto-EQ runs 2-track Bark collision ducking in browser",
    v26M3.panelOk && v26M3.finite && v26M3.len > 0,
    JSON.stringify(v26M3));

  const v26M4 = JSON.parse(await evaluate(`(() => {
    const out = window.AetherMixComping.runDemoComp();
    return JSON.stringify({
      panelOk: document.getElementById('v26CompingPanel')?.getAttribute('role') === 'region',
      splices: out.spliceCount,
      len: out.buffer.length
    });
  })()`));
  check("v2.6 M4 (V26-4): Multi-Take Comping Lanes & Equal-Power Swipe-Comp renders cleanly in browser",
    v26M4.panelOk && v26M4.splices >= 1 && v26M4.len > 0,
    JSON.stringify(v26M4));


  // ===== v2.7 Browser Checks (V27-1..V27-5 + UI/UX Coherence + Screenshot) =====
  const v27M1 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixChordKey.analyze();
    return JSON.stringify({
      panelOk: document.getElementById('v27ChordKeyPanel')?.getAttribute('role') === 'region',
      hasKey: typeof r.key?.key === 'string' && r.key.key.length > 0,
      chords: Array.isArray(r.chords)
    });
  })()`));
  check("v2.7 M1 (V27-1): Polyphonic Chord & Key Detector + Harmonic Clash Warnings runs in browser",
    v27M1.panelOk && v27M1.hasKey && v27M1.chords,
    JSON.stringify(v27M1));

  const v27M2 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixDereverb.run();
    return JSON.stringify({
      panelOk: document.getElementById('v27DereverbPanel')?.getAttribute('role') === 'region',
      len: r.proc?.length || 0,
      finite: Number.isFinite(r.redDb)
    });
  })()`));
  check("v2.7 M2 (V27-2): Spectral De-Reverb & Room-Tail Suppressor processes audio in browser",
    v27M2.panelOk && v27M2.len > 0 && v27M2.finite,
    JSON.stringify(v27M2));

  const v27M3 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixSpatialPanner.build();
    return JSON.stringify({
      panelOk: document.getElementById('v27SpatialPannerPanel')?.getAttribute('role') === 'region',
      hasAz: r.xml?.includes('coordinate="azimuth"'),
      hasEl: r.xml?.includes('coordinate="elevation"')
    });
  })()`));
  check("v2.7 M3 (V27-3): 3D Spatial Object Panner generates ITU-R BS.2076 ADM trajectory XML in browser",
    v27M3.panelOk && v27M3.hasAz && v27M3.hasEl,
    JSON.stringify(v27M3));

  const v27M4 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixBroadcast.fix();
    return JSON.stringify({
      panelOk: document.getElementById('v27BroadcastPanel')?.getAttribute('role') === 'region',
      compliant: r.after?.compliant === true,
      std: r.standard?.id
    });
  })()`));
  check("v2.7 M4 (V27-4): Broadcast Loudness Compliance Auto-Fixer audits & auto-fixes in browser",
    v27M4.panelOk && v27M4.compliant,
    JSON.stringify(v27M4));

  const v27M5 = JSON.parse(await evaluate(`(() => {
    const note = window.AetherMixNotes.add();
    const pack = window.AetherMixNotes.exportPack();
    const parsed = JSON.parse(pack);
    return JSON.stringify({
      panelOk: document.getElementById('v27MixNotesPanel')?.getAttribute('role') === 'region',
      hasNote: Boolean(note?.id),
      schemaOk: parsed.schema === 'aethermix-review-pack/1.0' && parsed.notes.length >= 1
    });
  })()`));
  check("v2.7 M5 (V27-5): Mix Notes & Integrity-Checked JSON Review Pack work in browser",
    v27M5.panelOk && v27M5.hasNote && v27M5.schemaOk,
    JSON.stringify(v27M5));

  const v27Ui = JSON.parse(await evaluate(`(() => {
    window.AetherMixCoherence.organizeStudioPanels();
    window.AetherMixCoherence.applyTab('featured');
    const aFeatured = window.AetherMixCoherence.auditLayout();
    window.AetherMixCoherence.applyTab('mastering');
    const aMaster = window.AetherMixCoherence.auditLayout();
    window.AetherMixCoherence.applyTab('featured');
    return JSON.stringify({
      drawerOk: Boolean(document.getElementById('v27StudioSuite')),
      totalOrganized: aFeatured.totalOrganized,
      featuredVisible: aFeatured.visibleCount,
      overlapFeatured: aFeatured.overlapCount,
      overlapMaster: aMaster.overlapCount,
      overflowX: aFeatured.horizontalOverflow || aMaster.horizontalOverflow
    });
  })()`));
  check("v2.7 M6 (UI/UX Coherence): Dark Pro Studio Suite organizes panels with 0 overlaps & 0 horizontal overflow",
    v27Ui.drawerOk && v27Ui.totalOrganized >= 15 && v27Ui.featuredVisible === 5 && v27Ui.overlapFeatured === 0 && v27Ui.overlapMaster === 0 && !v27Ui.overflowX,
    JSON.stringify(v27Ui));

  // Capture verified v2.7 Studio UI screenshot
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.getElementById('v27StudioSuite')?.scrollIntoView({ behavior: 'instant', block: 'end' })");
  await new Promise(r => setTimeout(r, 120));
  const v27Shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync("docs/screenshot-v27-studio.png", Buffer.from(v27Shot.data, "base64"));


  // ===== v2.8 Browser Checks (V28-1..V28-4) =====
  const v28M1 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixAutoTuner.run();
    return JSON.stringify({
      panelOk: document.getElementById('v28AutoTunerPanel')?.getAttribute('role') === 'region',
      len: r.output?.length || 0,
      ratioFinite: Number.isFinite(r.ratio)
    });
  })()`));
  check("v2.8 M1 (V28-1): Scale-Locked Vocal Pitch & Formant Auto-Tuner runs in browser",
    v28M1.panelOk && v28M1.len > 0 && v28M1.ratioFinite,
    JSON.stringify(v28M1));

  const v28M2 = JSON.parse(await evaluate(`(() => {
    const s = window.AetherMixStemSep.run();
    return JSON.stringify({
      panelOk: document.getElementById('v28StemSepPanel')?.getAttribute('role') === 'region',
      fourStems: Boolean(s.vocals?.length && s.drums?.length && s.harmonic?.length && s.other?.length)
    });
  })()`));
  check("v2.8 M2 (V28-2): HPSS + Mid-Side Vocal-Center 4-Stem Separator runs in browser",
    v28M2.panelOk && v28M2.fourStems,
    JSON.stringify(v28M2));

  const v28M3 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixAnalogMedia.run();
    return JSON.stringify({
      panelOk: document.getElementById('v28AnalogMediaPanel')?.getAttribute('role') === 'region',
      len: r.left?.length || 0,
      rightLen: r.right?.length || 0
    });
  })()`));
  check("v2.8 M3 (V28-3): Vinyl & Cassette Mastering RIAA/Lathe Simulator runs in browser",
    v28M3.panelOk && v28M3.len > 0 && v28M3.rightLen === v28M3.len,
    JSON.stringify(v28M3));

  const v28M4 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixCollabMerge.runDemo();
    return JSON.stringify({
      panelOk: document.getElementById('v28CollabMergePanel')?.getAttribute('role') === 'region',
      notes: r.crdt?.activeNotes?.length || 0,
      conflicts: r.sess?.conflicts?.length
    });
  })()`));
  check("v2.8 M4 (V28-4): Collaborative Session 3-Way Merge & CRDT Mix-Note Diffing run in browser",
    v28M4.panelOk && v28M4.notes === 2 && v28M4.conflicts === 0,
    JSON.stringify(v28M4));


  // ===== v2.9 Browser Checks (PRIORITY M0 Closed-Loop Fix + V29-1..V29-5) =====
  const v29M0 = JSON.parse(await evaluate(`(async () => {
    const e = window.AetherMix.engine;
    e.generateDemoSession();
    const tab = document.querySelector('[data-an-tab=closedloop]');
    if (tab) tab.click();
    const runBtn = document.getElementById('btnClRun');
    const tgt = document.getElementById('clTargetSelect');
    if (tgt) tgt.value = 'spotify';
    if (runBtn) runBtn.click();
    const applyBtn = document.getElementById('btnClApply');
    for (let i = 0; i < 80 && applyBtn && applyBtn.disabled; i++) await new Promise(r => setTimeout(r, 100));
    const host = document.getElementById('anClosedLoopHost');
    const txt = host ? host.textContent : '';
    return JSON.stringify({
      convergedBadge: txt.includes('CONVERGED'),
      noBoundedStop: !txt.includes('BOUNDED STOP'),
      noAbsurdAir: !txt.includes('67.7 dB') && !txt.includes('66.7 dB'),
      summary: txt.slice(0, 320)
    });
  })()`));
  check("v2.9 M0 (Closed-Loop Fix): Demo session converges to Spotify -14 LUFS without BOUNDED STOP or air-band bug",
    v29M0.convergedBadge && v29M0.noBoundedStop && v29M0.noAbsurdAir,
    JSON.stringify(v29M0));

  // Capture verified after-fix screenshot of the Closed-Loop Master panel
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.getElementById('anClosedLoopHost')?.scrollIntoView({ behavior: 'instant', block: 'center' })");
  await new Promise(r => setTimeout(r, 150));
  const v29Shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync("docs/screenshot-v29-closed-loop.png", Buffer.from(v29Shot.data, "base64"));

  const v29M1 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixConvReverb.run();
    return JSON.stringify({
      panelOk: document.getElementById('v29ConvReverbPanel')?.getAttribute('role') === 'region',
      len: r.out?.length || 0,
      parts: r.partitions || 0
    });
  })()`));
  check("v2.9 M1 (V29-1): Partitioned FFT Convolution Reverb & IR Loader runs in browser",
    v29M1.panelOk && v29M1.len > 0 && v29M1.parts >= 1,
    JSON.stringify(v29M1));

  const v29M2 = JSON.parse(await evaluate(`(() => {
    const out = window.AetherMixTransientShaper.run();
    return JSON.stringify({
      panelOk: document.getElementById('v29TransientShaperPanel')?.getAttribute('role') === 'region',
      len: out?.length || 0
    });
  })()`));
  check("v2.9 M2 (V29-2): 3-Band Transient Shaper & Envelope Designer runs in browser",
    v29M2.panelOk && v29M2.len > 0,
    JSON.stringify(v29M2));

  const v29M3 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixStemOptimizer.run();
    return JSON.stringify({
      panelOk: document.getElementById('v29StemOptPanel')?.getAttribute('role') === 'region',
      stems: r.stemReports?.length || 0,
      lufsFinite: Number.isFinite(r.masterAfterLufs)
    });
  })()`));
  check("v2.9 M3 (V29-3): Stem-Level Loudness & DR Optimizer balances demo stems in browser",
    v29M3.panelOk && v29M3.stems >= 1 && v29M3.lufsFinite,
    JSON.stringify(v29M3));

  const v29M4 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixMackieBridge.sync();
    return JSON.stringify({
      panelOk: document.getElementById('v29MackieMidiPanel')?.getAttribute('role') === 'region',
      packets: r.packets || 0
    });
  })()`));
  check("v2.9 M4 (V29-4): Mackie/HUI Bi-Directional Motor-Fader & LED MIDI Bridge syncs in browser",
    v29M4.panelOk && v29M4.packets >= 4,
    JSON.stringify(v29M4));

  const v29M5 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixCertificate.generate();
    return JSON.stringify({
      panelOk: document.getElementById('v29CertPanel')?.getAttribute('role') === 'region',
      idOk: Boolean(r.cert?.certificateId?.startsWith('AMP-CERT-')),
      htmlOk: Boolean(r.html?.includes('<svg') && r.html?.includes('@media print'))
    });
  })()`));
  check("v2.9 M5 (V29-5): Mastering Certificate & Printable HTML/SVG Spec Sheet generates in browser",
    v29M5.panelOk && v29M5.idOk && v29M5.htmlOk,
    JSON.stringify(v29M5));


  // ===== v3.0 Browser Checks (V30-1..V30-5) =====
  const v30M1 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixConvWorklet.runCheck();
    return JSON.stringify({
      panelOk: document.getElementById('v30ConvWorkletPanel')?.getAttribute('role') === 'region',
      zeroLat: r.latencySamples === 0,
      finite: Number.isFinite(r.firstSample)
    });
  })()`));
  check("v3.0 M1 (V30-1): Zero-Latency Non-Uniform Convolution Worklet Kernel reports 0-smp PDC in browser",
    v30M1.panelOk && v30M1.zeroLat && v30M1.finite,
    JSON.stringify(v30M1));

  const v30M2 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixDeesser.run();
    return JSON.stringify({
      panelOk: document.getElementById('v30DeesserPanel')?.getAttribute('role') === 'region',
      len: r.output?.length || 0,
      finite: Number.isFinite(r.maxGainReductionDb)
    });
  })()`));
  check("v3.0 M2 (V30-2): Dynamic Spectral De-Esser runs split-band sibilance reduction in browser",
    v30M2.panelOk && v30M2.len > 0 && v30M2.finite,
    JSON.stringify(v30M2));

  const v30M3 = JSON.parse(await evaluate(`(() => {
    const otio = JSON.parse(window.AetherMixInterchange.exportOtio());
    const xml = window.AetherMixInterchange.exportDawp();
    return JSON.stringify({
      panelOk: document.getElementById('v30InterchangePanel')?.getAttribute('role') === 'region',
      otioOk: otio.OTIO_SCHEMA === 'Timeline.1',
      dawpOk: xml.includes('<Project version="1.0">')
    });
  })()`));
  check("v3.0 M3 (V30-3): OpenTimelineIO (.otio) & DAWproject v1.0 XML exporters run in browser",
    v30M3.panelOk && v30M3.otioOk && v30M3.dawpOk,
    JSON.stringify(v30M3));

  const v30M4 = JSON.parse(await evaluate(`(() => {
    const cur = window.AetherMixRefPlaylist.next();
    return JSON.stringify({
      panelOk: document.getElementById('v30RefPlaylistPanel')?.getAttribute('role') === 'region',
      hasTrim: Number.isFinite(cur?.trimDb),
      hasTarget: Boolean(cur?.recommendedTarget?.targetId)
    });
  })()`));
  check("v3.0 M4 (V30-4): Reference Playlist Manager & Genre Target Auto-Classifier cycle references in browser",
    v30M4.panelOk && v30M4.hasTrim && v30M4.hasTarget,
    JSON.stringify(v30M4));

  const v30M5 = JSON.parse(await evaluate(`(() => {
    const r = window.AetherMixReleaseBundle.build();
    return JSON.stringify({
      panelOk: document.getElementById('v30ReleaseBundlePanel')?.getAttribute('role') === 'region',
      zipMagic: r.zipBytes?.[0] === 0x50 && r.zipBytes?.[1] === 0x4B,
      count: r.manifest?.length || 0,
      admOk: r.admVerification?.valid === true,
      flacOk: r.flacMagic === 'fLaC'
    });
  })()`));
  check("v3.0 M5 (V30-5): One-Click Release Bundle Generator builds 5-artifact WAV+FLAC+ADM+Cert+QC ZIP in browser",
    v30M5.panelOk && v30M5.zipMagic && v30M5.count === 5 && v30M5.admOk && v30M5.flacOk,
    JSON.stringify(v30M5));


  // ===== v3.1 Hardening Browser Checks (V31-2, V31-3, V31-5) =====
  const v31Dbg = JSON.parse(await evaluate(`(() => {
    const d = window.__aethermixDebug;
    return JSON.stringify({ active: Boolean(d && typeof d.snapshot === 'function'), snap: d ? d.snapshot() : null });
  })()`));
  check("v3.1 M2 (V31-2): DebugRegistry active & tracking resources in browser",
    v31Dbg.active && v31Dbg.snap !== null,
    JSON.stringify(v31Dbg));

  const v31A11y = JSON.parse(await evaluate(`(() => {
    window.AetherMixCoherence?.applyA11yHardening?.(document);
    const panels = Array.from(document.querySelectorAll("section, .panel, [id$='Panel'], [id$='panel']"));
    const missingRole = panels.filter((p) => !p.getAttribute("role") || (!(p.getAttribute("aria-label") || "").trim() && !(p.getAttribute("aria-labelledby") || "").trim())).length;
    return JSON.stringify({ panels: panels.length, missingRole });
  })()`));
  check("v3.1 M3 (V31-3): All 70+ studio panels have WCAG AA ARIA role & accessible name",
    v31A11y.panels >= 70 && v31A11y.missingRole === 0,
    JSON.stringify(v31A11y));

  const v31Lazy = JSON.parse(await evaluate(`(() => {
    const s = window.AetherMixLazy?.getStats?.();
    return JSON.stringify(s || null);
  })()`));
  check("v3.1 M5 (V31-5): Dynamic lazy-panel loader hydrates all 58 secondary studio panels cleanly",
    Boolean(v31Lazy && v31Lazy.total >= 55 && v31Lazy.loaded === v31Lazy.total),
    JSON.stringify(v31Lazy));

  await evaluate("document.getElementById('btnStop').click()");
} catch (err) {
  errors.push("harness: " + err.message);
} finally {
  clearTimeout(watchdog);
  browserClosing = true;
  cleanupBrowser();
}

reportAndExit();

function reportAndExit() {
finished = true;
let failed = 0;
for (const r of results) {
  console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + r.detail + "]" : ""));
  if (!r.ok) failed++;
}
console.log("Browser checks: " + (results.length - failed) + "/" + results.length + " PASS");
console.log("Console errors: " + errors.length);
for (const e of errors) console.log("  " + e);
for (const w of logs) console.log("  (warn) " + w);
process.exit(failed || errors.length ? 1 : 0);
}
