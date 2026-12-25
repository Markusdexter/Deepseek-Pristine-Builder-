// Quick CDP probe for the Analysis Lab during development.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const url = process.argv[2] || "http://localhost:8799/";
const port = 9900 + Math.floor(Math.random() * 90);
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required",
  "--remote-debugging-port=" + port, "--user-data-dir=" + mkdtempSync(join(tmpdir(), "aether-probe-")), "--window-size=1500,2400", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pending = new Map();
async function getWs() { for (let i = 0; i < 50; i++) { try { const l = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); const p = l.find(t => t.type === "page"); if (p) return p.webSocketDebuggerUrl; } catch {} await sleep(200); } }
function send(method, params = {}) { return new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); }); }
async function ev(expr) { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) return "EVAL ERROR: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
try {
  ws = new WebSocket(await getWs());
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
    if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) console.log("console." + m.params.type, m.params.args.map(a => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") console.log("exception", m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Page.navigate", { url }); await sleep(2500);
  console.log("lab", await ev("!!(window.AetherMix && window.AetherMix.analysisLab)"));
  await ev("document.getElementById('btnDemo').click()"); await sleep(400);
  const script = (await import("node:fs")).readFileSync(process.argv[3], "utf8");
  console.log(await ev(script));
  if (process.argv[4]) { const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true }); writeFileSync(process.argv[4], Buffer.from(shot.data, "base64")); }
} finally { chrome.kill("SIGKILL"); }
