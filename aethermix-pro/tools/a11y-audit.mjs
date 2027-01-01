#!/usr/bin/env node
/**
 * AetherMix Pro v3.1 (V31-3) — Headless Chromium Accessibility (axe-like) Auditor
 * Audits:
 *   1. Accessible labels on all buttons, inputs, selects, textareas
 *   2. WCAG 2.1 AA text contrast >= 4.5:1 (walking ancestor backgrounds)
 *   3. Focus order (no positive tabindex > 0)
 *   4. ARIA landmarks & accessible names on all 48+ panels + Studio Suite tabs
 * Pass --report-only to print counts without non-zero exit.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reportOnly = process.argv.includes("--report-only");
const urlArg = process.argv.find((a) => a.startsWith("http"));
const url = urlArg || "http://127.0.0.1:8773/";
let srv = null;
if (!urlArg) {
  srv = spawn("python3", ["-m", "http.server", "8773"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 500));
}

const profile = mkdtempSync(join(tmpdir(), "aether-a11y-"));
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
  await send("Page.navigate", { url });
  for (let w = 0; w < 30; w++) {
    await sleep(250);
    const ready = await send("Runtime.evaluate", { expression: "Boolean(document.querySelector('#v27StudioSuite') && document.querySelector('#automationPanel'))", returnByValue: true });
    if (ready.result?.value) break;
  }
  await send("Runtime.evaluate", { expression: "(async () => { if (window.AetherMixLazy) await window.AetherMixLazy.loadAll(); window.AetherMixCoherence?.applyA11yHardening?.(document); })()", awaitPromise: true });
  await sleep(300);

  const expr = `(() => {
    function parseRgb(str) {
      const m = String(str || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    }
    function relLum({ r, g, b }) {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    }
    function contrastRatio(fg, bg) {
      const L1 = relLum(fg), L2 = relLum(bg);
      return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    }
    function effectiveBg(el) {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const c = parseRgb(getComputedStyle(cur).backgroundColor);
        if (c && c.a >= 0.85) return c;
        cur = cur.parentElement;
      }
      return { r: 11, g: 15, b: 23, a: 1 }; // #0b0f17 app canvas
    }

    // 1. Control Labels
    const missingLabels = [];
    const controls = document.querySelectorAll("button, input:not([type='hidden']), select, textarea");
    for (const el of controls) {
      const hasAria = Boolean((el.getAttribute("aria-label") || "").trim() || (el.getAttribute("aria-labelledby") || "").trim());
      const hasTitle = Boolean((el.getAttribute("title") || "").trim());
      const hasLabelFor = Boolean(el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]'));
      const hasWrapLabel = Boolean(el.closest("label"));
      const hasText = el.tagName === "BUTTON" && Boolean((el.textContent || "").trim());
      const hasPlaceholder = Boolean((el.getAttribute("placeholder") || "").trim());
      if (!hasAria && !hasTitle && !hasLabelFor && !hasWrapLabel && !hasText && !hasPlaceholder) {
        missingLabels.push({ tag: el.tagName, id: el.id || "", cls: el.className || "" });
      }
    }

    // 2. WCAG AA Text Contrast (>= 4.5:1) on visible text nodes
    const lowContrast = [];
    const textEls = document.querySelectorAll("h1, h2, h3, h4, p, label, button, a, .panel-title, .status-text, .badge");
    for (const el of textEls) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.5) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const txt = (el.textContent || "").trim();
      if (!txt) continue;
      const fg = parseRgb(cs.color);
      const bg = effectiveBg(el);
      if (!fg) continue;
      const ratio = contrastRatio(fg, bg);
      if (ratio < 4.5) {
        lowContrast.push({ tag: el.tagName, id: el.id || "", cls: String(el.className || "").slice(0, 40), ratio: Number(ratio.toFixed(2)), fg: cs.color, bg: "rgb(" + bg.r + "," + bg.g + "," + bg.b + ")" });
      }
    }

    // 3. Focus order (no positive tabindex > 0)
    const positiveTabindex = Array.from(document.querySelectorAll("[tabindex]"))
      .filter((el) => Number(el.getAttribute("tabindex")) > 0)
      .map((el) => ({ tag: el.tagName, id: el.id || "", tabindex: el.getAttribute("tabindex") }));

    // 4. ARIA landmarks & labels on all panels (48+ panels)
    const panels = Array.from(document.querySelectorAll("section, .panel, [id$='Panel'], [id$='panel']"));
    const panelMissingAria = [];
    for (const p of panels) {
      const role = p.getAttribute("role");
      const hasName = Boolean((p.getAttribute("aria-label") || "").trim() || (p.getAttribute("aria-labelledby") || "").trim());
      if (!role || !hasName) {
        panelMissingAria.push({ id: p.id || "", cls: String(p.className || "").slice(0, 40), role: role || null, hasName });
      }
    }

    // Studio Suite tablist ARIA check
    const tablist = document.querySelector("#v27StudioSuite [role='tablist']");
    const tabCount = document.querySelectorAll("#v27StudioSuite [role='tab']").length;

    return {
      controlsChecked: controls.length,
      missingLabelCount: missingLabels.length,
      missingLabelsSample: missingLabels.slice(0, 8),
      textElsChecked: textEls.length,
      lowContrastCount: lowContrast.length,
      lowContrastSample: lowContrast.slice(0, 10),
      positiveTabindexCount: positiveTabindex.length,
      panelsChecked: panels.length,
      panelMissingAriaCount: panelMissingAria.length,
      panelMissingAriaSample: panelMissingAria.slice(0, 8),
      hasStudioTablist: Boolean(tablist),
      studioTabCount: tabCount
    };
  })()`;

  const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
  if (res.exceptionDetails) { console.error(res.exceptionDetails); process.exit(1); }
  const v = res.result.value;
  console.log("A11Y AUDIT RESULT:", JSON.stringify(v, null, 2));

  const totalViolations = v.missingLabelCount + v.lowContrastCount + v.positiveTabindexCount + v.panelMissingAriaCount + (v.hasStudioTablist ? 0 : 1);
  console.log("TOTAL A11Y VIOLATIONS:", totalViolations);
  if (!reportOnly && totalViolations > 0) process.exit(1);
} finally {
  cleanup();
}
