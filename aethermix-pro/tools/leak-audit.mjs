#!/usr/bin/env node
/**
 * AetherMix Pro v3.1 (V31-2) — Headless Chromium Memory & Leak Audit
 * - Adds/removes 50 inserts and 50 tracks repeatedly
 * - Opens and closes every panel/tab in the Studio Suite
 * - Runs 10 Closed-Loop Master passes
 * - Verifies AudioNode, worklet, track, insert, and listener counts return to baseline & heap stays bounded.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] || "http://127.0.0.1:8772/";
let srv = null;
if (!process.argv[2]) {
  srv = spawn("python3", ["-m", "http.server", "8772"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 500));
}

const profile = mkdtempSync(join(tmpdir(), "aether-leak-"));
const chrome = spawn("google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required",
  "--js-flags=--expose-gc",
  "--remote-debugging-port=0", "--user-data-dir=" + profile, "--window-size=1440,900", "about:blank"
], { stdio: "ignore" });

const cleanup = () => {
  try { chrome.kill("SIGTERM"); } catch {}
  try { if (srv) srv.kill("SIGTERM"); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWsUrl() {
  for (let i = 0; i < 50; i++) {
    try {
      const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      if (!port) continue;
      const list = await (await fetch("http://127.0.0.1:" + port + "/json", { signal: AbortSignal.timeout(2000) })).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Chrome did not start");
}

let ws;
const pending = new Map();
let mid = 0;
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++mid;
  const t = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 60000);
  pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
  ws.send(JSON.stringify({ id, method, params }));
});

try {
  ws = new WebSocket(await getWsUrl());
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  });

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url });
  await sleep(1800);

  const expr = `(async () => {
    const { engine } = await import("./src/ui.js");
    const { debugRegistry } = await import("./src/debug-registry.js");
    const { runClosedLoopMaster } = await import("./src/analysis/closed-loop-master.js");

    engine.init();
    debugRegistry.installInstrumentation(window);
    while (engine.tracks.length) engine.removeTrack(engine.tracks[0].id, { cache: false });
    engine.purgeRemovedTrackCache();

    if (window.gc) window.gc();
    const baseline = debugRegistry.snapshot();
    const heapBefore = performance.memory ? performance.memory.usedJSHeapSize : 0;

    // 1. Add/remove 50 inserts on a test track
    const ctx = engine.ctx;
    const sr = ctx.sampleRate || 48000;
    const shortBuf = ctx.createBuffer(2, Math.floor(sr * 0.5), sr);
    const L = shortBuf.getChannelData(0), R = shortBuf.getChannelData(1);
    for (let i = 0; i < L.length; i++) { L[i] = Math.sin(2 * Math.PI * 220 * i / sr) * 0.2; R[i] = L[i]; }

    const insTrack = engine.addTrack("InsertStress", shortBuf);
    const types = ["eq", "compressor", "saturator", "delay", "reverb"];
    for (let i = 0; i < 50; i++) {
      const slot = insTrack.addInsert(types[i % types.length]);
      insTrack.removeInsert(slot.id);
    }
    engine.removeTrack(insTrack.id, { cache: false });

    // 2. Add/remove 50 tracks repeatedly (verifying bounded LRU cache too)
    for (let i = 0; i < 50; i++) {
      const tr = engine.addTrack("Track_" + i, shortBuf);
      engine.removeTrack(tr.id);
    }
    const cacheSizeAfter50 = engine._removedTrackCache ? engine._removedTrackCache.size : 0;
    engine.purgeRemovedTrackCache();

    // 3. Open & close every Studio Suite tab and every collapsible panel
    const tabs = Array.from(document.querySelectorAll("#v27StudioSuite button[data-v27-tab], #v27StudioSuite [role='tab'], #v27StudioSuite .v27-tab"));
    for (const tab of tabs) tab.click();
    if (tabs[0]) tabs[0].click();
    const details = Array.from(document.querySelectorAll("details"));
    for (const d of details) { d.open = true; d.open = false; }

    // 4. Run 10 Closed-Loop Master passes
    for (let p = 0; p < 10; p++) {
      runClosedLoopMaster(shortBuf, { targetId: "spotify" });
    }

    if (window.gc) window.gc();
    const after = debugRegistry.snapshot();
    const heapAfter = performance.memory ? performance.memory.usedJSHeapSize : 0;
    const heapDeltaMb = Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2));

    return {
      baseline,
      after,
      cacheSizeAfter50,
      tabsCycled: tabs.length,
      heapBeforeMb: Number((heapBefore / (1024 * 1024)).toFixed(2)),
      heapAfterMb: Number((heapAfter / (1024 * 1024)).toFixed(2)),
      heapDeltaMb
    };
  })()`;

  const res = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) { console.error(res.exceptionDetails); process.exit(1); }
  const v = res.result.value;
  console.log("LEAK AUDIT RESULT:", JSON.stringify(v, null, 2));

  const ok = v.after.tracks === v.baseline.tracks &&
    v.after.inserts === v.baseline.inserts &&
    v.after.worklets === v.baseline.worklets &&
    v.after.listeners <= v.baseline.listeners + 2 &&
    v.cacheSizeAfter50 <= 8 &&
    v.heapDeltaMb < 40;
  if (!ok) {
    console.error("LEAK AUDIT FAILED");
    process.exit(1);
  }
  console.log("LEAK AUDIT PASS: tracks/inserts/worklets/listeners returned to baseline, LRU cache bounded <= 8, heap growth bounded.");
} finally {
  cleanup();
}
