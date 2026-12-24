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

  await evaluate("document.getElementById('btnStop').click()");
  if (shot) {
    await evaluate("window.scrollTo(0, 0)");
    await sleep(300);
    const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(shot, Buffer.from(s.data, "base64"));
  }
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
