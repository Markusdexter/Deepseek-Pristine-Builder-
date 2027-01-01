#!/usr/bin/env node
/**
 * AetherMix Pro v3.1 (V31-5) — Headless Chromium Cold-Load Performance Auditor
 * Measures cold-load ES module count, total JS KB fetched, DOMContentLoaded, and
 * Time-To-Interactive (TTI) across 3 fresh no-cache loads.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const urlArg = process.argv.find((a) => a.startsWith("http"));
const url = urlArg || "http://127.0.0.1:8774/";
let srv = null;
if (!urlArg) {
  srv = spawn("python3", ["-m", "http.server", "8774"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 500));
}

const profile = mkdtempSync(join(tmpdir(), "aether-perf-"));
const chrome = spawn("google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required",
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
  const t = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 30000);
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
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });

  const runs = [];
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    await send("Page.navigate", { url: url + "?cold=" + run + "_" + Date.now() });
    let ttiMs = 0;
    for (let w = 0; w < 80; w++) {
      await sleep(50);
      const ready = await send("Runtime.evaluate", {
        expression: "Boolean(document.getElementById('btnPlay') && document.getElementById('tracksContainer') && document.getElementById('v27StudioSuite'))",
        returnByValue: true
      });
      if (ready.result?.value) {
        ttiMs = Math.round(performance.now() - t0);
        break;
      }
    }
    const metrics = await send("Runtime.evaluate", {
      expression: `(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const res = performance.getEntriesByType("resource").filter((r) => r.name.includes(".js"));
        const totalBytes = res.reduce((a, r) => a + (r.decodedBodySize || r.transferSize || 0), 0);
        return {
          moduleCount: res.length,
          totalJsKb: Math.round(totalBytes / 1024),
          domContentLoadedMs: Math.round(nav ? nav.domContentLoadedEventEnd : 0),
          loadEventMs: Math.round(nav ? nav.loadEventEnd : 0)
        };
      })()`,
      returnByValue: true
    });
    runs.push({ ttiMs, ...metrics.result.value });
  }

  const avg = (k) => Math.round(runs.reduce((a, r) => a + r[k], 0) / runs.length);
  const summary = {
    runs,
    medianOrAvg: {
      moduleCount: avg("moduleCount"),
      totalJsKb: avg("totalJsKb"),
      domContentLoadedMs: avg("domContentLoadedMs"),
      ttiMs: avg("ttiMs")
    }
  };
  console.log("COLD-LOAD PERF:", JSON.stringify(summary, null, 2));
} finally {
  cleanup();
}
